/** Actual report UI module and CSV code against loopback-only synthetic data. */
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const extract=(from,until)=>{
  const first=source.indexOf(from),last=source.indexOf(until,first+from.length);
  assert.ok(first!==-1&&last>first);
  return source.slice(first,last);
};
const fixture=`
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [actor,north,south,employee,record]=[1,2,3,4,5].map(id);
const Owner={},A={activeNav:"reports"},$=id=>document.getElementById(id);
const getAppLocale=()=>"en",cairoToday=()=>"2026-12-11",num=String;
const esc=value=>{const x=document.createElement("span");x.textContent=String(value);return x.innerHTML;};
const pageHead=(title,sub,actions)=>"<header><h2>"+title+"</h2>"+actions+"</header>";
const toast=copy=>document.body.dataset.toast=copy;
let company=north, role="owner",active,halt=false,hidden=false;
const publish=()=>{active={actor:{user_id:actor,role,company_id:company},company:{id:company}};
  window.dispatchEvent(new CustomEvent("teamhub:company-context-change",{detail:provider.getSnapshot()}));};
const provider={enabled:true,getSnapshot:()=>({enabled:true,userId:actor,company:{active},gate:{allowed:true,decision:"open_dashboard",role,companyId:company}})};
window.teamHubCompanyContextProvider=provider;
const canOpenTenantManagerReports=()=>["owner","admin"].includes(role);
const loadCompanyAdminEmployeeChoices=async()=>[{id:employee,full_name:company===north?"Fixture North":"Fixture South"}];
window.reads=[];
const db={from(table){
  const filter={};
  const q={select:()=>q,order:()=>q,lte:()=>q,eq(k,v){filter[k]=v;return q;},
    in(k,v){filter[k]=v;return q;},
    async range(){
      const scope=filter.company_id;
      if(scope!==company)throw Error("Wrong scope");
      window.reads.push({table,scope});
      if(table==="employee_task_settings")return {data:[{company_id:scope,employee_id:employee,setting_value:!hidden}]};
      if(table!=="daily_reports"||!filter.employee_id.includes(employee))throw Error("Unexpected read");
      if(halt){halt=false;await new Promise(resolve=>{window.releaseExport=resolve;});}
      return {data:[{id:record,company_id:scope,employee_id:employee,report_date:filter.report_date,
        campaign_title_snapshot:scope===north?"=Fixture North":"Fixture South",total_messages:9,
        interested:2,no_reply:4,not_interested:1,with_them:2,notes:"must stay private",phone:"must stay private"}]};
    }};
  return q;
}};
${extract("function csv(name, rows)","const typeName =")}
${extract("let ownerReportsLoadId = 0;","async function loadReports()")}
publish();
window.holdExport=()=>{halt=true;window.releaseExport=undefined;};
window.chooseSouth=()=>{company=south;publish();};
window.revoke=()=>{role="member";publish();};
window.hideReports=()=>{hidden=true;};
await Owner.renderReports();
`;
const html='<!doctype html><html><body><section id="reportsSection"></section><script type="module" src="/fixture.mjs"></script></body></html>';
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
  const context=await browser.newContext({acceptDownloads:true,serviceWorkers:"block"});
  const page=await context.newPage();page.setDefaultTimeout(8000);
  await page.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin);
  const action=page.getByRole("button",{name:"Export daily summary"});
  await page.locator("#rpCompanyResults").getByText("=Fixture North",{exact:true}).waitFor();
  const requested=page.waitForEvent("download");
  await action.click();
  const northCsv=await requested;
  assert.equal(northCsv.suggestedFilename(),"company-daily-summary-2026-12-11.csv");
  const contents=await readFile(await northCsv.path(),"utf8");
  assert.match(contents,/"Fixture North","'=Fixture North","9"/);
  assert.doesNotMatch(contents,/must stay private|Fixture South/);
  const downloads=[];page.on("download",download=>downloads.push(download));
  await page.evaluate(()=>window.holdExport());await action.click();
  await page.waitForFunction(()=>typeof window.releaseExport==="function");
  await page.evaluate(()=>{window.chooseSouth();window.releaseExport();});
  await page.locator("#rpCompanyResults").getByRole("cell",{name:"Fixture South"}).first().waitFor();
  assert.equal(downloads.length,0,"stale company export must not be downloaded");
  await page.evaluate(()=>window.hideReports());
  await action.click();
  await page.getByText("No visible reports for this date.").waitFor();
  assert.equal(await action.isDisabled(),true);
  assert.equal(downloads.length,0,"policy changed before export");
  await page.evaluate(()=>window.revoke());
  await action.waitFor({state:"detached"});
  console.log("Chromium manager report export: exact company and date, CSV download, spreadsheet text safety, policy reread and stale export suppression.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
