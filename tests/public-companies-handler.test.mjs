import test from "node:test";
import assert from "node:assert/strict";
import {buildPublicCompaniesHandler} from "../supabase/functions/public-companies/handler.mjs";

const user="00000000-0000-4000-8000-000000000011";
const origin="http://127.0.0.1:19441";
function fixture(options={}){
  const calls=[];
  const handle=buildPublicCompaniesHandler({
    enabled:()=>true,origins:[origin],
    getAuth:()=>({getUser:async token=>{
      calls.push(token);
      return {data:{user:{id:user,is_anonymous:false,email_confirmed_at:"2026-12-12T00:00:00Z"}}};
    }}),
    getService:()=>({rpc:async(name,args)=>{calls.push([name,args]);return {data:[]};}}),
    normaliseLogo:async()=>{throw Error("Invalid image");},
    ...options,
  });
  const call=(body,token=null,site=origin)=>handle(new Request("http://127.0.0.1/public-companies",{
    method:"POST",headers:{Origin:site,...(token?{Authorization:"Bearer "+token}:{})},
    body:JSON.stringify(body),
  }));
  return {calls,call};
}
test("feature and local origin deny before reaching Auth or the database",async()=>{
  const disabled=fixture({enabled:undefined});
  assert.equal((await disabled.call({action:"directory"})).status,403);
  const s=fixture();
  assert.equal((await s.call({action:"directory"},null,"https://other.example")).status,403);
  assert.deepEqual([...disabled.calls,...s.calls],[]);
});
test("public lookup sends no actor and interest uses the verified identity only",async()=>{
  const s=fixture();
  assert.equal((await s.call({action:"page",slug:"north"})).status,200);
  assert.deepEqual(s.calls[0],["company_recruiting",{p_actor:null,p_action:"page",p_company:null,p_data:{slug:"north"}}]);
  const request={action:"interest",slug:"north",message:"Fixture",fields:["bio"]};
  assert.equal((await s.call({...request,applicant_id:user},"fixture")).status,400);
  assert.equal((await s.call(request)).status,401);
  assert.equal((await s.call(request,"fixture")).status,200);
  assert.deepEqual(s.calls.slice(1),["fixture",["company_recruiting",
    {p_actor:user,p_action:"interest",p_company:null,p_data:{slug:"north",message:"Fixture",fields:["bio"]}}]]);
});
