import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const begin=source.indexOf("function companySalesPerformanceEnabled()"),end=source.indexOf('$("manageSalesButton").addEventListener',begin);
assert.ok(begin>=0&&end>begin);
const html=`<!doctype html><html lang="en"><style>.hidden,.hide-me{display:none}</style><body>
<section id="salesManagementSection"><div id="legacySalesManagementPanel">Legacy workspace</div><div id="companySalesPerformancePanel"></div></section>
<script type="module">
const $=id=>document.getElementById(id);
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const owner=id(1),north=id(10),south=id(20),requestId=c=>c===north?id(11):id(21);
const version="2026-12-13T08:05:00.123456+00:00",next="2026-12-13T08:05:00.123457+00:00";
let company=north,active={},role="owner",listener,auth=owner;
const records=new Map([[north,"pending"],[south,"pending"]]);
const rowDate="2026-12-13";
window.EL={A:{isOwner:true,authUser:{id:owner}}};
window.teamHubCompanyContextBootstrapEnabled=true;
window.teamHubCompanyContextProvider={enabled:true,getSnapshot:()=>({userId:owner,company:{active},gate:{allowed:true,
  decision:"open_dashboard",role,companyId:company}})};
window.teamHubCompanyDashboardEntry={getRoute:()=>({shell:"manager",companyId:company,role})};
window.TEAMHUB_COMPANY_MANAGER_SALES_ENABLED=true;
window.TEAMHUB_COMPANY_SALE_REQUEST_REVIEW_ENABLED=["?on","?approve"].includes(location.search);
window.TEAMHUB_COMPANY_EXISTING_CUSTOMER_SALE_APPROVAL_ENABLED=location.search==="?approve";
window.TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED=location.search==="?lists-v2";
window.calls=[];window.queueCalls=[];window.conflict=false;window.changed=false;
window.choose=(c)=>{company=c==="south"?south:north;active={};window.dispatchEvent(new CustomEvent("teamhub:company-context-change",{detail:{enabled:true}}));};
window.pauseRead=false;
window.signOut=()=>{auth=null;listener?.("SIGNED_OUT",null);};
window.leave=()=>{document.querySelector("#salesManagementSection").classList.add("hidden");resetCompanySalesView(true);};
const db={auth:{onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){if(listener===fn)listener=null;}}}};},
  async getSession(){return {data:{session:auth&&{user:{id:auth},access_token:"fixture-only-token"}}};}},
  functions:{async invoke(name,{body,headers}){
    const {company_id:c,request_id:r,action}=body;
    assertScope(name==="company-sale-request-review"&&c===company&&r===requestId(c)&&headers.Authorization==="Bearer fixture-only-token");
    window.calls.push(body);
    if(action==="read"){
      if(window.pauseRead){window.pauseRead=false;await new Promise(resolve=>{window.releaseRead=resolve;});}
      return {data:{company_id:c,request_id:r,updated_at:version,status:records.get(c),sale_date:rowDate,amount:window.changed?"150.25":"120.40"}};
    }
    assertScope(["approve","reject"].includes(action)&&body.expected_updated_at===version&&body.confirmed===true);
    if(window.conflict)return {error:{context:{status:409}}};
    if(action==="approve"&&window.pauseApproval){await new Promise(resolve=>{window.releaseApproval=resolve;});}
    const status=action==="approve"?"recorded":"rejected";
    records.set(c,status);
    return {data:{company_id:c,request_id:r,updated_at:next,status}};
  }},
  async rpc(name,args){
    assertScope(window.TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED&&name==="get_company_manager_sale_request_queue_v2"&&
      args.p_company_id===company&&args.p_month==="2026-12-01"&&args.p_status==="pending"&&args.p_page===0);
    return {data:[{company_id:company,id:requestId(company),sale_date:rowDate,sale_type:null,
      category_label:company===north?"North wholesale":null,amount:"120.40",status:"pending",employee_name:"Fixture for new lists"}]};
  },
  from(name){
    assertScope(["company_sale_request_queue","monthly_company_sales_performance","monthly_employee_sales_performance"].includes(name));
    const where={};
    const query={select:()=>query,eq:(k,v)=>(where[k]=v,query),gte:()=>query,lt:()=>query,order:()=>query,
      maybeSingle:async()=>({data:null}),async range(){
        assertScope(where.company_id===company);
        if(name!=="company_sale_request_queue")return {data:[]};
        window.queueCalls.push([company,where.status]);
        return {data:where.status===records.get(company)?[{company_id:company,id:requestId(company),sale_date:rowDate,
          sale_type:"plus",amount:120.4,status:where.status,employee_name:company===north?"North worker":"South worker"}]:[]};
      }};
    return query;
  }};
function assertScope(ok){if(!ok)throw Error("unexpected synthetic request scope");}
${source.slice(begin,end)}
void mountCompanySalesPerformance();
</script></body></html>`;
const browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}}),origin="http://sale-review.fixture.invalid";
 const errors=[];page.on("pageerror",err=>errors.push(err.message));page.setDefaultTimeout(6000);
 await page.clock.setFixedTime(new Date("2026-12-13T10:00:00Z"));
 await page.route("**/*",async route=>{
   const u=new URL(route.request().url());
   if(u.origin!==origin)return route.abort();
   if(u.pathname==="/")return route.fulfill({contentType:"text/html",body:html});
   if(!/^\/platform\/[a-z-]+\.mjs$/.test(u.pathname))return route.abort();
   return route.fulfill({contentType:"text/javascript",body:await readFile(new URL(".."+u.pathname,import.meta.url),"utf8")});
 });
 const queue=page.locator("#companySaleRequestResult"),review=page.locator("#companySaleRequestReview");
 const open=()=>queue.getByRole("button",{name:"Review request"}).click();
 const confirm=review.getByRole("button",{name:"Confirm rejection"});
 const feedback=page.locator("#companySaleDecisionFeedback");
 await page.goto(origin+"/?off");
 await queue.getByText("North worker").waitFor();assert.equal(await queue.getByRole("button",{name:"Review request"}).count(),0);
 assert.equal(await page.evaluate(()=>calls.length),0);
 await page.goto(origin+"/?lists-v2");
 await queue.getByText("North wholesale").waitFor();assert.equal(await queue.getByText("Triple Zero").count(),0);
 await page.evaluate(()=>choose("south"));await queue.getByText("No category").waitFor();
 assert.equal(await queue.getByText("North wholesale").count(),0);
 assert.equal(await queue.getByRole("button",{name:"Review request"}).count(),0);
 await page.goto(origin+"/?on");await queue.getByText("North worker").waitFor();
 await page.evaluate(()=>{window.pauseRead=true;});
 await open();await page.waitForFunction(()=>typeof window.releaseRead==="function");
 await page.evaluate(()=>{choose("south");releaseRead();window.releaseRead=null;});
 await queue.getByText("South worker").waitFor();assert.equal(await confirm.count(),0);
 await page.evaluate(()=>{window.changed=true;});await open();
 await review.getByText(/could not be confirmed/).waitFor();assert.equal(await confirm.count(),0);
 await page.evaluate(()=>{window.changed=false;window.conflict=true;});await open();await confirm.waitFor();
 await review.getByLabel("Reason for rejection (optional)").fill("Fixture reason");
 await confirm.click();await review.getByText(/Rejection was not confirmed/).waitFor();assert.equal(await confirm.isEnabled(),false);
 await page.evaluate(()=>{window.conflict=false;});await open();await confirm.click();
 await feedback.getByText("Request rejection confirmed.").waitFor();
 await queue.getByText(/No requests matching/).waitFor();
 await page.locator("#companySaleRequestStatus").selectOption("rejected");
 await queue.getByText("South worker").waitFor();
 assert.equal(await queue.getByRole("button",{name:"Review request"}).count(),0);
 await page.evaluate(()=>choose("north"));await queue.getByText("North worker").waitFor();
 await open();await confirm.waitFor();
 assert.equal(await review.getByRole("button",{name:"Approve sale",exact:true}).count(),0);
 await page.evaluate(()=>signOut());assert.equal(await confirm.count(),0);
 await page.evaluate(()=>leave());assert.equal(await review.count(),0);
 const writes=await page.evaluate(()=>calls.filter(x=>x.action==="reject"));
 assert.equal(writes.length,2);assert.equal(writes[0].comment,"Fixture reason");
 assert.equal(writes[0].request_id,writes[1].request_id);assert.deepEqual(errors,[]);
 await page.goto(origin+"/?approve");await queue.getByText("North worker").waitFor();
 const approve=review.getByRole("button",{name:"Approve sale",exact:true});
 const submit=review.getByRole("button",{name:"Confirm sale approval"});
 await open();await approve.click();
 assert.equal(await page.evaluate(()=>calls.filter(x=>x.action==="approve").length),0);
 await review.getByRole("button",{name:"Back to review"}).click();assert.equal(await submit.count(),0);
 await approve.click();await page.evaluate(()=>{window.conflict=true;});await submit.click();
 await review.getByText(/sale was not confirmed/).waitFor();assert.equal(await submit.isEnabled(),false);
 assert.equal(await feedback.textContent(),"");
 await review.getByRole("button",{name:"Close",exact:true}).click();
 await page.evaluate(()=>{window.conflict=false;window.pauseApproval=true;});
 await open();await approve.click();await submit.click();
 await page.waitForFunction(()=>typeof window.releaseApproval==="function");
 assert.equal(await submit.isEnabled(),false);
 assert.equal(await feedback.textContent(),"");
 await page.evaluate(()=>{choose("south");releaseApproval();window.pauseApproval=false;});
 await queue.getByText("South worker").waitFor();
 assert.equal(await feedback.textContent(),"");
 await open();await approve.click();await submit.click();
 await feedback.getByText("Sale recording confirmed.").waitFor();
 await queue.getByText(/No requests matching/).waitFor();
 await page.locator("#companySaleRequestStatus").selectOption("recorded");
 await queue.getByText("South worker").waitFor();
 const approvals=await page.evaluate(()=>calls.filter(x=>x.action==="approve"));
 assert.equal(approvals.length,3);
 assert.equal(approvals[0].request_id,approvals[1].request_id);
 assert.notEqual(approvals[1].request_id,approvals[2].request_id);
 assert.deepEqual(errors,[]);
 console.log("Chromium: manager queue, default-off, explicit cancel/approval and rejection, uncertain writes, stale company/session, and confirmed refresh.");
}finally{await browser.close();}
