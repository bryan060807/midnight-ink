/** Operator-only synthetic Design Studio acceptance; selected only by the guarded harness. */
import { createHash } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { validateBrowserManifest } from '../../scripts/body-studio/browser-acceptance-guard';
import { expireBrowserSession } from '../../scripts/body-studio/browser-session-control';
import type { DesignArtwork } from '../../src/lib/design-studio-types';
import type { BodyProject } from '../../src/lib/body-studio';
import { syntheticImageFixtures } from './synthetic-fixtures';

if (process.env.DESIGN_STUDIO_BROWSER_ACCEPTANCE !== 'true' || !process.env.BODY_STUDIO_BROWSER_MANIFEST) throw new Error('design_browser_harness_required');
const manifest=validateBrowserManifest(JSON.parse(await readFile(process.env.BODY_STUDIO_BROWSER_MANIFEST,'utf8')));
if(manifest.phase!=='servers-ready')throw new Error('design_browser_servers_required');
const origin='http://localhost:3117', root=(page:Page)=>page.locator('.ds2');
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
function stage(info:{annotations:{type:string;description?:string}[]},name:'start'|'sign_in'|'import_assets'|'source_assets'|'save_reopen'|'exports'|'create_project'|'placement'|'revision_restore'|'complete'){info.annotations.push({type:'safe-stage',description:name});}
async function safe(action:()=>Promise<void>){try{await action();}catch{throw new Error('design_studio_browser_check_failed');}}
async function guard(context:BrowserContext){
 await context.routeWebSocket('**/*',socket=>{const url=new URL(socket.url());if(['ws://localhost:3117','ws://127.0.0.1:3227'].includes(url.origin))socket.connectToServer();else socket.close({code:1008,reason:'Acceptance origin rejected'});});
 await context.route('**/*',route=>{const url=new URL(route.request().url());return ['data:','blob:'].includes(url.protocol)||[origin,'http://127.0.0.1:3227'].includes(url.origin)?route.continue():route.abort('blockedbyclient');});
}
async function signIn(page:Page,user:'Alice'|'Bob'){
 await page.goto('/design');
 await page.getByText('Continue with AIBRY ID',{exact:true}).click();
 await expect(page.getByRole('heading',{name:'Mock AIBRY ID',exact:true})).toBeVisible();
 await page.getByRole('link',{name:`Sign in as ${user}`,exact:true}).click();
 await page.waitForURL('**/design');await expect(root(page)).toBeVisible();
}
async function design(context:BrowserContext,id:string):Promise<DesignArtwork>{const response=await context.request.get('/api/design-studio/designs/'+id);expect(response.status()).toBe(200);return response.json();}
async function body(context:BrowserContext,id:string):Promise<BodyProject>{const response=await context.request.get('/api/body-studio/'+id);expect(response.status()).toBe(200);return response.json();}
async function saveRevision(page:Page){
 const response=page.waitForResponse(r=>r.request().method()==='POST'&&/\/api\/design-studio\/designs\/[^/]+\/revisions$/.test(new URL(r.url()).pathname));
 await root(page).getByRole('button',{name:'Save revision',exact:true}).click();const done=await response;expect(done.status()).toBe(201);await expect(root(page).getByRole('button',{name:'Save revision',exact:true})).toBeEnabled();return done.json() as Promise<DesignArtwork>;
}
async function details(page:Page,summary:string){const section=root(page).locator('details').filter({has:page.locator('summary',{hasText:summary})}).first();if(await section.getAttribute('open')===null)await section.locator('summary').click();return section;}
test.beforeEach(async({context,page})=>{await guard(context);page.on('dialog',dialog=>['confirm','beforeunload'].includes(dialog.type())?dialog.accept():dialog.dismiss());});
test.afterEach(async({},info)=>{if(info.errors.length)info.errors.splice(0,info.errors.length,{message:'design_studio_browser_check_failed'});});

