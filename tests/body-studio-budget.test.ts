import { describe,expect,it,vi } from 'vitest';
import { bodyBudgetDefaults,bodyBudgetReady,markBodyCostOutcome,markBodyCostSubmitted,readBodyBudget,reconcileBodyCost,releaseUnsubmittedBodyCost,reserveBodyCost,saveBodyBudget,usdMicros } from '../src/lib/body-studio-budget';
import { type Database } from '../src/lib/database';

type Entry={id:string;owner:string;provider:string;reserved:number;actual:number|null;status:string};
/** Deterministic SQL-contract fixture only. Real PostgreSQL concurrency remains a separate gate. */
function fixture(){
  const entries:Entry[]=[],settings=new Map<string,{limitMicros:number;warningMicros:number}>();let ready=true,queue=Promise.resolve();
  const query=vi.fn(async(sql:string,params:unknown[]=[])=>{
    let rows:Record<string,unknown>[]=[];
    if(sql.includes('to_regclass'))rows=[{budget:ready?'budget':null,ledger:ready?'ledger':null}];
    else if(sql.startsWith('SELECT id FROM "Profile"'))rows=[{id:params[0]}];
    else if(sql.startsWith('INSERT INTO "BodyStudioAIBudget"')){const owner=String(params[0]);if(!settings.has(owner))settings.set(owner,{limitMicros:Number(params[1]),warningMicros:Number(params[2])});}
    else if(sql.startsWith('SELECT "limitMicros"')){const value=settings.get(String(params[0]));rows=value?[value]:[];}
    else if(sql.includes('GROUP BY provider')){const active=entries.filter(row=>row.owner===params[0]&&row.status!=='released');rows=[...new Set(active.map(row=>row.provider))].map(provider=>{const items=active.filter(row=>row.provider===provider);return {provider,committed:items.reduce((sum,row)=>sum+(row.actual??row.reserved),0),actual:items.reduce((sum,row)=>sum+(row.actual??0),0),reserved:items.reduce((sum,row)=>sum+(row.actual===null?row.reserved:0),0)};});}
    else if(sql.includes('SUM(COALESCE'))rows=[{used:entries.filter(row=>row.owner===params[0]&&row.status!=='released').reduce((sum,row)=>sum+(row.actual??row.reserved),0)}];
    else if(sql.startsWith('INSERT INTO "BodyStudioAICost"'))entries.push({id:String(params[0]),owner:String(params[1]),provider:String(params[2]),reserved:Number(params[7]),actual:null,status:'reserved'});
    else if(sql.startsWith('UPDATE "BodyStudioAIBudget"'))settings.set(String(params[2]),{limitMicros:Number(params[0]),warningMicros:Number(params[1])});
    else if(sql.includes("SET status='submitted'")){const row=entries.find(row=>row.id===params[0]&&row.owner===params[1]&&row.status==='reserved');if(row){row.status='submitted';rows=[{id:row.id}];}}
    else if(sql.includes("SET status='released'")){const row=entries.find(row=>row.id===params[0]&&row.owner===params[1]&&row.status==='reserved');if(row)row.status='released';}
    else if(sql.includes('SET status=$1')){const row=entries.find(row=>row.id===params[1]&&row.owner===params[2]&&row.status==='submitted');if(row)row.status=String(params[0]);}
    else if(sql.includes('SET "actualMicros"')){const row=entries.find(row=>row.id===params[2]&&row.owner===params[3]&&row.provider===params[4]&&['submitted','completed_estimate','unknown'].includes(row.status));if(row){row.actual=Number(params[0]);row.status='reconciled';rows=[{id:row.id}];}}
    else throw new Error('Unexpected SQL contract');
    return {rows,rowCount:rows.length};
  });
  const db={query,transaction:async<T>(work:(tx:Database)=>Promise<T>)=>{const previous=queue;let release:()=>void=()=>undefined;queue=new Promise<void>(resolve=>{release=resolve;});await previous;try{return await work(db as unknown as Database);}finally{release();}}} as unknown as Database;
  return {db,query,entries,settings,setReady:(value:boolean)=>{ready=value;}};
}
const quote={provider:'openai',model:'gpt-image-2.6-flare',operation:'generate' as const,tier:'draft' as const,quoteId:'fixture-verified-policy',estimatedMaxCostUsd:1};
describe('durable owner monthly AI budget SQL contract',()=>{
  it('defaults to USD5 with a USD1 remaining warning and rounds reservations upward',async()=>{
    const {db}=fixture();expect(await readBodyBudget('alice',db)).toMatchObject({limitUsd:5,warningUsd:1,remainingUsd:5,usedUsd:0,warning:false});
    expect(usdMicros(.0000001)).toBe(1);expect(()=>usdMicros(NaN)).toThrow();
    expect(bodyBudgetDefaults({MONTHLY_AI_BUDGET_USD:'7',AI_BUDGET_WARNING_USD:'2'})).toEqual({limitMicros:7_000_000,warningMicros:2_000_000});
    expect(()=>bodyBudgetDefaults({MONTHLY_AI_BUDGET_USD:'unknown'})).toThrow('invalid');
  });
  it('reserves atomically under the owner row lock and blocks concurrent overspending',async()=>{
    const {db,entries,query}=fixture();
    const results=await Promise.allSettled(Array.from({length:6},()=>reserveBodyCost('alice',quote,1,db)));
    expect(results.filter(item=>item.status==='fulfilled')).toHaveLength(5);expect(results.filter(item=>item.status==='rejected')).toHaveLength(1);expect(entries).toHaveLength(5);
    expect(query.mock.calls.some(([sql])=>sql==='SELECT id FROM "Profile" WHERE id=$1 FOR UPDATE')).toBe(true);
    expect(await readBodyBudget('alice',db)).toMatchObject({usedUsd:5,remainingUsd:0,exhausted:true,warning:true});
    expect(await readBodyBudget('bob',db)).toMatchObject({usedUsd:0,remainingUsd:5});
  });
  it('requires reviewed ceiling approval and installed ledger before reserving',async()=>{
    const {db,setReady,entries}=fixture();
    await expect(reserveBodyCost('alice',quote,.99,db)).rejects.toMatchObject({category:'cost_approval_required'});
    setReady(false);await expect(bodyBudgetReady(db)).rejects.toMatchObject({category:'budget_unavailable'});await expect(reserveBodyCost('alice',quote,1,db)).rejects.toMatchObject({category:'budget_unavailable'});expect(entries).toHaveLength(0);
  });
  it('retains submitted unknown/completed estimates across new ledger readers and never releases them',async()=>{
    const {db}=fixture(),reservation=await reserveBodyCost('alice',quote,1,db);
    await markBodyCostSubmitted('alice',reservation.id,db);await markBodyCostOutcome('alice',reservation.id,'unknown',db);await releaseUnsubmittedBodyCost('alice',reservation.id,db);
    expect(await readBodyBudget('alice',db)).toMatchObject({usedUsd:1,remainingUsd:4});
    // A new call reads SQL state; no module Map supplies the spending total.
    expect(await readBodyBudget('alice',db)).toMatchObject({usedUsd:1});
  });
  it('releases only provably unsubmitted reservations',async()=>{
    const {db}=fixture(),reservation=await reserveBodyCost('alice',quote,1,db);await releaseUnsubmittedBodyCost('alice',reservation.id,db);
    expect(await readBodyBudget('alice',db)).toMatchObject({usedUsd:0});await expect(markBodyCostSubmitted('alice',reservation.id,db)).rejects.toMatchObject({category:'budget_unavailable'});
  });
  it('reconciles actual cost only for the matching owner/provider with evidence',async()=>{
    const {db}=fixture(),reservation=await reserveBodyCost('alice',quote,1,db);await markBodyCostSubmitted('alice',reservation.id,db);await markBodyCostOutcome('alice',reservation.id,'completed_estimate',db);
    await expect(reconcileBodyCost('bob',reservation.id,.2,{provider:'openai',reference:'invoice-fixture'},db)).rejects.toThrow();
    await expect(reconcileBodyCost('alice',reservation.id,.2,{provider:'other',reference:'invoice-fixture'},db)).rejects.toThrow();
    await reconcileBodyCost('alice',reservation.id,.2,{provider:'openai',reference:'invoice-fixture'},db);expect(await readBodyBudget('alice',db)).toMatchObject({usedUsd:.2,remainingUsd:4.8});
    expect((await readBodyBudget('alice',db)).providers).toEqual([{provider:'openai',committedUsd:.2,actualUsd:.2,unreconciledReservedUsd:0}]);
  });
  it('persists owner settings and warns before exhaustion without erasing commitments',async()=>{
    const {db}=fixture();await reserveBodyCost('alice',quote,1,db);
    expect(await saveBodyBudget('alice',{limitUsd:1.5,warningUsd:1},db)).toMatchObject({usedUsd:1,remainingUsd:.5,warning:true});
    expect(await readBodyBudget('alice',db)).toMatchObject({limitUsd:1.5,usedUsd:1});await expect(saveBodyBudget('alice',{limitUsd:1,warningUsd:2},db)).rejects.toThrow();
  });
});
