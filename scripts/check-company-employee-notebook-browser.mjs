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
installEmployeeCompanyNotebook({windowRef:window,enabled:true,provider:{enabled:true,getSnapshot:()=>state},supabase:{
  from(table){
    if(table!=="employee_daily_notes")throw Error("Unexpected table");
    const f={};
    return {select(){return this;},eq(k,v){f[k]=v;return this;},order(){return this;},async limit(){
      if(f.employee_id!==employee||![north,south].includes(f.company_id)||!["note","task"].includes(f.kind))throw Error("Unexpected scope");
      const scope=f.company_id===north?"North":"South";
      window.calls.push(scope+" "+f.kind);
      if(f.kind==="note"&&scope==="North"&&window.notesFail)return {error:Error("Fixture temporarily offline")};
      if(f.kind==="note"&&scope==="North"&&window.hold)await new Promise(resolve=>window.release=resolve);
      return {data:[{...f,id:id(scope==="North"?10:11),title:null,body:scope+" "+f.kind,updated_at:"2026-12-11T09:00:00Z"}]};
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
  await open();
  await panel.getByText("North task",{exact:true}).waitFor();
  const retry=panel.getByRole("button",{name:"Retry notes"});
  await retry.waitFor();
  await p.evaluate(()=>{window.notesFail=false;window.hold=true;});
  await retry.click();
  await p.waitForFunction(()=>typeof window.release==="function");
  assert.equal(await retry.isDisabled(),true);
  await p.evaluate(()=>{window.choose("South");window.release();});
  await p.waitForFunction(()=>!document.querySelector("[data-employee-company-notebook]").open);
  await open();
  await panel.getByText("South note",{exact:true}).waitFor();
  await panel.getByText("South task",{exact:true}).waitFor();
  assert.doesNotMatch(await panel.textContent(),/North/);
  assert.deepEqual(await p.evaluate(()=>window.calls),["North note","North task","North note","South note","South task"]);
  console.log("Chromium notebook: notes retry without task reload; delayed retry discarded on workspace switch.");
}finally{
  await browser?.close();await new Promise(resolve=>server.close(resolve));
}
