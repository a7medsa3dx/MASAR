/** Actual customer board code with in-memory aggregate data on loopback. */
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const start=source.indexOf("let companyCustomerView = "),end=source.indexOf("// ---- وارد الموظفين ----",start);
assert.ok(start>=0&&end>start);
const fixture=`
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [owner,north,south]=[1,2,3].map(id);
const Owner={},A={activeNav:"customers"},$=id=>document.getElementById(id);
const getAppLocale=()=>"en",cairoToday=()=>"2026-12-11",num=String,money=String,lab=()=>"Customers";
const pageHead=title=>"<header><h2>"+title+"</h2></header>";
let company=north,role="owner",active,delay=false;
const publish=()=>{active={id:company};window.dispatchEvent(new CustomEvent("teamhub:company-context-change",{detail:provider.getSnapshot()}));};
const provider={enabled:true,getSnapshot:()=>({enabled:true,userId:owner,company:{active},gate:{allowed:role==="owner",decision:role==="owner"?"open_dashboard":"denied",companyId:company,role}})};
window.teamHubCompanyContextProvider=provider;
const canOpenTenantManagerCustomerView=key=>key==="customers"&&role==="owner";
window.calls=[];
const db={from(table){
  const filter={};let fields;
  const q={select(v){fields=v;return q;},eq(k,v){filter[k]=v;return q;},is(k,v){filter[k]=v;return q;},order(){return q;},
    async limit(){return read();},async range(){return read();}};
  async function read(){
    const scope=filter.company_id,month=filter.month_start,app=filter.app_name;
    if(scope!==company)throw Error("Unscoped read");
    window.calls.push({scope,month,app,table,fields});
    if(table==="company_customer_catalog_metrics")return {data:[{company_id:scope,application_type_id:1,app_name:"Registrations only",customers_count:1,application_rows_count:1,registered_amount:12345}]};
    if(table!=="company_customer_execution_metrics"||!month)throw Error("Unexpected read");
    const data=scope===south?[["Klivvr",2,240]]:month==="2026-11-01"?[["Valu",5,550]]:[["Aman",3,630],["Souhoola",4,440],[null,1,110]];
    if(delay&&app==="Souhoola"){delay=false;await new Promise(resolve=>{window.release=resolve;});}
    return {data:data.filter(row=>app===undefined||row[0]===app).map(([app_name,execution_count,executed_amount])=>
      ({company_id:scope,month_start:month,app_name,execution_count,executed_amount}))};
  }
  return q;
}};
${source.slice(start,end)}
active={id:north};await Owner.renderCustomers();
window.delaySouhoola=()=>{delay=true;window.release=undefined;};
window.switchCompany=()=>{company=south;publish();};
window.revoke=()=>{role="member";publish();};
`;
const html='<!doctype html><html><body><section id="customersSection"></section><script type="module" src="/fixture.mjs"></script></body></html>';
const server=createServer(async(req,res)=>{
  if(req.url==="/")return res.writeHead(200,{"Content-Type":"text/html"}).end(html);
  if(req.url==="/fixture.mjs")return res.writeHead(200,{"Content-Type":"text/javascript"}).end(fixture);
  if(!/^\/platform\/[a-z-]+\.mjs$/.test(req.url))return res.writeHead(404).end();
  try{res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(new URL(".."+req.url,import.meta.url)));}
  catch{res.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
  const context=await browser.newContext({serviceWorkers:"block"});
  const page=await context.newPage();page.setDefaultTimeout(8000);
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin);
  const app=page.getByLabel("Completed sales app"),result=page.locator("#companyCustomerExecutionResult");
  const count=async()=>result.locator("tbody tr").count();
  await app.locator("option").filter({hasText:"Souhoola"}).waitFor({state:"attached"});
  assert.deepEqual(await app.locator("option").allTextContents(),["All apps","Aman","Souhoola","Unclassified"]);
  await page.evaluate(()=>window.delaySouhoola());
  await app.selectOption({label:"Souhoola"});
  await page.waitForFunction(()=>typeof window.release==="function");
  await app.selectOption({label:"Aman"});
  await result.getByText("630",{exact:true}).waitFor();
  await page.evaluate(()=>window.release());
  assert.equal(await count(),1);
  await app.selectOption({label:"Unclassified"});
  await result.getByText("110",{exact:true}).waitFor();
  assert.equal(await count(),1);
  await page.getByLabel("Month",{exact:true}).fill("2026-11");
  await result.getByText("550",{exact:true}).waitFor();
  await app.locator("option").filter({hasText:"Valu"}).waitFor({state:"attached"});
  assert.deepEqual(await app.locator("option").allTextContents(),["All apps","Valu"]);
  await page.evaluate(()=>window.switchCompany());
  await result.getByText("240",{exact:true}).waitFor();
  await app.locator("option").filter({hasText:"Klivvr"}).waitFor({state:"attached"});
  assert.deepEqual(await app.locator("option").allTextContents(),["All apps","Klivvr"]);
  assert.doesNotMatch(await result.textContent(),/12345|Registrations only|Valu|Souhoola/);
  const calls=await page.evaluate(()=>window.calls);
  assert.ok(calls.some(c=>c.app===null&&c.month==="2026-12-01"));
  assert.ok(calls.some(c=>c.app==="Aman"&&c.month==="2026-12-01"));
  assert.ok(calls.some(c=>c.month==="2026-11-01"&&c.fields==="company_id,month_start,app_name"));
  await page.evaluate(()=>window.revoke());
  await result.waitFor({state:"detached"});
  console.log("Chromium completed-customer-sales filter: app, unclassified, month/company reset, no registration amounts, stale results and role loss.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
