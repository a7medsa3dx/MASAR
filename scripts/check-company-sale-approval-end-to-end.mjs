import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {apply,id,at,setupApprovalFixture} from "../tests/helpers/sale-approval-fixture.mjs";
import {buildCompanySaleRequestReview} from "../supabase/functions/company-sale-request-review/handler.mjs";
const load=p=>import(pathToFileURL(p).href);
const {chromium}=await load(process.env.TEAMHUB_PLAYWRIGHT_MODULE);
const {PGlite}=await load(process.env.TEAMHUB_PGLITE_MODULE);
const db=new PGlite();
const fixture={query:(sql,params)=>params||/^select\b/i.test(sql.trim())?db.query(sql,params):db.exec(sql)};
const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const begin=source.indexOf("function companySalesPerformanceEnabled()"),end=source.indexOf('$("manageSalesButton").addEventListener',begin);
assert.ok(begin>=0&&end>begin);
const origin="https://teamhub-stage.pages.dev", north=id(1),south=id(2), northOwner=id(4),southOwner=id(5);
let waitRelease=null,hold=null,approveRequests=0,browser;
async function queue(token,args){
 const actor=token==="north-fixture"?northOwner:token==="south-fixture"?southOwner:null;
 if(!actor)throw Error("Unrecognized test identity");
 return await db.transaction(async tx=>{
   await tx.query("select set_config('teamhub_fixture.actor',$1,true)",[actor]);
   const {rows}=await tx.query("select * from public.get_company_manager_sale_request_queue_v2($1,$2,$3,$4)",
    [args.p_company_id,args.p_month,args.p_status,args.p_page]);
   return rows.map(row=>({...row,sale_date:new Date(row.sale_date).toISOString().slice(0,10)}));
 });
}
const route=buildCompanySaleRequestReview({origin,enabled:()=>true,approvalEnabled:()=>true,
 getAuth:()=>({
  async getUser(token){const actor=token==="north-fixture"?northOwner:token==="south-fixture"?southOwner:null;
     return {data:{user:actor?{id:actor,is_anonymous:false,email_confirmed_at:at,factors:[{status:"verified"}]}:null}};},
  async getClaims(token){return {data:{claims:{sub:token==="north-fixture"?northOwner:southOwner,aal:"aal2"}}};}
 }),
 getService:()=>({async rpc(name,p){
   try{
    if(name==="read_company_sale_request_for_review")return {data:(await db.query(
       "select public.read_company_sale_request_for_review($1,$2,$3) result",[p.p_actor,p.p_company,p.p_request])).rows[0].result};
    assert.equal(name,"approve_existing_customer_sale_request_after_review");
    return {data:(await db.query("select public.approve_existing_customer_sale_request_after_review($1,$2,$3,$4) result",
       [p.p_actor,p.p_company,p.p_request,p.p_expected_updated_at])).rows[0].result};
   }catch(error){return {error};}
 }})
});
const html=`<!doctype html><html lang="en"><style>.hidden,.hide-me{display:none}</style><body>
<section id="salesManagementSection"><div id="legacySalesManagementPanel">Legacy workspace</div><div id="companySalesPerformancePanel"></div></section>
<script type="module">
const $=id=>document.getElementById(id);
const north=${JSON.stringify(north)},south=${JSON.stringify(south)},northOwner=${JSON.stringify(northOwner)},southOwner=${JSON.stringify(southOwner)};
let company=north,actor=northOwner,active={},listener;
const token=()=>actor===northOwner?"north-fixture":"south-fixture";
window.EL={A:{isOwner:true,authUser:{id:actor}}};
window.teamHubCompanyContextBootstrapEnabled=true;
window.teamHubCompanyContextProvider={enabled:true,getSnapshot:()=>({userId:actor,company:{active},gate:{allowed:true,
  decision:"open_dashboard",role:"owner",companyId:company}})};
window.teamHubCompanyDashboardEntry={getRoute:()=>({shell:"manager",companyId:company,role:"owner"})};
window.TEAMHUB_COMPANY_MANAGER_SALES_ENABLED=true;
window.TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED=true;
window.TEAMHUB_COMPANY_SALE_REQUEST_REVIEW_ENABLED=true;
window.TEAMHUB_COMPANY_EXISTING_CUSTOMER_SALE_APPROVAL_ENABLED=location.search==="?enabled";
window.moveSouth=()=>{
  company=south;actor=southOwner;active={};window.EL.A.authUser.id=actor;listener?.("SIGNED_IN",null);
  window.dispatchEvent(new CustomEvent("teamhub:company-context-change",{detail:{enabled:true}}));
};
const db={auth:{onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){if(listener===fn)listener=null;}}}};},
  async getSession(){return {data:{session:{user:{id:actor},access_token:token()}}};}},
  functions:{async invoke(name,{body,headers}){
    if(name!=="company-sale-request-review")throw Error("Unexpected fixture call");
    const r=await fetch("/review",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify(body)});
    return r.ok?{data:await r.json()}:{error:{context:{status:r.status}}};
  }},
  async rpc(name,args){
    if(name!=="get_company_manager_sale_request_queue_v2")throw Error("Unexpected fixture RPC");
    const r=await fetch("/queue",{method:"POST",headers:{Authorization:"Bearer "+token(),"Content-Type":"application/json"},body:JSON.stringify(args)});
    return r.ok?{data:await r.json()}:{error:{},status:r.status};
  },
  from(name){
    if(!["monthly_company_sales_performance","monthly_employee_sales_performance"].includes(name))throw Error("Unexpected fixture query");
    const q={select:()=>q,eq:()=>q,order:()=>q,maybeSingle:async()=>({data:null}),then:done=>done({data:[]})};return q;
  }};
${source.slice(begin,end)}
void mountCompanySalesPerformance();
</script></body></html>`;
try{
 await setupApprovalFixture(fixture);
 await db.exec(`
  alter table profiles add column full_name text;
  alter table company_memberships add column display_name text;
  update profiles set full_name='North worker' where id='${id(6)}';
  update profiles set full_name='South worker' where id='${id(7)}';
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('teamhub_fixture.actor',true),'')::uuid$$;
  create function auth.jwt() returns jsonb language sql stable as $$select '{"is_anonymous":false}'::jsonb$$;
  delete from employee_sale_requests where id in ('${id(32)}','${id(33)}');
 `);
 for(const name of ["reviewed_company_sale_request_rejection","reviewed_company_sale_request_gateway","company_sale_request_lists_v2"])await apply(fixture,name);
 await assert.rejects(queue("north-fixture",{p_company_id:south,p_month:"2026-12-01",p_status:"pending",p_page:0}),{code:"42501"});
 browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 page.setDefaultTimeout(6500);
 await page.clock.setFixedTime(new Date("2026-12-13T10:00:00Z"));
 await page.route("**/*",async r=>{
   const incoming=r.request(),u=new URL(incoming.url());
   if(u.origin!==origin)return r.abort();
   if(u.pathname==="/")return r.fulfill({contentType:"text/html",body:html});
   if(u.pathname==="/review"){
    const body=incoming.postDataJSON();
    const reply=await route(new Request(u,{method:"POST",headers:{Origin:origin,Authorization:incoming.headers().authorization,
       "Content-Type":"application/json"},body:JSON.stringify(body)}));
    const result=await reply.json();
    if(body.action==="approve"){
      approveRequests++;
      if(reply.ok)assert.deepEqual(Object.keys(result).sort(),["company_id","request_id","status","updated_at"]);
      if(hold)await hold;
    }
    return r.fulfill({status:reply.status,json:result});
   }
   if(u.pathname==="/queue"){
    try{return r.fulfill({status:200,json:await queue(incoming.headers().authorization?.replace(/^Bearer /,""),incoming.postDataJSON())});}
    catch(error){return r.fulfill({status:error.code==="42501"?403:500,json:{code:"FIXTURE_QUEUE_DENIED"}});}
   }
   if(!/^\/platform\/[a-z-]+\.mjs$/.test(u.pathname))return r.abort();
   return r.fulfill({contentType:"text/javascript",body:await readFile(new URL(".."+u.pathname,import.meta.url),"utf8")});
 });
 const queueBox=page.locator("#companySaleRequestResult"),review=page.locator("#companySaleRequestReview");
 const open=()=>queueBox.getByRole("button",{name:"Review request"}).click();
 const approve=review.getByRole("button",{name:"Approve sale",exact:true}),confirm=review.getByRole("button",{name:"Confirm sale approval"});
 const feedback=page.locator("#companySaleDecisionFeedback");
 await page.goto(origin+"/?off");
 await queueBox.getByText("North worker").waitFor();await open();
 await review.getByRole("button",{name:"Confirm rejection"}).waitFor();
 assert.equal(await approve.count(),0);
 await page.goto(origin+"/?enabled");
 await queueBox.getByText("North worker").waitFor();
 await open();await approve.click();await review.getByRole("button",{name:"Back to review"}).click();
 assert.equal(approveRequests,0);
 await approve.click();
 hold=new Promise(resolve=>{waitRelease=resolve;});
 await confirm.evaluate(b=>{b.click();b.click();});
 await page.waitForFunction(()=>document.querySelector("#companySaleRequestReview")?.textContent.includes("Recording sale"));
 for(let i=0;i<50&&approveRequests===0;i++)await new Promise(r=>setTimeout(r,30));
 assert.equal(approveRequests,1);
 assert.equal(await feedback.textContent(),"");
 await page.evaluate(()=>moveSouth());
 waitRelease();hold=null;
 await queueBox.getByText("South worker").waitFor();
 assert.equal(await queueBox.getByText("North worker").count(),0);
 assert.equal(await feedback.textContent(),"");
 await open();await approve.click();await confirm.click();
 await feedback.getByText("Sale recording confirmed.").waitFor();
 await queueBox.getByText(/No requests matching/).waitFor();
 await page.locator("#companySaleRequestStatus").selectOption("recorded");
 await queueBox.getByText("South worker").waitFor();
 assert.equal(await queueBox.getByText("North worker").count(),0);
 assert.equal(approveRequests,2);
 const saved=(await db.query(`select company_id, master_customer_id, application_type_id from public.customer_sale_executions order by company_id`)).rows;
 assert.deepEqual(saved,[{company_id:north,master_customer_id:id(20),application_type_id:id(10)},
                        {company_id:south,master_customer_id:id(21),application_type_id:id(10)}]);
 assert.equal((await db.query("select count(*)::int n from sales_transactions")).rows[0].n,2);
 assert.equal((await db.query("select rate::text r from legacy_commission_fixture")).rows[0].r,"0.005");
 assert.deepEqual(errors,[]);
 console.log("Chromium > real staged review handler > real PGlite write and scoped list passed: one confirmed sale per synthetic company, stale response discarded, no duplicate and no commission fixture change.");
}finally{waitRelease?.();await browser?.close();await db.close();}
