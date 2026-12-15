import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const origin="http://localhost:32177";
const fixture=`<!doctype html><html lang="en"><body><section id="employeeDashboardSection"><section class="emp-tab on" data-tab="today"></section></section>
<script type="module">
import {installEmployeeSaleApplicationCatalog} from "/platform/company-employee-sale-application-catalog.mjs";
import {installEmployeeSaleRequestHistory} from "/platform/company-employee-sale-request-history-view.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const employee=id(1),north=id(10),south=id(20),app=()=>company===north?id(11):id(21),type=()=>company===north?id(12):id(22);
let company=north,active,authCallback;
function select(workspace){
 company=workspace;active={actor:{user_id:employee,company_id:company},company:{id:company}};
 window.dispatchEvent(new Event("teamhub:company-context-change"));
}
select(north);
window.toSouth=()=>select(south);
window.APP={profile:{id:employee}};
window.calls=[];window.awaited=0;window.historyReads=0;window.mode="lost";
window.TEAMHUB_EMPLOYEE_PENDING_SALE_SUBMIT_ENABLED=location.search!=="?off";
window.TEAMHUB_EMPLOYEE_SALE_REQUEST_HISTORY_ENABLED=true;
window.TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED=location.search!=="?no-lists";
const provider={enabled:true,getSnapshot:()=>({company:{active},userId:employee,authStatus:"authenticated",
 gate:{allowed:true,decision:"open_dashboard",role:"member",companyId:company}})};
const supabase={auth:{getSession:async()=>({data:{session:{user:{id:employee},access_token:"fixture-employee"}}}),
 onAuthStateChange(fn){authCallback=fn;return {data:{subscription:{unsubscribe(){}}}};}},
 rpc:async(name,params)=>{
   const bound=params.p_company_id??params.p_company;
   if(bound!==company)throw Error("unexpected company fixture");
   if(name==="get_company_employee_sale_pending_catalog")return {data:[{company_id:company,application_type_id:app(),label:company===north?"North app":"South app"}]};
   if(name==="read_company_employee_sale_categories")return {data:{company_id:company,categories:[{id:type(),label:"Retail test"}]}};
   if(name==="get_company_employee_sale_request_history_v2"){window.historyReads++;return {data:window.accepted?[{company_id:company,
     employee_id:employee,request_id:id(50),sale_date:"2026-12-13",sale_type:null,category_label:null,status:"pending"}]:[]};}
   throw Error("unexpected fixture RPC");
 },
 functions:{async invoke(name,{body,headers}){
   if(body.company_id!==company||body.application_id!==app()||headers.Authorization!=="Bearer fixture-employee")
     throw Error("wrong fixture scope");
   if(name==="company-pending-sale-terms")return {data:{company_id:company,application:{id:app(),label:company===north?"North app":"South app"},
     sale_type:body.sale_type_id?{id:type(),label:"Retail test"}:null}};
   if(name!=="company-employee-pending-sale-submit"||body.confirmed!==true)throw Error("unexpected fixture submission");
   window.calls.push(body);
   if(window.mode==="lost")return {error:{context:{status:503}}};
   if(window.mode==="hold"){window.awaited++;await new Promise(resolve=>{window.complete=resolve;});}
   window.accepted=true;
   return {data:{company_id:body.company_id,employee_id:employee,submission_id:body.submission_id,request_id:id(50),replayed:true}};
 }}
};
installEmployeeSaleRequestHistory({windowRef:window,provider,supabase});
installEmployeeSaleApplicationCatalog({windowRef:window,provider,supabase,enabled:true,termsEnabled:true,categoriesEnabled:true});
window.fixtureReady=true;
</script></body></html>`;
const browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[];page.on("pageerror",e=>errors.push(e.message));page.setDefaultTimeout(5000);
 await page.route("**/*",async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin)return route.abort();
   if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:fixture});
   if(!/^\/platform\/[a-z-]+\.mjs$/.test(url.pathname))return route.abort();
   return route.fulfill({contentType:"text/javascript",body:await readFile(new URL(".."+url.pathname,import.meta.url),"utf8")});
 });
 const catalog=page.locator("[data-employee-sale-application-catalog]"),form=catalog.locator("[data-employee-pending-sale-form]");
 const history=page.locator("[data-employee-sale-request-history]");
 async function open(name="North app"){
   const summary=catalog.locator("summary");
   if(!(await catalog.evaluate(p=>p.open)))await summary.click();
   await catalog.getByLabel("Application",{exact:true}).selectOption({label:name});
   await catalog.getByRole("button",{name:"Check application"}).click();
   await catalog.getByText(/Application is still approved/).waitFor();
 }
 async function fill(){
   await form.getByLabel("Sale date").fill("2026-12-13");await form.getByLabel("Amount").fill("120.40");
   await form.getByLabel("Phone number").fill("+15555550199");
   await form.getByLabel("Customer name (optional)").fill("private fixture");
   await form.getByLabel(/I reviewed/).check();
 }
 const submit=()=>form.getByRole("button",{name:"Send for review"}).click();
 await page.goto(origin+"/?off");await open();assert.equal(await form.count(),0);
 await page.goto(origin+"/?no-lists");await open();assert.equal(await form.count(),0);
 await page.goto(origin);await history.locator("summary").click();
 await history.getByText(/No sale requests/).waitFor();await open();
 assert.equal(await form.isVisible(),true);
 await fill();await submit();
 await form.getByText(/Receipt is unconfirmed/).waitFor();
 const first=await page.evaluate(()=>calls[0].submission_id);
 const storage=await page.evaluate(()=>Object.entries(sessionStorage));
 assert.deepEqual(storage.map(([,v])=>v),[first]);
 assert.doesNotMatch(JSON.stringify(storage),/15555550199|private fixture/);
 await page.reload();await history.locator("summary").click();await open();
 await form.getByText(/previous attempt is unconfirmed/).waitFor();
 assert.equal(await form.getByLabel("Phone number").inputValue(),"");
 await page.evaluate(()=>{window.mode="ok";});await fill();await submit();
 await form.getByText("Sale request received for review.",{exact:true}).waitFor();
 await history.getByText(/No category.*Pending/).waitFor();
 assert.equal(await page.evaluate(()=>calls[0].submission_id),first);
 assert.equal(await page.evaluate(()=>sessionStorage.length),0);
 await fill();await page.evaluate(()=>{window.mode="hold";});await submit();
 await page.waitForFunction(()=>window.awaited===1);
 await page.evaluate(()=>{toSouth();complete();});await open("South app");
 assert.equal(await form.getByLabel("Phone number").inputValue(),"");
 assert.equal(await form.getByText("Sale request received for review.",{exact:true}).count(),0);
 assert.equal(await page.evaluate(()=>calls.length),2);assert.deepEqual(errors,[]);
 console.log("Chromium: employee Today via actual modules; both flags, explicit review and send, lost reply/reload keeps ID, owned list refresh, no stale result.");
}finally{await browser.close();}