test('standalone artwork, stencil, flash persistence and studio round trip preserve originals and placement',async({page,context},info)=>{
 await safe(async()=>{
  stage(info,'sign_in');
  await signIn(page,'Alice');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  await expect(root(page).getByRole('button',{name:'Generate',exact:true})).toHaveAttribute('aria-current','page');
  let providerRequests=0;page.on('request',request=>{if(/\/generate$/.test(new URL(request.url()).pathname))providerRequests++;});
  const fixtures=await syntheticImageFixtures(),name=`Synthetic design ${info.project.name} ${manifest.runId.slice(0,8)}`;
  stage(info,'import_assets');
  await root(page).getByLabel('Open image',{exact:true}).setInputFiles({name:'synthetic-artwork.png',mimeType:'image/png',buffer:fixtures.artwork});
  await expect(root(page).getByRole('button',{name:'Edit',exact:true})).toHaveAttribute('aria-current','page');
  await root(page).getByLabel('Design name',{exact:true}).fill(name);
  const saved=await saveRevision(page);
  stage(info,'source_assets');
  expect(saved.revisions.length).toBeGreaterThanOrEqual(2);
  const original=saved.revisions[0],originalResponse=await context.request.get(original.url);expect(originalResponse.status()).toBe(200);
  const originalBytes=await originalResponse.body(),originalHash=digest(originalBytes);
  const decoded=await sharp(originalBytes).metadata();expect(decoded.hasAlpha).toBe(true);
  stage(info,'save_reopen');
  await page.reload();await root(page).getByRole('button',{name:'My Designs',exact:true}).click();
  const card=root(page).locator('article').filter({has:page.getByRole('heading',{name,exact:true})});
  await expect(card).toBeVisible();await card.getByRole('button',{name:'Edit',exact:true}).click();
  await root(page).getByRole('button',{name:'Stencil',exact:true}).click();
  stage(info,'exports');
  await root(page).getByLabel(/^Conversion/).selectOption('threshold');
  await expect(root(page).getByLabel('Stencil preview',{exact:true})).toBeVisible();
  const physical=await details(page,'Physical size and export');await physical.getByLabel('Width (mm)',{exact:true}).fill('25.4');
  const pending=page.waitForEvent('download');await physical.getByRole('button',{name:'Export PNG',exact:true}).click();const download=await pending;
  const directory=path.join(manifest.downloadsRoot,'design-'+info.project.name);await mkdir(directory,{recursive:true});const file=path.join(directory,'stencil.png');await download.saveAs(file);
  const stencil=await sharp(await readFile(file)).metadata();expect(stencil.width).toBe(300);expect(stencil.height).toBeGreaterThan(0);
  await root(page).getByLabel(/^Conversion/).selectOption('edges');await expect(root(page).getByLabel('Stencil preview',{exact:true})).toBeVisible();
  stage(info,'create_project');
  await root(page).getByRole('button',{name:'Flash Sheets',exact:true}).click();await root(page).getByLabel(/^Add saved design/).selectOption(saved.id);
  await root(page).getByLabel('Flash sheet name',{exact:true}).fill(name+' sheet');
  const sheetRequest=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/design-studio/flash-sheets');
  await root(page).getByRole('button',{name:'Save sheet',exact:true}).click();const sheetResponse=await sheetRequest;expect(sheetResponse.status()).toBe(201);const sheet=await sheetResponse.json();
  await page.reload();await root(page).getByRole('button',{name:'Flash Sheets',exact:true}).click();await root(page).getByLabel(/^Saved sheets/).selectOption(sheet.id);
  await expect(root(page).getByRole('button',{name:'Position artwork',exact:true})).toHaveCount(1);
  await root(page).getByRole('button',{name:'My Designs',exact:true}).click();await root(page).locator('article').filter({has:page.getByRole('heading',{name,exact:true})}).getByRole('button',{name:'Edit',exact:true}).click();
  const integration=await details(page,'Design details and Body Studio');
  stage(info,'placement');
  const transfer=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===`/api/design-studio/designs/${saved.id}/body-studio`);
  await integration.getByRole('button',{name:'Send saved artwork to Body Studio',exact:true}).click();const sent=await transfer;expect(sent.status()).toBe(201);const placed=await sent.json() as BodyProject;
  await page.waitForURL('**/body-studio?project=*');await expect(page.locator('.body-studio')).toBeVisible();
  const layer={...placed.document.layers[0],x:.35,y:.6,width:.3,rotation:22,opacity:.7};
  const changed=await context.request.patch('/api/body-studio/'+placed.id,{headers:{origin},data:{title:placed.title,document:{...placed.document,layers:[layer]},expectedVersion:placed.version}});expect(changed.status()).toBe(200);
  await page.reload();await page.locator('.body-layer button').first().click();
  await page.locator('.body-studio').getByRole('button',{name:'Edit selected artwork in Design Studio',exact:true}).click();await page.waitForURL('**/design?design=*');
  stage(info,'revision_restore');
  await expect(root(page)).toBeVisible();await root(page).getByRole('button',{name:'Mirror horizontal',exact:true}).click();await saveRevision(page);
  const roundtrip=await details(page,'Design details and Body Studio');await roundtrip.getByRole('button',{name:'Update original placement layer',exact:true}).click();await page.waitForURL('**/body-studio?project=*');
  const updated=await body(context,placed.id),actual=updated.document.layers[0];expect(actual.assetId).not.toBe(layer.assetId);
  expect({...actual,assetId:layer.assetId}).toEqual(layer);
  expect(digest(await(await context.request.get(original.url)).body())).toBe(originalHash);
  expect((await design(context,saved.id)).revisions[0].id).toBe(original.id);
  expect(providerRequests).toBe(0);
  stage(info,'complete');
 });
});

