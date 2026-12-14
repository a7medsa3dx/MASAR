/** Chromium component exercise of the same panel mounted on the real leave section. */
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const html=`<!DOCTYPE html><html lang="en"><body><section id="employeeDaysOffSection"></section><script type="module">
import {installCompanyLeaveReview} from "/platform/company-leave-review-view.mjs";
const uuid=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const actor=uuid(1),north=uuid(11),south=uuid(22);
let chosen=north,role="owner",authStatus="authenticated",active;
const company=()=>chosen===north?"Fixture North":"Fixture South";
const rows={
  [north]:{request_id:uuid(31),employee_id:uuid(41),leave_date:"2026-12-13",leave_type:"annual_leave",note:"private fixture"},
  [south]:{request_id:uuid(32),employee_id:uuid(42),leave_date:"2026-12-17",leave_type:"weekly_day_off"},
};
const set=()=>{active={actor:{user_id:actor,company_id:chosen},company:{id:chosen,name:company()}};
  window.dispatchEvent(new CustomEvent("teamhub:company-context-change"));};
set();
window.choose=where=>{chosen=where==="South"?south:north;set();};
window.roleAs=value=>{role=value;set();};
window.signOut=()=>{authStatus="signed_out";set();};
window.calls=[];window.approvalRefreshes=[];window.hold=false;window.refreshFails=false;
const supabase={auth:{async getSession(){return {data:{session:authStatus==="authenticated"?{user:{id:actor},access_token:"review-fixture"}:null}};}},
  functions:{async invoke(name,opts){
    const body=opts.body;
    if(opts.headers.Authorization!=="Bearer review-fixture")throw new Error("Expected fixture session");
    window.calls.push({name,body});
    if(name==="company-member-admin-directory")return {data:{success:true,company_id:chosen,employees:[
      {id:chosen===north?uuid(41):uuid(42),full_name:company()+" employee",active:true},
    ]}};
    const target=rows[body.company_id];
    if(body.action==="list"&&window.refreshFails)return {error:{context:new Response(null,{status:503})}};
    if(body.action==="list")return {data:{success:true,company_id:body.company_id,page:body.page,has_next:false,requests:target?[target]:[]}};
    if(!target||body.request_id!==target.request_id||body.employee_id!==target.employee_id||body.leave_type!==target.leave_type||
      body.leave_date!==target.leave_date)throw new Error("Wrong reviewed row");
    if(window.hold){window.hold=false;await new Promise(resolve=>{window.release=resolve;});}
    delete rows[body.company_id];
    return {data:{success:true,company_id:body.company_id,request_id:body.request_id,status:body.action==="approve"?"approved":"rejected"}};
  }}};
const provider={enabled:true,getSnapshot:()=>({userId:authStatus==="authenticated"?actor:null,authStatus,company:{active},
  gate:{allowed:true,role,companyId:chosen,decision:"open_dashboard"}})};
installCompanyLeaveReview({windowRef:window,supabase,provider,enabled:location.search!=="?off",canApprove:location.search==="?all",onApproved({employeeId,isCurrent}){
  window.approvalRefreshes.push({employeeId,current:isCurrent()});
  throw new Error("Synthetic calendar refresh failure");
}});
</script></body></html>`;
const server=createServer(async(req,res)=>{
  if(req.url==="/"||req.url==="/?all"||req.url==="/?off")return res.writeHead(200,{"Content-Type":"text/html"}).end(html);
  if(!/^\/platform\/[a-z-]+\.mjs$/.test(req.url))return res.writeHead(404).end();
  try{const data=await readFile(new URL(".."+req.url,import.meta.url));res.writeHead(200,{"Content-Type":"text/javascript"}).end(data);}
  catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
  const p=await browser.newPage();
  p.setDefaultTimeout(7000);
  await p.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const panel=p.locator("[data-company-leave-review]"),approver=panel.getByRole("button",{name:"Approve",exact:true}),
    rejector=panel.getByRole("button",{name:"Reject",exact:true});
  const open=()=>panel.locator("summary").click();
  await p.goto(origin+"/?off");await p.waitForLoadState("load");assert.equal(await panel.count(),0);
  await p.goto(origin+"/");await open();await panel.getByText(/Fixture North employee/).waitFor();
  assert.equal(await approver.count(),0);assert.equal(await rejector.count(),1);
  assert.doesNotMatch(await panel.textContent(),/private fixture/);
  await p.evaluate(()=>window.roleAs("team_leader"));await panel.waitFor({state:"hidden"});
  assert.doesNotMatch(await panel.textContent(),/Fixture North employee/);

  await p.goto(origin+"/?all");await open();await panel.getByText(/Fixture North employee/).waitFor();
  let confirmText;
  p.once("dialog",async dialog=>{confirmText=dialog.message();await dialog.dismiss();});
  await approver.click();
  assert.match(confirmText,/Fixture North · Fixture North employee · 2026-12-13 · Annual leave/);
  assert.equal(await p.evaluate(()=>window.calls.filter(c=>c.body.action==="approve").length),0);
  await p.evaluate(()=>{window.refreshFails=true;});
  p.once("dialog",d=>d.accept());await approver.click();
  const status=panel.getByRole("status");
  await status.getByText(/Could not load leave requests/).waitFor();
  assert.match(await status.textContent(),/Request approved\./);
  assert.deepEqual(await p.evaluate(()=>window.approvalRefreshes),[{employeeId:"00000000-0000-4000-8000-000000000041",current:true}]);
  assert.equal(await approver.count(),0);
  assert.equal(await p.evaluate(()=>window.calls.filter(c=>c.body.action==="approve").length),1);
  await p.evaluate(()=>{window.refreshFails=false;});
  await panel.getByRole("button",{name:"Refresh requests"}).click();
  await status.getByText("No pending requests here.",{exact:true}).waitFor();
  assert.deepEqual(await p.evaluate(()=>window.calls.find(c=>c.body.action==="approve").body),{
    action:"approve",request_id:"00000000-0000-4000-8000-000000000031",employee_id:"00000000-0000-4000-8000-000000000041",
    leave_date:"2026-12-13",leave_type:"annual_leave",company_id:"00000000-0000-4000-8000-000000000011",
  });
  await p.evaluate(()=>window.choose("South"));await panel.locator("summary").waitFor();
  await open();await panel.getByText(/Fixture South employee/).waitFor();
  await p.evaluate(()=>{window.hold=true;});
  p.once("dialog",d=>d.accept());await approver.click();
  await p.waitForFunction(()=>typeof window.release==="function");
  await p.evaluate(()=>{window.choose("North");window.release();});
  await panel.locator("summary").waitFor();
  assert.doesNotMatch(await panel.textContent(),/Fixture South employee|Request approved/);
  assert.equal(await p.evaluate(()=>window.approvalRefreshes.length),1);
  await p.evaluate(()=>window.signOut());await panel.waitFor({state:"hidden"});
  console.log("Chromium company leave review: default off, owner-only scope, confirmed approval survives read refresh failure; stale approval cannot trigger a refresh after switching or signing out.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
