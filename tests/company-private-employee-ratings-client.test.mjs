import test from "node:test";
import assert from "node:assert/strict";
import {captureReceivedRatingScope,loadReceivedCompanyRatings,updateOwnRatingBadge} from "../platform/company-private-employee-ratings-client.mjs";
const ids=Array.from({length:4},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const [companyId,employeeId,other,id]=ids;
const row={id,company_id:companyId,employee_id:employeeId,relationship:"received",score:4,
  feedback:"<b>Private</b>",created_at:"2026-12-11T10:00:00Z"};
function fixture(ratings=[row]){
  const data={success:true,company_id:companyId,page:0,has_next:false};
  const calls=[];
  let account=employeeId,active={actor:{company_id:companyId,user_id:employeeId},company:{id:companyId,name:"Fixture"}};
  const provider={enabled:true,getSnapshot:()=>({authStatus:"authenticated",userId:employeeId,company:{active},
    gate:{allowed:true,role:"member",decision:"open_dashboard",companyId}})};
  const supabase={auth:{async getSession(){return {data:{session:{user:{id:account},access_token:"fixture"}}};}},
    functions:{async invoke(name,opts){calls.push([name,opts]);return {data:{...data,ratings:await ratings}};}}};
  return {calls,provider,supabase,scope:captureReceivedRatingScope(provider,employeeId),
    switchWorkspace(){active={...active};},switchAccount(){account=other;}};
}
test("only reads ratings for the pinned account and company through a read-only action",async()=>{
  const h=fixture([{...row,reviewer_id:other,private_company_notes:"not rendered"}]);
  const data=await loadReceivedCompanyRatings(h);
  assert.deepEqual(data.items,[{id,score:4,feedback:"<b>Private</b>",created_at:row.created_at}]);
  assert.deepEqual(h.calls,[["company-employee-ratings",{
    headers:{Authorization:"Bearer fixture"},body:{action:"list",company_id:companyId,page:0},
  }]]);
});
test("mismatched company, subject and written rows fail closed",async()=>{
  for(const patch of [{company_id:other},{employee_id:other},{relationship:"written"},{score:6}]){
    await assert.rejects(loadReceivedCompanyRatings(fixture([{...row,...patch}])),/do not match/);
  }
});
test("in-flight results are dropped on a company switch and refused on an account switch",async()=>{
  for(const switcher of [h=>h.switchWorkspace(),h=>h.switchAccount()]){
    let resolve;
    const h=fixture(new Promise(done=>{resolve=done;}));
    const work=loadReceivedCompanyRatings(h);
    await new Promise(done=>setImmediate(done));
    switcher(h);resolve([row]);
    if(h.scope.isCurrent())await assert.rejects(work,/session/);
    else assert.equal(await work,null);
  }
});

test("badge sharing pins the selected rating and workspace, while withdrawal is account-wide",async()=>{
  const h=fixture();
  h.supabase.functions.invoke=async(name,opts)=>{
    h.calls.push([name,opts]);
    return {data:opts.body.action==="share_badge"?{shared:true}:{revoked:true}};
  };
  assert.equal(await updateOwnRatingBadge({...h,action:"share_badge",ratingId:id}),true);
  assert.equal(await updateOwnRatingBadge({...h,action:"revoke_badge"}),true);
  assert.deepEqual(h.calls,[
    ["company-employee-ratings",{headers:{Authorization:"Bearer fixture"},
      body:{action:"share_badge",company_id:companyId,rating_id:id}}],
    ["company-employee-ratings",{headers:{Authorization:"Bearer fixture"},body:{action:"revoke_badge"}}],
  ]);
  await assert.rejects(updateOwnRatingBadge({...h,action:"revoke_badge",ratingId:id}),/Invalid/);
});

test("a badge action never dispatches from a stale review or a changed account",async()=>{
  const h=fixture();
  assert.equal(await updateOwnRatingBadge({...h,action:"share_badge",ratingId:id,isCurrent:()=>false}),null);
  h.switchAccount();
  await assert.rejects(updateOwnRatingBadge({...h,action:"revoke_badge"}),/session/);
  assert.deepEqual(h.calls,[]);
});

test("late writes are not painted in a switched workspace and failures are not automatically retried",async()=>{
  let finish;
  const h=fixture();
  h.supabase.functions.invoke=async()=>{
    h.calls.push("called");
    return new Promise(resolve=>{finish=resolve;});
  };
  const result=updateOwnRatingBadge({...h,action:"share_badge",ratingId:id});
  await new Promise(done=>setImmediate(done));
  h.switchWorkspace();
  finish({data:{shared:true}});
  assert.equal(await result,null);
  assert.deepEqual(h.calls,["called"]);
  const failed=fixture();
  await assert.rejects(updateOwnRatingBadge({...failed,action:"share_badge",ratingId:id}),/not confirmed/);
  assert.equal(failed.calls.length,1);
});
