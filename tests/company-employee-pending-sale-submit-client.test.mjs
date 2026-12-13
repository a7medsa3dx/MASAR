import test from "node:test";
import assert from "node:assert/strict";
import {createEmployeePendingSaleSubmit} from "../platform/company-employee-pending-sale-submit-client.mjs";
const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const fields={saleDate:"2026-12-13",amount:"120.40",phone:"+15555550199",whatsapp:"",customerName:"fixture private name",note:"fixture note"};
function setup(){
 const memory=new Map(),option={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
 let actor=id(1),token="fixture-token",active=true,enabled=true,randomCount=0,reply=async()=>({error:{context:{status:503}}});
 const scope={employeeId:id(1),companyId:id(10),isCurrent:()=>active},review={scope,applicationId:id(80),categoryId:null};
 const calls=[];
 const config={supabase:{auth:{getSession:async()=>({data:{session:{user:{id:actor},access_token:token}}})},
   functions:{async invoke(name,args){calls.push({name,...args});return reply(args.body);}}},getStorage:()=>option,
   newId:()=>id(20+(++randomCount)),enabled:()=>enabled};
 let client=createEmployeePendingSaleSubmit(config);
 return {scope,review,calls,memory,api:()=>client,refresh:()=>{client=createEmployeePendingSaleSubmit(config);},
   count:()=>randomCount,enable:x=>{enabled=x;},select:x=>{active=x;},actor:x=>{actor=x;},token:x=>{token=x;},
   respond:x=>{reply=x;},run:(opts={})=>client.submit({scope,review,fields,confirmed:true,current:()=>true,...opts})};
}
test("pending submit is off by default in the context and refuses unconfirmed, wrong or unavailable selection",async()=>{
 const x=setup();
 x.enable(false);assert.equal((await x.run()).state,"unavailable");
 x.enable(true);assert.equal((await x.run({confirmed:false})).state,"invalid");
 assert.equal((await x.run({review:{...x.review,scope:{}}})).state,"unavailable");
 x.actor(id(2));assert.equal((await x.run()).state,"unavailable");
 assert.deepEqual(x.calls,[]);assert.equal(x.count(),0);assert.equal(x.memory.size,0);
});
test("uncertainty persists only the attempt ID; an identical explicit retry after reload uses the same ID",async()=>{
 const x=setup();assert.equal((await x.run()).state,"unconfirmed");
 const submit=x.calls[0].body.submission_id;
 assert.deepEqual([...x.memory.values()],[submit]);
 assert.doesNotMatch(JSON.stringify([...x.memory.entries()]),/fixture note|15555550199|private name/);
 assert.equal((await x.run({fields:{...fields,amount:"121.01"}})).state,"retry-original");
 assert.equal(x.calls.length,1);
 x.refresh();assert.equal(x.api().hasPending(x.scope),true);
 x.respond(async body=>({data:{company_id:body.company_id,employee_id:id(1),submission_id:body.submission_id,request_id:id(35),replayed:true}}));
 assert.deepEqual(await x.run(),{state:"submitted",requestId:id(35),replayed:true});
 assert.equal(x.calls[1].body.submission_id,submit);assert.equal(x.count(),1);assert.equal(x.memory.size,0);
 assert.equal(x.calls[1].headers.Authorization,"Bearer fixture-token");
});
test("mismatched or late receipts never clear original attempt and session changes suppress confirmation",async()=>{
 const x=setup();
 x.respond(async body=>({data:{company_id:body.company_id,employee_id:id(1),submission_id:id(44),request_id:id(35),replayed:false}}));
 assert.equal((await x.run()).state,"unconfirmed");
 const waiting=Promise.withResolvers(),sent=Promise.withResolvers();
 x.respond(body=>{sent.resolve(body);return waiting.promise;});
 const pending=x.run(),body=await sent.promise;
 assert.equal((await x.run()).state,"busy");
 x.select(false);x.api().clear();x.select(true);
 waiting.resolve({data:{company_id:body.company_id,employee_id:id(1),submission_id:body.submission_id,request_id:id(35),replayed:true}});
 assert.equal((await pending).state,"stale");assert.equal(x.count(),1);
 assert.equal(x.api().hasPending(x.scope),true);
 x.respond(async payload=>{
   x.token("fixture-replacement");
   return {data:{company_id:payload.company_id,employee_id:id(1),submission_id:payload.submission_id,request_id:id(35),replayed:true}};
 });
 assert.equal((await x.run()).state,"stale");assert.equal(x.count(),1);assert.equal(x.api().hasPending(x.scope),true);
});
