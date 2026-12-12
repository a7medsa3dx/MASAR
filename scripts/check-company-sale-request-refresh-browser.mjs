import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const start=source.indexOf("function companySalesPerformanceEnabled()"),end=source.indexOf('$("manageSalesButton").addEventListener',start);
assert.ok(start>=0&&end>start);
const fixture=`
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [owner,north,south]=[1,2,3].map(id);
const $=id=>document.getElementById(id);
let company=north,role="owner",active,mode=null,revision=0;
const provider={enabled:true,getSnapshot:()=>({enabled:true,userId:owner,company:{active},
  gate:{allowed:role==="owner",decision:role==="owner"?"open_dashboard":"denied",companyId:company,role}})};
window.teamHubCompanyContextProvider=provider;
window.TEAMHUB_COMPANY_MANAGER_SALES_ENABLED=true;
window.EL={A:{isOwner:true,authUser:{id:owner}}};
window.teamHubCompanyDashboardEntry={getRoute(user){return user===owner&&role==="owner"?{shell:"manager",companyId:company,role}:null;}};

const publish=()=>{active={id:company};window.dispatchEvent(new CustomEvent("teamhub:company-context-change",{detail:provider.getSnapshot()}));};
window.test={hold(http){window.test.release=undefined;mode=http;},toSouth(){company=south;publish();},revoke(){role="member";publish();}};
const db={from(table){
  const where={};
  const q={select(){return q;},eq(k,v){where[k]=v;return q;},gte(k,v){where[k]=v;return q;},lt(){return q;},
    order(){return q;},async maybeSingle(){return {data:null};},async range(){
      if(where.company_id!==company)throw Error("Wrong company");
      if(table==="monthly_employee_sales_performance")return {data:[]};
      if(table!=="company_sale_request_queue")throw Error("Unexpected table");
      const index=++revision,pinned=where.company_id,status=where.status,sale_date=where.sale_date;
      if(mode!==null){
        const held=mode;mode=null;await new Promise(resolve=>{window.test.release=resolve;});
        if(held!==200)return {status:held,error:{message:"Synthetic"}};
      }
      const employee_name=(pinned===north?"North":"South")+" "+status+" "+index;
      return {status:200,data:[{company_id:pinned,id:index,sale_date,status,employee_name,sale_type:"plus",amount:77}]};
    }};
  return q;
}};
${source.slice(start,end)}
active={id:north};await mountCompanySalesPerformance();
`;
const html='<!doctype html><html lang="en"><body><section id="salesManagementSection">'+
 '<div id="companySalesPerformancePanel"></div><div id="legacySalesManagementPanel"></div></section>'+
 '<script type="module" src="/fixture.mjs"></script></body></html>';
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
  const context=await browser.newContext({serviceWorkers:"block"}),page=await context.newPage();
  page.setDefaultTimeout(8000);
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin);
  const rows=page.locator("#companySaleRequestResult"),button=page.getByRole("button",{name:"Refresh requests"});
  const feedback=page.locator("#companySaleRequestFeedback");
  await rows.getByText("North pending 1",{exact:true}).waitFor();
  const hold=async code=>{await page.evaluate(code=>window.test.hold(code),code);await button.click();
    await page.waitForFunction(()=>typeof window.test.release==="function");};
  const release=()=>page.evaluate(()=>window.test.release());
  await hold(503);
  assert.match(await rows.textContent(),/North pending 1/);
  await feedback.getByText("Refreshing sale requests…",{exact:true}).waitFor();
  await release();
  await feedback.getByText("Refresh failed. Showing the last loaded results.",{exact:true}).waitFor();
  assert.match(await rows.textContent(),/North pending 1/);
  await hold(403);await release();
  await feedback.getByText("Sale requests could not load.",{exact:true}).waitFor();
  assert.equal(await rows.textContent(),"");
  await button.click();
  await rows.getByText("North pending 4",{exact:true}).waitFor();
  await hold(200);
  await page.getByLabel("Status",{exact:true}).selectOption("recorded");
  await rows.getByText("North recorded 6",{exact:true}).waitFor();
  await release();
  assert.doesNotMatch(await rows.textContent(),/North pending/);
  await hold(200);
  await page.evaluate(()=>{window.test.toSouth();window.test.release();});
  await rows.getByText("South pending 8",{exact:true}).waitFor();
  assert.doesNotMatch(await rows.textContent(),/North/);
  await hold(200);
  await page.evaluate(()=>{window.test.revoke();window.test.release();});
  await rows.waitFor({state:"detached"});
  console.log("Chromium sale queue refresh kept current scoped data during a transient failure and dropped it on denial, scope change or stale response.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