test('private design and flash routes deny another owner and expired sessions without provider access',async({browser,baseURL},info)=>{
 await safe(async()=>{
  stage(info,'start');
  expect(baseURL).toBe(origin);const alice=await browser.newContext({baseURL}),bob=await browser.newContext({baseURL});
  try{
   await guard(alice);await guard(bob);const a=await alice.newPage(),b=await bob.newPage();await signIn(a,'Alice');await signIn(b,'Bob');
   const session=await(await alice.request.get('/api/auth/session')).json(),fixtures=await syntheticImageFixtures();
   const created=await alice.request.post('/api/design-studio/designs',{headers:{origin},multipart:{name:`Private synthetic ${info.project.name}`,file:{name:'synthetic.png',mimeType:'image/png',buffer:fixtures.artwork}}});expect(created.status()).toBe(201);const owned=await created.json() as DesignArtwork;
   expect((await bob.request.get('/api/design-studio/designs/'+owned.id)).status()).toBe(404);expect((await bob.request.get(owned.url)).status()).toBe(404);
   expect((await bob.request.delete('/api/design-studio/designs/'+owned.id,{headers:{origin}})).status()).toBe(404);
   const sheets=await alice.request.post('/api/design-studio/flash-sheets',{headers:{origin},data:{name:'Private synthetic sheet',document:{paper:'a4',orientation:'portrait',marginMm:10,snap:true,stencilThreshold:128,items:[{id:crypto.randomUUID(),designId:owned.id,revisionId:owned.currentRevisionId,url:owned.url,xMm:10,yMm:10,widthMm:50,heightMm:50,rotation:0,mirror:false,stencil:false}]}}});expect(sheets.status()).toBe(201);const sheet=await sheets.json();expect((await bob.request.get('/api/design-studio/flash-sheets/'+sheet.id)).status()).toBe(404);
   expect((await alice.request.post('/api/design-studio/designs/'+owned.id+'/duplicate',{headers:{origin:'http://127.0.0.1:3117'},data:{}})).status()).toBe(403);
   await expireBrowserSession(session.profile.id);expect((await alice.request.get(owned.url)).status()).toBe(401);
   await a.reload();await expect(a.getByText('Continue with AIBRY ID',{exact:true})).toBeVisible();expect((await bob.request.get('/api/design-studio/designs')).status()).toBe(200);
   stage(info,'complete');
  }finally{await alice.close();await bob.close();}
 });
});
