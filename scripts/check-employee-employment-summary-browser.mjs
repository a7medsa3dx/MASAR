import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const html=`<!doctype html><html lang="en"><body><section id="employeeDashboardSection">
<div class="emp-tab on" data-tab="account"><p>Existing account</p></div></section><script type="module">
import {installEmployeeEmploymentSummary} from "/platform/employee-company-employment-summary.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [actor,north,south]=[1,2,3].map(id);
let company=north,active,allowed=true,hold=false;
window.APP={profile:{id:actor}};
const publish=()=>{active={actor:{user_id:actor,role:"member",company_id:company},company:{id:company}};
  window.dispatchEvent(new Event("teamhub:company-context-change"));};
const provider={enabled:true,getSnapshot:()=>({userId:actor,authStatus:"authenticated",company:{active},
  gate:{allowed,decision:allowed?"open_dashboard":"denied",companyId:company,role:"member"}})};
window.choice={hold(){hold=true;window.release=undefined;},south(){company=south;publish();},revoke(){allowed=false;publish();}};
window.calls=[];
const supabase={auth:{async getSession(){return {data:{session:{user:{id:actor},access_token:"fixture-only"}}};}},
  functions:{async invoke(name,{body,headers}){
    const scope=body.company_id,isNorth=scope===north;
    window.calls.push({name,body,authenticated:headers.Authorization==="Bearer fixture-only"});
    if(hold){hold=false;await new Promise(resolve=>{window.release=resolve;});}
    return {data:{success:true,company_id:scope,employee_id:actor,summary:{status:"published",
      job_title:isNorth?"Old North fixture":"<i>South fixture</i>",effective_from:"2026-12-01",
      work_start:"09:00:00",work_end:"18:00:00",break_minutes:45}}};
  }}
};
publish();
installEmployeeEmploymentSummary({provider,supabase,enabled:location.search==="?on"});
</script></body></html>`;
const allowed=new Set(["/platform/employee-company-employment-summary.mjs","/platform/company-attendance-client.mjs","/platform/employee-company-account-view.mjs"]);
const server=createServer(async(req,res)=>{
  if(req.url==="/"||req.url==="/?on")return res.writeHead(200,{"Content-Type":"text/html"}).end(html);
  if(!allowed.has(req.url))return res.writeHead(404).end();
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
  const panel=page.locator("[data-employee-employment-summary]");
  assert.equal(await panel.count(),0);
  await page.goto(origin+"/?on");
  const title=panel.locator("summary");
  assert.equal(await page.evaluate(()=>window.calls.length),0);
  await page.evaluate(()=>window.choice.hold());await title.click();
  await page.waitForFunction(()=>typeof window.release==="function");
  await page.evaluate(()=>window.choice.south());
  assert.equal(await panel.evaluate(node=>node.open),false);
  await title.click();
  await panel.getByText("<i>South fixture</i>",{exact:true}).waitFor();
  assert.equal(await panel.locator("i,button,a,input").count(),0);
  await page.evaluate(()=>window.release());
  assert.doesNotMatch(await panel.textContent(),/Old North fixture/);
  assert.deepEqual(await page.evaluate(()=>window.calls.map(x=>[x.name,x.body.action,x.authenticated])),[
    ["company-employment-terms","read_own_published_summary",true],["company-employment-terms","read_own_published_summary",true]
  ]);
  await page.evaluate(()=>window.choice.revoke());
  await panel.waitFor({state:"hidden"});
  assert.equal(await panel.locator("dd").count(),0);
  console.log("Chromium employment summary: default-off, authenticated read only, isolated workspaces, inert text, and revocation clears.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
