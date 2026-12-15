import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
function between(from,to){const start=source.indexOf(from),end=source.indexOf(to,start+from.length);
  assert.ok(start>=0&&end>start,from);return source.slice(start,end);}
const actualCode=[
  between("function legacySmartMessagesAllowed() {","async function loadEmployeeList()"),
  between("function canOpenTenantManagerReportRoute()","function canOpenCompanyWorkSchedule()"),
  between("window.showSection = function (id)","// المحفظة القديمة"),
  between('async function loadManagerSmartMessageReplies(hostId','$("dayOffHistoryEmployee")'),
  between('$("openSmartMessagesButton").addEventListener','// العودة إلى لوحة المدير'),
  between('$("smartMessageEmployee").addEventListener','// تحديث المعاينة عند تعديل المحتوى'),
  between('$("saveSmartMessageButton").addEventListener','// حذف رسالة الموظف المحدد'),
  between('$("deleteSmartMessageButton").addEventListener','// إضافة موظف جديد إلى قاعدة البيانات'),
].join("\n");
const markup=between('<section id="smartMessagesSection"','</section>')+"</section>";
const fixture=`<!doctype html><html lang="en"><style>.hidden,[hidden]{display:none!important}</style><body>
<button id="openSmartMessagesButton">Smart settings</button><section id="dashboardSection">Dashboard</section><section id="salesManagementSection" class="hidden"></section>${markup}
<script type="module">
const $=id=>document.getElementById(id);
window.fixtureId=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const id=window.fixtureId,owner=id(1),north=id(10),south=id(20),stamp="2026-12-13T08:05:00.123456+00:00";
let company=north, role="owner", authListener, session=owner;
const enabled=location.search!=="?legacy";
window.TEAMHUB_COMPANY_SMART_MESSAGE_SETTINGS_ENABLED=location.search==="?on";
window.teamHubCompanyContextBootstrapEnabled=enabled;
window.teamHubCompanyContextProvider={enabled,getSnapshot:()=>({authStatus:"authenticated",userId:owner,
 gate:{allowed:true,role,decision:"open_dashboard",companyId:company}})};
window.teamHubCompanyDashboardEntry={getRoute:()=>({shell:"manager"})};
const A={isOwner:true,authUser:{id:owner}};
window.calls=[];window.legacy=[];window.holdRead=false;window.conflict=false;
window.choose=(target,nextRole="owner")=>{company=target;role=nextRole; window.dispatchEvent(new Event("teamhub:company-context-change"));};
window.signOutFixture=()=>{session=null;authListener?.("SIGNED_OUT",null);};
window.leave=()=>window.showSection("dashboardSection");
const fields={title:"Old message",body:"Text",enabled:true,visual_style:"success",animation:"fade",message_size:"large",
 accent_color:"#1c7890",sound_enabled:false,sound_type:"soft"};
const db={auth:{onAuthStateChange(fn){authListener=fn;},async getSession(){return {data:{session:session&&{user:{id:session},access_token:"fixture-token"}}};}},
 functions:{async invoke(name,{body,headers}) {
   window.calls.push({name,body});
   if(name==="company-member-admin-directory") return {data:{success:true,company_id:company,employees:[
     {id:company===north?id(11):id(21),full_name:company===north?"North employee":"South employee",active:true},
     {id:id(39),full_name:"Inactive employee",active:false}
   ]}};
   const current=body.company_id,employee=current===north?id(11):id(21);
   if(name!=="company-smart-message-settings"||current!==company||body.employee_id!==employee||headers.Authorization!=="Bearer fixture-token")throw Error("Invalid fixture scope");
   const base={company_id:current,employee_id:employee,event_key:body.event_key,id:current===north?id(12):id(22)};
   if(body.action==="read") {
     if(window.holdRead){window.holdRead=false;await new Promise(resolve=>{window.releaseRead=resolve;});}
     return {data:{...base,updated_at:stamp,settings:{...fields,title:current===north?"North message":"South message"}}};
   }
   if(window.conflict) return {error:{context:{status:409}}};
   if(body.expected_updated_at!==stamp||body.confirmed!==true||body.settings.title!=="New message")throw Error("Incorrect save");
   return {data:{...base,updated_at:"2026-12-13T08:05:00.123457+00:00",changed:true}};
 }},
 from(table){window.legacy.push(table);
   if(enabled)throw Error("Unexpected legacy table");
   const q={select:()=>q,eq:()=>q,or:()=>q,order:()=>q,limit:async()=>({data:[]}),
     then(resolve){resolve({data:[{id:id(11),employee_code:"E1",full_name:"Legacy employee",active:true}]});}};
   return q;
 }};
const MGR=["dashboardSection","smartMessagesSection"],ALL_SECTIONS=MGR,SEC2NAV={},Emp={onShow(){}};
const tenantShellEnabled=()=>enabled,getAppLocale=()=>document.documentElement.lang;
const canOpenCompanyWorkSchedule=()=>false,canOpenCompanyTeams=()=>false,canOpenCompanyDepartments=()=>false,getCompanySalesRoute=()=>null;
const activeDayOffSection=()=>false,clearCompanyWorkSchedule=()=>{},closeManagerSidebar=()=>{},paintActive=()=>{},updateSmartMessagePreview=()=>{};
const showSection=id=>window.showSection(id);
${actualCode}
window.fixtureReady=true;
</script></body></html>`;
const browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
try{
 const origin="http://smart-settings.fixture.invalid";
 const page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[];page.on("pageerror",error=>{errors.push(error.message);console.error(error.message);});page.setDefaultTimeout(5000);
 await page.route("**/*",async route=>{
   const {origin:o,pathname}=new URL(route.request().url());
   if(o!==origin)return route.abort();
   if(pathname==="/")return route.fulfill({contentType:"text/html",body:fixture});
   if(!/^\/platform\/[a-z-]+\.mjs$/.test(pathname))return route.abort();
   return route.fulfill({contentType:"text/javascript",body:await readFile(new URL(".."+pathname,import.meta.url),"utf8")});
 });
 const open=()=>page.locator("#openSmartMessagesButton").click();
 const employee=page.locator("#smartMessageEmployee"),event=page.locator("#smartMessageEvent"),title=page.locator("#smartMessageTitle");
 const save=page.locator("#saveSmartMessageButton"),reload=page.locator("#reloadCompanySmartMessageButton");
 const status=page.locator("#smartMessageStatus"),section=page.locator("#smartMessagesSection");
 const go=async query=>{await page.goto(origin+"/"+query);await page.waitForFunction(()=>window.fixtureReady);};
 await go("?off");await open();assert.equal(await section.isVisible(),false);
 assert.deepEqual(await page.evaluate(()=>[calls,legacy]),[[],[]]);
 await go("?legacy");await open(); await employee.locator("option",{hasText:"Legacy employee"}).waitFor({state:"attached"});
 assert.equal(await page.locator("#deleteSmartMessageButton").isVisible(),true);
 assert.equal(await page.locator("#smartMessageStyle option[value=executive]").evaluate(option=>option.disabled),false);
 assert.deepEqual(await page.evaluate(()=>[calls,legacy]),[[],["profiles","employee_smart_message_deliveries"]]);
 await go("?on");await open();
 await employee.locator("option",{hasText:"North employee"}).waitFor({state:"attached"});
 assert.equal(await employee.locator("option",{hasText:"Inactive employee"}).count(),0);
 assert.equal(await page.locator("#deleteSmartMessageButton").isVisible(),false);
 assert.equal(await page.locator("#smartMessageStyle option[value=executive]").evaluate(option=>option.disabled),true);
 await page.locator("#deleteSmartMessageButton").evaluate(button=>button.click());
 await page.evaluate(()=>{window.holdRead=true;});
 await employee.selectOption({label:"North employee"});await event.selectOption("check_in");
 await page.waitForFunction(()=>typeof releaseRead==="function");
 await page.evaluate(()=>{choose(fixtureId(20));releaseRead();});
 await employee.locator("option",{hasText:"South employee"}).waitFor({state:"attached"});
 assert.equal(await title.inputValue(),"");assert.equal(await save.isEnabled(),false);
 await employee.selectOption({label:"South employee"});
 await page.waitForFunction(()=>document.querySelector("#smartMessageTitle").value==="South message");
 await title.fill("New message");await page.evaluate(()=>{window.conflict=true;});
 await save.click();await status.getByText(/Save was not confirmed/).waitFor();
 assert.equal(await save.isEnabled(),false);
 await reload.click();await page.waitForFunction(()=>!document.getElementById("saveSmartMessageButton").disabled);
 await page.evaluate(()=>{window.conflict=false;document.documentElement.lang="ar";});
 await title.fill("New message");await save.click();await status.getByText(/لم تُرسل رسالة/).waitFor();
 assert.equal(await save.isEnabled(),false);
 await page.evaluate(()=>{window.releaseRead=null;window.holdRead=true;});await reload.click();
 await page.waitForFunction(()=>typeof releaseRead==="function");
 await page.evaluate(()=>{signOutFixture();releaseRead();});assert.equal(await save.isEnabled(),false);
 await page.evaluate(()=>leave());assert.equal(await section.isVisible(),false);
 assert.deepEqual(await page.evaluate(()=>legacy),[]);
 assert.deepEqual(errors,[]);
 console.log("Chromium: real index section and handlers, legacy and default-off; scoped roster, delayed company read, conflict/review, confirmed save, Auth invalidation; no send/delete/reply.");
}finally{await browser.close();}
