import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { getDatabase, type Database, type Queryable } from './database';
import { ApiError } from './errors';

export const bodyBudgetSettingsSchema=z.object({limitUsd:z.number().finite().min(.01).max(1000),warningUsd:z.number().finite().min(0).max(1000)}).strict().refine(value=>value.warningUsd<=value.limitUsd,{message:'The warning threshold must not exceed the monthly limit.'});
export function usdMicros(usd:number){
  if(!Number.isFinite(usd)||usd<0||usd>1000)throw new ApiError(400,'Choose a supported USD amount.');
  return Math.ceil(usd*1_000_000-1e-7);
}
const dollars=(micros:number)=>micros/1_000_000;
export function bodyBudgetDefaults(env:Record<string,string|undefined>=process.env){
  const limitUsd=env.MONTHLY_AI_BUDGET_USD===undefined?5:Number(env.MONTHLY_AI_BUDGET_USD);
  const warningUsd=env.AI_BUDGET_WARNING_USD===undefined?Math.min(1,limitUsd):Number(env.AI_BUDGET_WARNING_USD);
  const parsed=bodyBudgetSettingsSchema.safeParse({limitUsd,warningUsd});
  if(!parsed.success)throw new BodyBudgetError('budget_unavailable','The server monthly AI budget defaults are invalid. Paid processing is disabled.',503);
  return {limitMicros:usdMicros(parsed.data.limitUsd),warningMicros:usdMicros(parsed.data.warningUsd)};
}
export class BodyBudgetError extends ApiError {
  constructor(public readonly category:'budget_unavailable'|'budget_exhausted'|'cost_approval_required',message:string,status=409){super(status,message);}
}
export async function bodyBudgetReady(db:Queryable=getDatabase()){
  const row=(await db.query(`SELECT to_regclass('"BodyStudioAIBudget"') AS budget,to_regclass('"BodyStudioAICost"') AS ledger`)).rows[0];
  if(!row?.budget||!row.ledger)throw new BodyBudgetError('budget_unavailable','Paid AI is disabled until the staged budget ledger migration is reviewed and installed.',503);
}
async function lockOwner(db:Queryable,owner:string){
  if(!(await db.query('SELECT id FROM "Profile" WHERE id=$1 FOR UPDATE',[owner])).rows.length)throw new ApiError(404,'Workspace not found.');
}
async function account(db:Queryable,owner:string){
  const defaults=bodyBudgetDefaults();
  await db.query('INSERT INTO "BodyStudioAIBudget"("profileId","limitMicros","warningMicros") VALUES($1,$2,$3) ON CONFLICT ("profileId") DO NOTHING',[owner,defaults.limitMicros,defaults.warningMicros]);
  return (await db.query('SELECT "limitMicros","warningMicros" FROM "BodyStudioAIBudget" WHERE "profileId"=$1',[owner])).rows[0];
}
async function used(db:Queryable,owner:string){
  const row=(await db.query(`SELECT COALESCE(SUM(COALESCE("actualMicros","reservedMicros")),0)::bigint AS used FROM "BodyStudioAICost" WHERE "profileId"=$1 AND month=to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC','YYYY-MM') AND status<>'released'`,[owner])).rows[0];
  return Number(row?.used??0);
}
function summary(limit:number,warning:number,spent:number){
  const remaining=Math.max(0,limit-spent);
  return {currency:'USD' as const,limitUsd:dollars(limit),warningUsd:dollars(warning),usedUsd:dollars(spent),remainingUsd:dollars(remaining),warning:remaining<=warning,exhausted:spent>=limit,usageBasis:'actual-plus-unreconciled-reservations' as const,period:'UTC-calendar-month' as const};
}
export async function readBodyBudget(owner:string,db:Database=getDatabase()){
  await bodyBudgetReady(db);
  // Defaults need not write during a GET. A paid reservation creates the account under its owner lock.
  const row=(await db.query('SELECT "limitMicros","warningMicros" FROM "BodyStudioAIBudget" WHERE "profileId"=$1',[owner])).rows[0];
  const defaults=row?undefined:bodyBudgetDefaults();
  const providers=(await db.query(`SELECT provider,COALESCE(SUM(COALESCE("actualMicros","reservedMicros")),0)::bigint AS committed,COALESCE(SUM("actualMicros"),0)::bigint AS actual,COALESCE(SUM("reservedMicros") FILTER (WHERE "actualMicros" IS NULL),0)::bigint AS reserved FROM "BodyStudioAICost" WHERE "profileId"=$1 AND month=to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC','YYYY-MM') AND status<>'released' GROUP BY provider ORDER BY provider`,[owner])).rows.map(value=>({provider:String(value.provider),committedUsd:dollars(Number(value.committed)),actualUsd:dollars(Number(value.actual)),unreconciledReservedUsd:dollars(Number(value.reserved))}));
  return {...summary(Number(row?.limitMicros??defaults!.limitMicros),Number(row?.warningMicros??defaults!.warningMicros),await used(db,owner)),providers};
}
export async function saveBodyBudget(owner:string,input:unknown,db:Database=getDatabase()){
  const settings=bodyBudgetSettingsSchema.parse(input);await bodyBudgetReady(db);
  return db.transaction(async tx=>{
    await lockOwner(tx,owner);await account(tx,owner);
    const limit=usdMicros(settings.limitUsd),warning=usdMicros(settings.warningUsd);
    await tx.query('UPDATE "BodyStudioAIBudget" SET "limitMicros"=$1,"warningMicros"=$2,"updatedAt"=CURRENT_TIMESTAMP WHERE "profileId"=$3',[limit,warning,owner]);
    return summary(limit,warning,await used(tx,owner));
  });
}
const costSchema=z.object({provider:z.string().regex(/^[a-zA-Z0-9._/-]{1,100}$/),model:z.string().regex(/^[a-zA-Z0-9._/-]{1,100}$/),operation:z.enum(['generate','edit','regenerate','isolate']),tier:z.enum(['draft','standard','premium']),quoteId:z.string().min(1).max(200),estimatedMaxCostUsd:z.number().finite().positive().max(1000)}).passthrough();
export type BodyCostQuote=z.infer<typeof costSchema>;
/** Serialized by the durable Profile row: separate workers/restarts cannot bypass the monthly cap. */
export async function reserveBodyCost(owner:string,quoteInput:BodyCostQuote,approvedMaxCostUsd:number,db:Database=getDatabase()){
  const quote=costSchema.parse(quoteInput),amount=usdMicros(quote.estimatedMaxCostUsd);
  if(usdMicros(approvedMaxCostUsd)<amount)throw new BodyBudgetError('cost_approval_required','Approve the current maximum estimated cost before sending a paid request.',400);
  await bodyBudgetReady(db);
  return db.transaction(async tx=>{
    await lockOwner(tx,owner);const settings=await account(tx,owner),spent=await used(tx,owner);
    if(spent+amount>Number(settings.limitMicros))throw new BodyBudgetError('budget_exhausted','This request would exceed the monthly AI budget. Paid processing was blocked.');
    const id=randomUUID();
    await tx.query(`INSERT INTO "BodyStudioAICost"(id,"profileId",month,provider,model,operation,tier,"quoteId","reservedMicros",status) VALUES($1,$2,to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC','YYYY-MM'),$3,$4,$5,$6,$7,$8,'reserved')`,[id,owner,quote.provider,quote.model,quote.operation,quote.tier,quote.quoteId,amount]);
    return {id,reservedUsd:dollars(amount),budget:summary(Number(settings.limitMicros),Number(settings.warningMicros),spent+amount)};
  });
}
/** Submit is persisted BEFORE outbound I/O. Crashes/timeout/unknown outcomes keep their reservation. */
export async function markBodyCostSubmitted(owner:string,id:string,db:Database=getDatabase()){
  const result=await db.query(`UPDATE "BodyStudioAICost" SET status='submitted',"updatedAt"=CURRENT_TIMESTAMP WHERE id=$1 AND "profileId"=$2 AND status='reserved' RETURNING id`,[id,owner]);
  if(!result.rows.length)throw new BodyBudgetError('budget_unavailable','The paid-request reservation could not be confirmed. No provider request was sent.',503);
}
export async function markBodyCostOutcome(owner:string,id:string,outcome:'completed_estimate'|'unknown',db:Database=getDatabase()){
  await db.query('UPDATE "BodyStudioAICost" SET status=$1,"updatedAt"=CURRENT_TIMESTAMP WHERE id=$2 AND "profileId"=$3 AND status=\'submitted\'',[outcome,id,owner]);
}
/** Only safe BEFORE submitted: never release on provider errors, cancellation, timeout, or process loss. */
export async function releaseUnsubmittedBodyCost(owner:string,id:string,db:Database=getDatabase()){
  await db.query(`UPDATE "BodyStudioAICost" SET status='released',"updatedAt"=CURRENT_TIMESTAMP WHERE id=$1 AND "profileId"=$2 AND status='reserved'`,[id,owner]);
}
/** Operator reconciliation primitive, deliberately not exposed as a browser endpoint. No guessed actuals. */
export async function reconcileBodyCost(owner:string,id:string,actualUsd:number,evidence:{provider:string;reference:string},db:Database=getDatabase()){
  const amount=usdMicros(actualUsd),reference=z.string().min(1).max(200).regex(/^[a-zA-Z0-9._:/-]+$/).parse(evidence.reference);
  await bodyBudgetReady(db);
  return db.transaction(async tx=>{
    await lockOwner(tx,owner);
    const updated=await tx.query(`UPDATE "BodyStudioAICost" SET "actualMicros"=$1,"actualEvidence"=$2,status='reconciled',"updatedAt"=CURRENT_TIMESTAMP WHERE id=$3 AND "profileId"=$4 AND provider=$5 AND status IN ('submitted','completed_estimate','unknown') RETURNING id`,[amount,reference,id,owner,evidence.provider]);
    if(!updated.rows.length)throw new ApiError(409,'No matching unreconciled provider cost exists.');
    return {id,actualUsd:dollars(amount)};
  });
}
export async function bodyCostHistory(owner:string,db:Database=getDatabase()){
  await bodyBudgetReady(db);
  return (await db.query('SELECT id,month,provider,model,operation,tier,"reservedMicros","actualMicros",status,"createdAt" FROM "BodyStudioAICost" WHERE "profileId"=$1 ORDER BY "createdAt" DESC LIMIT 100',[owner])).rows.map(row=>({id:row.id,month:row.month,provider:row.provider,model:row.model,operation:row.operation,tier:row.tier,reservedUsd:dollars(Number(row.reservedMicros)),actualUsd:row.actualMicros===null?null:dollars(Number(row.actualMicros)),status:row.status,createdAt:row.createdAt}));
}
