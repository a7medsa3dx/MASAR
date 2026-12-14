import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const html=`<!doctype html><html lang="en"><body><section id="employeeDashboardSection">
<div class="emp-tab on" data-tab="account"><p id="existing">Existing account controls</p></div>
</section><script type="module">
import {installEmployeeCompanyAccount} from "/platform/employee-company-account-view.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [employee,other,north,south]=[1,2,3,4].map(id);
let user=employee,company=north,role="member",active,error=null,hold=false,bad=false;
let snapshot;
window.APP={profile:{id:employee,username:"employee.one",employee_code:"NOT-A-USERNAME"}};
window.calls=[];
const publish=()=>{active={actor:{user_id:user,company_id:company,role},company:{id:company}};
  snapshot={authStatus:user?"authenticated":"signed_out",userId:user,company:{active},
    gate:{allowed:!!user,decision:"open_dashboard",companyId:company,role}};
  window.dispatchEvent(new Event("teamhub:company-context-change"));
};
const provider={enabled:true,getSnapshot:()=>snapshot};
const supabase={auth:{async getSession(){return {data:{session:user?{user:{id:error??user},access_token:"synthetic"}:null}};}},
  functions:{async invoke(name,{body,headers}){
    window.calls.push({name,company:body.company_id,username:body.username,pinned:headers.Authorization==="Bearer synthetic"});
    if(body.company_id!==company)throw Error("Workspace mismatch");
    if(hold){hold=false;await new Promise(resolve=>{window.resume=resolve;});}
    return {data:{success:true,company_id:bad?other:body.company_id,username:body.username}};
  }}};
window.fixture={changeCompany(){company=south;publish();},hold(){hold=true;window.resume=undefined;},
  mismatch(){bad=true;},otherSession(){error=other;},signout(){user=null;window.APP.profile=null;publish();}};
publish();
installEmployeeCompanyAccount({provider,supabase,usernameEnabled:location.search==="?fixture"});
</script></body></html>`;
const server=createServer(async(req,res)=>{
  if(req.url==="/"||req.url==="/?fixture")return res.writeHead(200,{"Content-Type":"text/html"}).end(html);
  if(!["/platform/employee-company-account-view.mjs","/platform/company-attendance-client.mjs"].includes(req.url))return res.writeHead(404).end();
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
  const panel=page.locator("[data-company-employee-account]"),name=panel.locator("[data-company-employee-username]");
  const save=panel.getByRole("button",{name:"Save username"}),field=panel.getByLabel("Username");
  await name.getByText("employee.one",{exact:true}).waitFor();
  assert.equal(await save.count(),0);
  assert.doesNotMatch(await panel.textContent(),/NOT-A-USERNAME/);
  await page.goto(origin+"/?fixture");
  await field.fill(" New.Name ");
  await save.click();
  await name.getByText("new.name",{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls[0]),{name:"employee-account-update",
    company:"00000000-0000-4000-8000-000000000003",username:"new.name",pinned:true});
  await page.evaluate(()=>window.fixture.hold());
  await field.fill("stale.name");await save.click();
  await page.waitForFunction(()=>typeof window.resume==="function");
  await page.evaluate(()=>{window.fixture.changeCompany();window.resume();});
  await field.waitFor();
  assert.equal(await field.inputValue(),"new.name");
  await page.evaluate(()=>window.fixture.mismatch());
  await field.fill("south.name");await save.click();
  await panel.getByRole("status").getByText(/Could not confirm/).waitFor();
  assert.equal(await name.textContent(),"new.name");
  await page.evaluate(()=>window.fixture.otherSession());
  await field.fill("other.name");await save.click();
  await panel.getByRole("status").getByText(/Could not confirm/).waitFor();
  assert.equal(await page.evaluate(()=>window.calls.length),3);
  await page.evaluate(()=>window.fixture.signout());
  await panel.waitFor({state:"hidden"});
  assert.equal(await name.textContent(),"");
  assert.equal(await page.locator("#existing").textContent(),"Existing account controls");
  console.log("Chromium tenant employee account: read-only default, gated exact authenticated rename, no wrong-workspace/session result, signout clears.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
