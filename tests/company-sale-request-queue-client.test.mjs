import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadCompanySaleRequestQueue} from "../platform/company-sale-request-queue-client.mjs";
const company="11111111-1111-4111-8111-111111111111",user="22222222-2222-4222-8222-222222222222";
const row={company_id:company,id:"row",sale_date:"2026-12-31",sale_type:"plus",amount:"120.40",status:"pending",employee_name:"Staff"};
function fixture(){
  const state={userId:user,company:{active:{id:company}},gate:{companyId:company,role:"admin",allowed:true,decision:"open_dashboard"}};
  const settings={data:[row]},log=[];
  const params={month:"2026-12",contextProvider:{enabled:true,getSnapshot:()=>state},supabase:{from(table){
    log.push(table);
    const q={};
    for(const f of ["select","eq","gte","lt","order"])q[f]=(...args)=>(log.push([f,...args]),q);
    q.range=async(...args)=>(log.push(["range",...args]),settings);
    return q;
  }}};
  return {state,settings,params,log};
}
test("sale request queue reads only protected company/month/status projection, in bounded deterministic pages",async()=>{
  const {params,log,settings}=fixture();
  settings.data=Array.from({length:41},(_,i)=>({...row,id:String(i)}));
  const r=await loadCompanySaleRequestQueue({...params,page:1});
  assert.deepEqual(log,["company_sale_request_queue",["select","company_id,id,sale_date,sale_type,amount,status,employee_name"],
    ["eq","company_id",company],["eq","status","pending"],["gte","sale_date","2026-12-01"],["lt","sale_date","2027-01-01"],
    ["order","sale_date",{ascending:false}],["order","id",{ascending:false}],["range",40,80]]);
  assert.equal(r.hasNext,true);assert.equal(r.rows.length,40);
});
test("sale queue rejects invalid filters and shapes, and drops late responses after company switch",async()=>{
  const {params,state,settings,log}=fixture();
  await assert.rejects(loadCompanySaleRequestQueue({...params,status:"all"}),/Invalid sale request filters/);
  state.gate.role="member";
  await assert.rejects(loadCompanySaleRequestQueue(params),/owner or admin/);
  assert.deepEqual(log,[]);
  state.gate.role="owner";
  for(const x of [{company_id:user},{status:"recorded"},{sale_date:"2027-01-01"},{amount:0},{sale_type:"other"}]){
    settings.data=[{...row,...x}];
    await assert.rejects(loadCompanySaleRequestQueue(params),/Invalid company sale request response/);
  }
  const pending=loadCompanySaleRequestQueue(params);
  state.company.active={id:"elsewhere"};
  assert.equal(await pending,null);
});
test("company sale request UI cannot fall through to the unscoped owner notebook",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const ui=html.slice(html.indexOf("const queueFilter="),html.indexOf("async function loadCompanySalesHistory")==-1?
    html.indexOf("window.addEventListener(\"teamhub:company-context-change\",event=>",html.indexOf("const queueFilter=")):
    html.indexOf("async function loadCompanySalesHistory"));
  assert.match(ui,/status===queueFilter\.value&&appliedMonth===month/);
  assert.match(ui,/loadCompanySaleRequestQueue\(/);
  assert.doesNotMatch(ui,/approve_employee_sale_request|customer_phone|db\.from/);
  assert.match(html,/async function renderManager\(\)\{\s*if\(!owner\(\)\|\|companyNotebookMode\(\)\)return;/);
  assert.match(html,/function setupRealtime\(\)\{\s*if\(companyNotebookMode\(\)\|\|!uid\(\)\|\|channel\)return;/);
  assert.match(html,/async function renderEmployee\(\)\{\s*if\(companyNotebookMode\(\)\|\|!uid\(\)\|\|owner\(\)\)return;/);
  assert.match(html,/if\(managerNotebookChannel&&channel\)\{db\.removeChannel\(channel\);channel=null;/);
});
test("sale queue draft is read-only over exact company roster and avoids customer/private request details",()=>{
  const sql=readFileSync(new URL("../supabase/drafts/20261211_company_sale_request_queue.sql.draft",import.meta.url),"utf8");
  assert.match(sql,/with \(security_invoker = true\)/);
  assert.match(sql,/m\.company_id = r\.company_id and m\.user_id = r\.employee_id/);
  assert.match(sql,/private\.has_company_role\(r\.company_id,array\['owner','admin'\]::text\[\]\)/);
  assert.doesNotMatch(sql,/customer_phone|customer_name|manager_comment|whatsapp/);
  assert.match(sql,/revoke all on public\.company_sale_request_queue from public, anon, authenticated;/);
});

test("only a transient backend failure qualifies for keeping the last authorized queue",async()=>{
  const {params,settings}=fixture();
  for(const [status,retryable] of [[503,true],[0,true],[429,true],[401,false],[403,false],[404,false],[undefined,false]]){
    settings.status=status;
    settings.error={message:"synthetic"};
    await assert.rejects(loadCompanySaleRequestQueue(params),error=>error.retryable===retryable);
  }
});
