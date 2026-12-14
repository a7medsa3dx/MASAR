import test from "node:test";
import assert from "node:assert/strict";
import {signOutCurrentCompanyEmployee} from "../platform/company-employee-local-logout.mjs";

const create=()=>{
  const state={employee:"employee",owns:true,fail:false},calls=[];
  const auth={
    async getSession(){return {data:{session:state.employee?{user:{id:state.employee}}:null}};},
    async signOut(options){calls.push(options);if(state.fail)return {error:new Error("offline")};state.employee=null;return {error:null};}
  };
  return {state,calls,args:{auth,employeeId:"employee",ownsScreen:()=>state.owns}};
};
test("company employee sign-out affects only the current device",async()=>{
  const {args,calls}=create();
  assert.equal(await signOutCurrentCompanyEmployee(args),true);
  assert.deepEqual(calls,[{scope:"local"}]);
});
test("no logout call for a replacement session, missing view scope, or already signed-out user",async()=>{
  const {args,state,calls}=create();
  state.employee="different";
  assert.equal(await signOutCurrentCompanyEmployee(args),false);
  state.employee="employee";state.owns=false;
  assert.equal(await signOutCurrentCompanyEmployee(args),false);
  state.employee=null;state.owns=true;
  assert.equal(await signOutCurrentCompanyEmployee(args),true);
  assert.deepEqual(calls,[]);
});
test("unconfirmed or failed logout cannot clear a now-current account",async()=>{
  const {args,state}=create();
  state.fail=true;
  await assert.rejects(signOutCurrentCompanyEmployee(args),/offline/);
  args.auth.signOut=async()=>{state.employee="different";return {error:null};};
  assert.equal(await signOutCurrentCompanyEmployee(args),false);
});
test("SDK-confirmed local sign-out succeeds if only the backend revoke failed",async()=>{
  const {args,state}=create();
  args.auth.signOut=async()=>{state.employee=null;return {error:new Error("server offline")};};
  assert.equal(await signOutCurrentCompanyEmployee(args),true);
});
