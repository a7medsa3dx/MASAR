import {test} from "node:test";
import assert from "node:assert/strict";
import {loadPendingStaffInvitations} from "../platform/company-staff-pending-invitations.mjs";

const row={email:"new-staff@example.invalid",expires_at:"2099-04-01T00:00:00.000Z"};
const reply={success:true,company_id:"workspace-A",actor_user_id:"owner-A",invitations:[row],has_next:false};
function fixture(data=reply) {
  const scope={userId:"owner-A",secure:{companyId:"workspace-A"}}, calls=[];
  let active=true, session=true;
  const options={scope,page:0,
    isCurrent:()=>active,getBearer:async()=>session?"synthetic-access":null,
    supabase:{functions:{invoke:async(name,request)=>{calls.push({name,request});return {data};}}},
  };
  return {options,calls,leave:()=>{active=false;},signOut:()=>{session=false;}};
}

test("pending invitation list uses exact actor and company, no link or mutation",async()=>{
  const {options,calls}=fixture();
  assert.deepEqual(await loadPendingStaffInvitations(options),{rows:[row],hasNext:false});
  assert.deepEqual(calls,[{name:"company-invitations",request:{
    headers:{Authorization:"Bearer synthetic-access"},
    body:{action:"list_pending_staff",company_id:"workspace-A",actor_user_id:"owner-A",page:0},
  }}]);
});
test("does not read without auth and rejects wrong scope and unexpected fields",async()=>{
  const noAuth=fixture();noAuth.signOut();
  assert.equal(await loadPendingStaffInvitations(noAuth.options),null);
  assert.equal(noAuth.calls.length,0);
  for(const body of [
    {...reply,company_id:"workspace-B"},{...reply,actor_user_id:"owner-B"},
    {...reply,invitations:[{...row,token_hash:"unneeded"}]},{...reply,invitations:[row,row]},
    {...reply,invitations:[{...row,expires_at:"invalid"}]},{...reply,has_next:true},
  ]) await assert.rejects(loadPendingStaffInvitations(fixture(body).options));
});
test("clearing the view before response discards data even when the response is otherwise valid",async()=>{
  const f=fixture();
  let release,start;
  const requested=new Promise(resolve=>{start=resolve;});
  f.options.supabase.functions.invoke=()=>new Promise(resolve=>{release=resolve;start();});
  const request=loadPendingStaffInvitations(f.options);
  await requested;
  f.leave();release({data:reply});
  assert.equal(await request,null);
});
