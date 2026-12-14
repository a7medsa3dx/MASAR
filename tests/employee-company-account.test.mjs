import test from "node:test";
import assert from "node:assert/strict";
import {updateScopedEmployeeUsername} from "../platform/employee-company-account-view.mjs";

const employeeId="00000000-0000-4000-8000-000000000001",companyId="00000000-0000-4000-8000-000000000010";
const setup=()=>{
  const options={username:"user.one"},state={active:true,token:"fixture",userId:employeeId,company:companyId};
  const calls=[];
  const supabase={
    auth:{async getSession(){return {data:{session:{user:{id:state.userId},access_token:state.token}}};}},
    functions:{async invoke(name,payload){calls.push({name,...payload});return {data:{success:true,username:options.username,company_id:state.company}};}}
  };
  Object.assign(options,{supabase,scope:{companyId,employeeId,isCurrent:()=>state.active}});
  return {state,options,calls};
};

test("username change uses the existing self-service endpoint with pinned session and selected company",async()=>{
  const {options,calls}=setup();
  assert.equal(await updateScopedEmployeeUsername(options),"user.one");
  assert.deepEqual(calls,[{name:"employee-account-update",headers:{Authorization:"Bearer fixture"},
    body:{username:"user.one",company_id:companyId}}]);
});

test("invalid usernames, missing own session, and mismatched replies fail closed",async()=>{
  const {state,options,calls}=setup();
  await assert.rejects(updateScopedEmployeeUsername({...options,username:"NOT-normalized"}),/Invalid username/);
  state.userId="another account";
  await assert.rejects(updateScopedEmployeeUsername(options),/Current employee session/);
  assert.equal(calls.length,0);
  state.userId=employeeId;state.company="another workspace";
  await assert.rejects(updateScopedEmployeeUsername(options),/Unable to confirm/);
});

test("workspace departure during a save discards the result",async()=>{
  const {state,options}=setup();
  options.supabase.functions.invoke=async()=>{
    state.active=false;
    return {data:{success:true,company_id:companyId,username:options.username}};
  };
  assert.equal(await updateScopedEmployeeUsername(options),null);
});
