import test from "node:test";
import assert from "node:assert/strict";
import { createGlobalUserDiscoveryClient } from "../platform/global-user-discovery-client.mjs";

function setup(response = { success:true, users:[] }) {
  const calls=[];
  const supabase={functions:{async invoke(name,options){calls.push({name,options});return {data:response,error:null};}}};
  return {client:createGlobalUserDiscoveryClient({supabase}),calls};
}

test("sends normalized search text to the authenticated discovery function", async()=>{
  const h=setup({success:true,users:[{userId:"u1",username:"ahmed",displayName:"Ahmed",avatarUrl:null,headline:"Sales"}]});
  const users=await h.client.search("  ahmed   saad ");
  assert.equal(h.calls[0].name,"global-user-discovery");
  assert.deepEqual(h.calls[0].options.body,{query:"ahmed saad"});
  assert.deepEqual(users,[{userId:"u1",username:"ahmed",displayName:"Ahmed",avatarUrl:null,headline:"Sales"}]);
});

test("rejects queries shorter than three characters or longer than eighty",async()=>{
  const h=setup();
  await assert.rejects(h.client.search("ab"),/3-80/);
  await assert.rejects(h.client.search("x".repeat(81)),/3-80/);
  assert.equal(h.calls.length,0);
});

test("does not expose unexpected profile fields and caps result count",async()=>{
  const users=Array.from({length:30},(_,i)=>({userId:String(i),username:"user"+i,displayName:"User "+i,role:"owner",companyId:"secret"}));
  const h=setup({success:true,users});
  const result=await h.client.search("user");
  assert.equal(result.length,25);
  assert.equal("role" in result[0],false);
  assert.equal("companyId" in result[0],false);
});

test("rejects malformed server profiles and propagates function errors",async()=>{
  const malformed=setup({success:true,users:[{userId:"u1"}]});
  await assert.rejects(malformed.client.search("ahmed"),/invalid profile/);
  const supabase={functions:{async invoke(){return {data:null,error:new Error("offline")};}}};
  await assert.rejects(createGlobalUserDiscoveryClient({supabase}).search("ahmed"),/offline/);
});

test("requires an authenticated Supabase functions client",()=>{
  assert.throws(()=>createGlobalUserDiscoveryClient({supabase:{}}),/authenticated Supabase/);
});
