import test from "node:test";
import assert from "node:assert/strict";
import {buildCompanyEmployeeRatingsHandler} from "../supabase/functions/company-employee-ratings/handler.mjs";
const ids=Array.from({length:5},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const [actor,company_id,employee_id,request_id,id]=ids;
const rating={id,company_id,employee_id,score:4,feedback:"خاص",created_at:"2026-12-11T10:00:00Z"};
const input={action:"create",company_id,employee_id,request_id,score:4,feedback:"  خاص  "};
function fixture({enabled=true,publication,read,signed=actor,anonymous=false,data=rating,error}={}){
  const calls=[];
  const handle=buildCompanyEmployeeRatingsHandler({enabled:()=>enabled,badgePublicationEnabled:publication,badgeReadEnabled:read,allowedOrigins:["https://fixture.invalid"],
    getUserClient:auth=>({auth:{async getUser(token){calls.push(["auth",auth,token]);return {data:{user:signed?{id:signed,is_anonymous:anonymous}:null}};}}}),
    getServiceClient:()=>({rpc(name,args){
      calls.push([name,args]);
      return name.startsWith("create")?{async single(){return {data,error};}}:Promise.resolve({data,error});
    }}),
  });
  const request=body=>handle(new Request("https://fixture.invalid",{
    method:"POST",headers:{authorization:"Bearer fixture-token",origin:"https://fixture.invalid"},body:JSON.stringify(body),
  }));
  return {calls,request};
}
test("private ratings gate, verified actor, exact company and minimal create response",async()=>{
  const disabled=fixture({enabled:false});
  assert.equal((await disabled.request(input)).status,403);
  assert.deepEqual(disabled.calls,[]);
  assert.equal((await fixture({signed:null}).request(input)).status,401);
  const h=fixture({data:{...rating,reviewer_id:actor,request_id}});
  const response=await h.request(input);
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  assert.deepEqual((await response.json()).rating,rating);
  assert.deepEqual(h.calls,[["auth","Bearer fixture-token","fixture-token"],["create_company_private_employee_rating",{
    p_actor_id:actor,p_company_id:company_id,p_employee_id:employee_id,p_request_id:request_id,p_score:4,p_feedback:"خاص",
  }]]);
  assert.equal((await h.request({...input,actor_id:employee_id})).status,400);
  assert.equal((await fixture({error:{code:"PT409"}}).request(input)).status,409);
});
test("read requests cannot select another employee or return a mismatched company",async()=>{
  const payload={action:"list",company_id,page:0};
  const written={...rating,relationship:"written"};
  const h=fixture({data:[written]});
  assert.deepEqual((await (await h.request(payload)).json()).ratings,[written]);
  assert.deepEqual(h.calls.at(-1),["list_company_private_employee_ratings",{p_actor_id:actor,p_company_id:company_id,p_page:0}]);
  assert.equal((await h.request({...payload,employee_id})).status,400);
  assert.equal((await fixture({data:[{...written,company_id:request_id}]}).request(payload)).status,500);
  assert.equal((await fixture({data:[{...written,relationship:"received"}]}).request(payload)).status,500);
  assert.equal((await fixture({error:{code:"42501"}}).request(payload)).status,403);
});

const readBadge={action:"get_public_badge",profile_id:employee_id};
const shareBadge={action:"share_badge",company_id,rating_id:id};
const revokeBadge={action:"revoke_badge"};
const companyPermission={action:"set_badge_permission",company_id,allowed:true};
const on=()=>true;

test("public badge reading and publication are off by default and separately controlled",async()=>{
  const normal=fixture();
  for(const body of [readBadge,shareBadge,companyPermission])assert.equal((await normal.request(body)).status,403);
  assert.deepEqual(normal.calls,[]);
  assert.equal((await fixture({read:on}).request(shareBadge)).status,403);
  assert.equal((await fixture({publication:on}).request(readBadge)).status,403);
  assert.equal((await fixture({enabled:false,read:on,publication:on}).request(revokeBadge)).status,403);
});

test("public badge response is a no-store score only; absent and inaccessible profiles are indistinguishable",async()=>{
  const visible=fixture({read:on,data:5});
  const response=await visible.request(readBadge);
  assert.equal(response.status,200);
  assert.equal(response.headers.get("Cache-Control"),"no-store");
  assert.deepEqual(await response.json(),{score:5});
  assert.deepEqual(visible.calls.at(-1),["get_shared_employee_rating_score",{p_viewer_id:actor,p_profile_id:employee_id}]);
  for(const setup of [{data:null},{error:{code:"42501",message:"private details"}}]){
    const hidden=await fixture({read:on,...setup}).request(readBadge);
    assert.equal(hidden.status,200);
    assert.deepEqual(await hidden.json(),{score:null});
  }
  for(const data of [{score:4,feedback:"private"},[4],"5",6]){
    const bad=await fixture({read:on,data}).request(readBadge);
    assert.equal(bad.status,500);
    assert.deepEqual(await bad.json(),{error:"Rating badge unavailable."});
  }
});

test("badge writes map to narrow service RPCs and preserve withdrawal during a pause",async()=>{
  const cases=[
    [companyPermission,true,{allowed:true},"set_company_rating_badge_permission",{p_actor_id:actor,p_company_id:company_id,p_allowed:true},on],
    [{...companyPermission,allowed:false},false,{allowed:false},"set_company_rating_badge_permission",{p_actor_id:actor,p_company_id:company_id,p_allowed:false},undefined],
    [shareBadge,true,{shared:true},"share_own_rating_badge",{p_actor_id:actor,p_company_id:company_id,p_rating_id:id},on],
    [revokeBadge,false,{revoked:true},"revoke_own_rating_badge",{p_actor_id:actor},undefined],
  ];
  for(const [body,data,expected,name,args,publication] of cases){
    const f=fixture({publication,data});
    assert.deepEqual(await (await f.request(body)).json(),expected);
    assert.deepEqual(f.calls.at(-1),[name,args]);
  }
  for(const body of [companyPermission,shareBadge,revokeBadge]){
    const response=await fixture({publication:on,error:{code:"42501",message:"private details"}}).request(body);
    assert.equal(response.status,403);
    assert.deepEqual(await response.json(),{error:"Rating badge unavailable."});
  }
});

test("badge requests accept only exact expected fields and reject unverified or anonymous callers",async()=>{
  const f=fixture({publication:on,read:on});
  for(const body of [{...readBadge,actor_id:actor},{...shareBadge,employee_id},{...companyPermission,allowed:"true"},
    {...revokeBadge,profile_id:employee_id},{...shareBadge,rating_id:"invalid"},{action:"get_public_badge"}]){
    assert.equal((await f.request(body)).status,400);
  }
  assert.deepEqual(f.calls,[]);
  for(const setup of [{signed:null},{anonymous:true}]){
    const denied=fixture({read:on,...setup});
    assert.equal((await denied.request(readBadge)).status,401);
    assert.deepEqual(denied.calls,[["auth","Bearer fixture-token","fixture-token"]]);
  }
});

test("company badge permission exposes only the authorized boolean, even when publication is paused",async()=>{
  const request={action:"get_badge_permission",company_id};
  const f=fixture({data:false});
  const response=await f.request(request);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{allowed:false});
  assert.deepEqual(f.calls.at(-1),["get_company_rating_badge_permission",{p_actor_id:actor,p_company_id:company_id}]);
  assert.equal((await f.request({...request,allowed:true})).status,400);
  assert.equal((await fixture({data:{allowed:true,feedback:"private"}}).request(request)).status,500);
  assert.equal((await fixture({error:{code:"42501"}}).request(request)).status,403);
});
