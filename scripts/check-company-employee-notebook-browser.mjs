/** Loopback browser verification with synthetic tenant and notebook responses. */
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const page=`<!doctype html><html lang="en"><body>
<section id="employeeDashboardSection"><div class="on emp-tab" data-tab="today"></div></section>
<script type="module">
import {installEmployeeCompanyNotebook} from "/platform/employee-company-notebook-view.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const employee=id(1),north=id(20),south=id(30);
window.APP={profile:{id:employee}};
const state={authStatus:"authenticated",userId:employee};
window.choose=value=>{
  const companyId=value==="South"?south:north;
  state.company={active:{actor:{user_id:employee,company_id:companyId,role:"member"},company:{id:companyId}}};
  state.gate={allowed:true,decision:"open_dashboard",role:"member",companyId};
  dispatchEvent(new Event("teamhub:company-context-change"));
};
choose("North");
window.calls=[];window.notesFail=true;window.hold=false;
window.taskCalls=[];window.completed={};window.fixtureStamp="2026-12-11T09:00:00.123456+00:00";
window.TEAMHUB_EMPLOYEE_COMPANY_TASK_COMPLETION_ENABLED=true;
installEmployeeCompanyNotebook({windowRef:window,enabled:true,provider:{enabled:true,getSnapshot:()=>state},supabase:{
  auth:{async getSession(){return {data:{session:{user:{id:employee,is_anonymous:false},access_token:"fixture-token"}}};}},
  functions:{async invoke(name,{body,headers}){
    const activeCompany=state.gate.companyId;
    if(name!=="company-employee-task-completion"||headers.Authorization!=="Bearer fixture-token"||
      body.company_id!==activeCompany||body.task_id!==id(activeCompany===north?10:11)||
      body.expected_updated_at!==window.fixtureStamp||Object.keys(body).length!==3)throw Error("Unexpected task write");
    window.taskCalls.push(body);
    if(window.taskConflict)return {error:{context:{status:409}}};
    if(window.holdCompletion)await new Promise(resolve=>window.releaseCompletion=resolve);
    window.completed[body.company_id]=true;
    return {data:{company_id:body.company_id,task_id:body.task_id,completed:true,updated_at:"2026-12-11T09:10:00.123456+00:00"}};
  }},
  from(table){
    if(table!=="employee_daily_notes")throw Error("Unexpected table");
    const f={};
    return {select(){return this;},eq(k,v){f[k]=v;return this;},order(){return this;},async limit(){
      if(f.employee_id!==employee||![north,south].includes(f.company_id)||!["note","task"].includes(f.kind))throw Error("Unexpected scope");
      const scope=f.company_id===north?"North":"South";
      window.calls.push(scope+" "+f.kind);
      if(f.kind==="note"&&scope==="North"&&window.notesFail)return {error:Error("Fixture temporarily offline")};
      if(f.kind==="note"&&scope==="North"&&window.hold)await new Promise(resolve=>window.release=resolve);
      return {data:[{...f,id:id(scope==="North"?10:11),title:null,body:scope+" "+f.kind,updated_at:window.fixtureStamp,share_all:false,is_shared:false,share_scope:"none",is_completed:window.completed[f.company_id]===true}]};
    }};
  }
}});
</script></body></html>`;
const server=createServer(async(req,res)=>{
  if(req.url==="/")return res.writeHead(200,{"Content-Type":"text/html"}).end(page);
  if(!/^\/platform\/[a-z0-9-]+\.mjs$/.test(req.url))return res.writeHead(404).end();
  try{res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(new URL(".."+req.url,import.meta.url)));}
  catch{res.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
  const p=await browser.newPage();p.setDefaultTimeout(6500);
  await p.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await p.goto(origin);
  const panel=p.locator("[data-employee-company-notebook]"),open=()=>panel.locator(":scope > summary").click();
  await p.evaluate(()=>{window.TEAMHUB_EMPLOYEE_COMPANY_TASK_COMPLETION_ENABLED=false;});
  await open();
  await panel.getByText("North task",{exact:true}).waitFor();
  assert.equal(await panel.getByRole("button",{name:"Mark complete",exact:true}).count(),0);
  const retry=panel.getByRole("button",{name:"Retry notes"});
  await retry.waitFor();
  await p.evaluate(()=>{window.notesFail=false;window.hold=true;});
  await retry.click();
  await p.waitForFunction(()=>typeof window.release==="function");
  assert.equal(await retry.isDisabled(),true);
  await p.evaluate(()=>{window.TEAMHUB_EMPLOYEE_COMPANY_TASK_COMPLETION_ENABLED=true;window.choose("South");window.release();});
  await p.waitForFunction(()=>!document.querySelector("[data-employee-company-notebook]").open);
  await open();
  await panel.getByText("South note",{exact:true}).waitFor();
  await panel.getByText("South task",{exact:true}).waitFor();
  assert.doesNotMatch(await panel.textContent(),/North/);
  assert.deepEqual(await p.evaluate(()=>window.calls),["North note","North task","North note","South note","South task"]);
  const complete=panel.getByRole("button",{name:"Mark complete",exact:true});
  const confirm=panel.getByRole("button",{name:"Confirm completion",exact:true});
  await complete.click();
  assert.deepEqual(await p.evaluate(()=>window.taskCalls),[]);
  await p.evaluate(()=>{window.taskConflict=true;});
  await confirm.click();
  await panel.getByText("The task changed. Review it before trying again.",{exact:false}).waitFor();
  await p.evaluate(()=>{window.taskConflict=false;window.holdCompletion=true;});
  await complete.click();
  await confirm.click();
  await p.waitForFunction(()=>typeof window.releaseCompletion==="function");
  await p.evaluate(()=>{window.choose("North");window.releaseCompletion();window.holdCompletion=false;window.hold=false;});
  await p.waitForFunction(()=>!document.querySelector("[data-employee-company-notebook]").open);
  await open();
  await panel.getByText("North task",{exact:true}).waitFor();
  assert.doesNotMatch(await panel.textContent(),/South|Task marked complete/);
  await complete.click();
  await confirm.click();
  await panel.getByText("Task marked complete.",{exact:false}).waitFor();
  assert.equal(await complete.count(),0);
  await panel.getByRole("combobox",{name:"Task status"}).selectOption("completed");
  await panel.getByText("North task",{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.taskCalls.length),3);
  console.log("Chromium notebook: task confirmation, revision conflict, persisted completion and stale workspace response isolation.");
}finally{
  await browser?.close();await new Promise(resolve=>server.close(resolve));
}
