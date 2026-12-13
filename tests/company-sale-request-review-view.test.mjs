import test from "node:test";
import assert from "node:assert/strict";
import {createCompanySaleRequestReview} from "../platform/company-sale-request-review-view.mjs";
const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const rev="2026-12-13T08:05:00.123456+00:00";
const row={company_id:id(2),id:id(3),amount:120.40,sale_date:"2026-12-13",status:"pending"};
const response={company_id:row.company_id,request_id:row.id,amount:"120.4000",sale_date:row.sale_date,status:"pending",updated_at:rev};
function fixture(){
 let enabled=true,approveEnabled=false,link=true,actor=id(1), reply=async()=>({data:response}),sessionUser=id(1);
 const calls=[],gate={allowed:true,decision:"open_dashboard",role:"admin",companyId:id(2)};
 const api=createCompanySaleRequestReview({contextProvider:{enabled:true,getSnapshot:()=>({userId:actor,gate})},
  supabase:{auth:{getSession:async()=>({data:{session:{user:{id:sessionUser},access_token:"fixture"}}})},
    functions:{async invoke(name,input){calls.push([name,input]);return reply();}}},
  viewCurrent:()=>link,enabled:()=>enabled,approvalEnabled:()=>approveEnabled});
 return {api,calls,gate,approveEnable:x=>{approveEnabled=x;},enable:x=>{enabled=x;},link:x=>{link=x;},actor:x=>{actor=x;},
  session:x=>{sessionUser=x;},respond:x=>{reply=x;}};
}
test("read and write require the exact queue company, admin route and matching session",async()=>{
 const x=fixture(),a=x.api;
 x.enable(false);
 assert.equal((await a.review(row)).state,"unavailable");
 x.enable(true);x.gate.role="member";
 assert.equal((await a.review(row)).state,"unavailable");
 x.gate.role="admin";
 assert.equal((await a.review({...row,company_id:id(5)})).state,"unavailable");
 x.session(id(5));assert.equal((await a.review(row)).state,"unavailable");
 assert.deepEqual(x.calls,[]);
});
test("only a confirmed reviewed version can reject; preserve micros and reject stale receipts",async()=>{
 const x=fixture(),a=x.api;
 assert.equal((await a.reject("reason",true)).state,"refresh");
 assert.equal((await a.review(row)).state,"reviewed");
 assert.equal((await a.reject("reason",false)).state,"invalid");
 x.respond(async()=>({data:{...response,status:"rejected",updated_at:rev.replace("+00:00","Z")}}));
 assert.equal((await a.reject("reason",true)).state,"unconfirmed");
 assert.equal((await a.reject("reason",true)).state,"refresh");
 assert.equal(x.calls[1][1].body.expected_updated_at,rev);
 assert.equal(x.calls.length,2);
});
test("late selection and session replies do not perform a rejection",async()=>{
 const x=fixture(),a=x.api,pending=Promise.withResolvers(),sent=Promise.withResolvers();
 x.respond(()=>{sent.resolve();return pending.promise;});
 const read=a.review(row);await sent.promise;
 x.gate.companyId=id(8);a.clear();x.gate.companyId=id(2);
 pending.resolve({data:response});
 assert.equal((await read).state,"stale");
 assert.equal((await a.reject("reason",true)).state,"refresh");
 x.respond(async()=>({data:{...response,amount:"121.40"}}));
 assert.equal((await a.review(row)).state,"refresh");
 assert.equal((await a.reject("reason",true)).state,"refresh");
 assert.equal(x.calls.length,2);
});

test("approval uses a distinct off-by-default decision and only trusts a recorded receipt for the exact reviewed request",async()=>{
 const x=fixture(),a=x.api;
 assert.equal((await a.review(row)).state,"reviewed");
 assert.equal((await a.approve(true)).state,"unavailable");
 x.approveEnable(true);
 assert.equal((await a.approve(false)).state,"invalid");
 x.respond(async()=>({data:{...response,status:"recorded",updated_at:rev.replace("123456","123457"),company_id:id(5)}}));
 assert.equal((await a.approve(true)).state,"unconfirmed");
 assert.equal((await a.approve(true)).state,"refresh");
 x.respond(async()=>({data:response}));await a.review(row);
 x.respond(async()=>({data:{...response,status:"recorded",updated_at:rev.replace("123456","123457")}}));
 assert.equal((await a.approve(true)).state,"recorded");
 assert.deepEqual(x.calls.filter(x=>x[1].body.action==="approve").map(x=>x[1].body),
  Array.from({length:2},()=>({action:"approve",company_id:row.company_id,request_id:row.id,confirmed:true,expected_updated_at:rev})));
});
