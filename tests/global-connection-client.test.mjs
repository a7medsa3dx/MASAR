import test from "node:test";
import assert from "node:assert/strict";
import { createGlobalConnectionClient } from "../platform/global-connection-client.mjs";

const recipient="123e4567-e89b-12d3-a456-426614174000";
const connection="123e4567-e89b-12d3-a456-426614174001";
function setup(response={success:true,connection:{id:connection,requester_id:"actor",recipient_id:recipient,status:"pending"}}) {
  const calls=[];
  const supabase={functions:{async invoke(name,options){calls.push({name,options});return {data:response,error:null};}}};
  return {client:createGlobalConnectionClient({supabase}),calls};
}

test("sends a request without accepting a caller-supplied actor ID",async()=>{
  const h=setup();
  const result=await h.client.request(recipient);
  assert.equal(h.calls[0].name,"connection-request");
  assert.deepEqual(h.calls[0].options.body,{action:"request",recipient_id:recipient});
  assert.equal("actor_id" in h.calls[0].options.body,false);
  assert.equal(result.status,"pending");
});

test("supports accept, decline and cancel transitions",async()=>{
  const h=setup();
  await h.client.accept(connection);
  await h.client.decline(connection);
  await h.client.cancel(connection);
  assert.deepEqual(h.calls.map(c=>c.options.body.action),["accept","decline","cancel"]);
  assert.ok(h.calls.every(c=>c.options.body.connection_id===connection));
});

test("rejects invalid identifiers before making requests",async()=>{
  const h=setup();
  await assert.rejects(h.client.request("bad"),/recipient ID/);
  await assert.rejects(h.client.accept("bad"),/connection ID/);
  assert.equal(h.calls.length,0);
});

test("rejects malformed responses and propagates function errors",async()=>{
  const malformed=setup({success:true,connection:{id:"bad",status:"pending"}});
  await assert.rejects(malformed.client.request(recipient),/invalid response/);
  const supabase={functions:{async invoke(){return {data:null,error:new Error("offline")};}}};
  await assert.rejects(createGlobalConnectionClient({supabase}).request(recipient),/offline/);
});

test("requires an authenticated Supabase functions client",()=>{
  assert.throws(()=>createGlobalConnectionClient({supabase:{}}),/authenticated Supabase/);
});

test("lists incoming and accepted connections through the authenticated inbox endpoint",async()=>{
  const calls=[];
  const person={id:recipient,username:"member01",full_name:"Team Member",headline:"Sales"};
  const supabase={functions:{async invoke(name,options){calls.push({name,options});return {data:{success:true,view:options.body.view,items:[{id:connection,status:options.body.view==="incoming"?"pending":"accepted",person}]},error:null};}}};
  const client=createGlobalConnectionClient({supabase});
  const incoming=await client.listIncoming();
  const accepted=await client.listAccepted(10);
  assert.deepEqual(calls.map(c=>c.name),["connection-inbox","connection-inbox"]);
  assert.deepEqual(calls.map(c=>c.options.body),[{view:"incoming",limit:30},{view:"accepted",limit:10}]);
  assert.equal(incoming[0].person.fullName,"Team Member");
  assert.equal(accepted[0].status,"accepted");
});

test("rejects invalid inbox filters, limits and malformed items",async()=>{
  const h=setup();
  await assert.rejects(h.client.listIncoming(0),/limit/);
  await assert.rejects(h.client.listAccepted(51),/limit/);
  const supabase={functions:{async invoke(_name,options){return {data:{success:true,view:options.body.view,items:[{id:"bad",status:"pending",person:{}}]},error:null};}}};
  const client=createGlobalConnectionClient({supabase});
  await assert.rejects(client.listIncoming(),/invalid item/);
});
