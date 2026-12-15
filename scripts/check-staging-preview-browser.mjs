// Optional local browser smoke: all app and backend traffic stays on loopback.
// Supply locally installed Playwright and the Supabase SDK's browser UMD.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {extname,join} from "node:path";
import {pathToFileURL} from "node:url";
import {buildStagingPreview} from "./build-staging-preview.mjs";

const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE??"node_modules/playwright-core/index.mjs").href);
const sdk=await readFile(process.env.TEAMHUB_BROWSER_SUPABASE_SDK??"node_modules/@supabase/supabase-js/dist/umd/supabase.js");
const root=await mkdtemp(join(tmpdir(),"teamhub-browser-preview-"));
const artifact=join(root,"preview"), managerArtifact=join(root,"manager-preview");
const servers=[];
const start=async handler=>{
  const server=createServer(handler);
  servers.push(server);
  await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  return "http://127.0.0.1:"+server.address().port;
};
const staticPreview=async(req,res)=>{
  const requestUrl=new URL(req.url,"http://127.0.0.1");
  const name=requestUrl.pathname.slice(1)||"index.html";
  if(!/^(?:platform\/)?[a-zA-Z0-9_.-]+$/.test(name)){res.writeHead(404).end();return;}
  try{
    const target=name==="index.html"&&requestUrl.searchParams.get("profile")==="manager"?managerArtifact:artifact;
    const file=await readFile(join(target,name));
    const mime={".mjs":"text/javascript",".html":"text/html; charset=utf-8",".png":"image/png",".ico":"image/x-icon"};
    res.writeHead(200,{"Content-Type":mime[extname(name)]??"application/octet-stream","Cache-Control":"no-store"}).end(file);
  }catch{res.writeHead(404).end();}
};
let browser;
try{
  const appOrigin=await start(staticPreview),wrongOrigin=await start(staticPreview);
  const fixtureRequests=[];
  const backendOrigin=await start((req,res)=>{
    const headers={"Access-Control-Allow-Origin":appOrigin,"Access-Control-Allow-Headers":"*","Access-Control-Allow-Methods":"POST,OPTIONS"};
    if(req.method==="OPTIONS"){res.writeHead(204,headers).end();return;}
    fixtureRequests.push({method:req.method,url:req.url,key:req.headers.apikey});
    res.writeHead(400,{...headers,"Content-Type":"application/json"}).end('{"message":"Synthetic auth response","error_code":"invalid_credentials"}');
  });
  const publishableKey="sb_publishable_loopback_fixture_abcdefghijklmnopqrstuvwxyz";
  await buildStagingPreview({outDir:artifact,appOrigin,backendOrigin,publishableKey});
  await buildStagingPreview({outDir:managerArtifact,appOrigin,backendOrigin,publishableKey,
    managerSaleReviewEnabled:true,managerSaleApprovalEnabled:true});
  browser=await chromium.launch({headless:true,executablePath:process.env.TEAMHUB_CHROMIUM??"/usr/bin/chromium",
    args:["--no-sandbox","--disable-background-networking"]});
  const context=await browser.newContext();
  await context.route("**/*",async route=>{
    const url=route.request().url();
    if(url==="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"){
      return route.fulfill({body:sdk,contentType:"text/javascript"});
    }
    const origin=new URL(url).origin;
    if([appOrigin,wrongOrigin,backendOrigin].includes(origin))return route.continue();
    return route.abort(); // Never send any external request from the smoke test.
  });
  const wrong=await context.newPage();
  await wrong.goto(wrongOrigin+"/?profile=manager",{waitUntil:"domcontentloaded"});
  assert.equal(await wrong.evaluate(()=>Boolean(window.db)),false);
  assert.match(await wrong.locator("body").textContent(),/wrong origin/);
  assert.equal(await wrong.evaluate(()=>window.TEAMHUB_COMPANY_EXISTING_CUSTOMER_SALE_APPROVAL_ENABLED),undefined);
  assert.deepEqual(fixtureRequests,[]);
  const page=await context.newPage();
  await page.goto(appOrigin,{waitUntil:"domcontentloaded"});
  assert.equal(await page.evaluate(()=>Boolean(window.db)),true);
  assert.equal(await page.evaluate(()=>window.TEAMHUB_COMPANY_EXISTING_CUSTOMER_SALE_APPROVAL_ENABLED),undefined);
  const manager=await context.newPage();
  await manager.goto(appOrigin+"/?profile=manager",{waitUntil:"domcontentloaded"});
  assert.equal(await manager.evaluate(()=>Boolean(window.db)),true);
  assert.deepEqual(await manager.evaluate(()=>[
    window.TEAMHUB_COMPANY_MANAGER_SALES_ENABLED,window.TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED,
    window.TEAMHUB_COMPANY_SALE_REQUEST_REVIEW_ENABLED,window.TEAMHUB_COMPANY_EXISTING_CUSTOMER_SALE_APPROVAL_ENABLED,
    window.TEAMHUB_EMPLOYEE_PENDING_SALE_SUBMIT_ENABLED??null
  ]),[true,true,true,true,null]);
  assert.equal(await manager.evaluate(async()=>(await navigator.serviceWorker.getRegistrations()).length),0);
  await page.evaluate(async()=>{
    await window.db.auth.signInWithPassword({email:"synthetic@example.invalid",password:"Synthetic123"});
  });
  assert.deepEqual(fixtureRequests,[{method:"POST",url:"/auth/v1/token?grant_type=password",key:publishableKey}]);
  assert.equal(await page.evaluate(async()=>(await navigator.serviceWorker.getRegistrations()).length),0);
  const reached=[];
  await context.route("https://unapproved.example.invalid/**",route=>{reached.push(route.request().url());return route.abort();});
  assert.equal(await page.evaluate(async()=>{
    try{await fetch("https://unapproved.example.invalid/check");return false;}catch{return true;}
  }),true);
  assert.deepEqual(reached,[]); // The document policy rejected it before routing.
  assert.equal(await manager.evaluate(async()=>{
    try{await fetch("https://unapproved.example.invalid/check");return false;}catch{return true;}
  }),true);
  assert.deepEqual(reached,[]);
  console.log("Chromium preview isolation passed: fixture-only SDK auth destination, wrong origin denied, CSP enforced, no worker.");
  console.log("Manager review and approval activate only in the explicit isolated preview; employee submission stays disabled.");
}finally{
  await browser?.close();
  await Promise.all(servers.map(server=>new Promise(resolve=>server.close(resolve))));
  await rm(root,{force:true,recursive:true});
}
