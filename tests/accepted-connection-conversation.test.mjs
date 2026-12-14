import test from "node:test";
import assert from "node:assert/strict";
import { mountAcceptedConnectionConversation } from "../platform/accepted-connection-conversation.mjs";

class FakeElement {
  constructor(tag) { this.tagName=tag; this.children=[]; this.listeners=new Map(); this.attributes={}; this.textContent=""; this.value=""; this.disabled=false; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children=nodes; }
  setAttribute(name,value) { this.attributes[name]=value; }
  addEventListener(name,fn) { this.listeners.set(name,fn); }
  removeEventListener(name) { this.listeners.delete(name); }
}
const documentRef={createElement:tag=>new FakeElement(tag)};
const connectionId="11111111-1111-4111-8111-111111111111";
function setup() {
  const calls=[];
  const supabase={functions:{async invoke(name,options) {
    calls.push({name,options});
    return {error:null,data:{success:true,messages:[],has_more:false,next_cursor:null}};
  }}};
  return {calls,supabase,root:new FakeElement("root")};
}

test("fails closed unless feature gate is enabled and connection is accepted", () => {
  const h=setup();
  assert.throws(()=>mountAcceptedConnectionConversation({connectionStatus:"accepted",connectionId,supabase:h.supabase,root:h.root,documentRef}),/not enabled/);
  assert.throws(()=>mountAcceptedConnectionConversation({enabled:true,connectionStatus:"pending",connectionId,supabase:h.supabase,root:h.root,documentRef}),/accepted connection/);
  assert.equal(h.calls.length,0);
  assert.equal(h.root.children.length,0);
});

test("mounts the composed view and reads only through the conversation Edge Function", async () => {
  const h=setup();
  const runtime=mountAcceptedConnectionConversation({enabled:true,connectionStatus:"accepted",connectionId,supabase:h.supabase,root:h.root,documentRef,locale:"en"});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.root.children.length,1);
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].name,"connection-conversation");
  assert.equal(h.calls[0].options.body.connection_id,connectionId);
  runtime.destroy();
  assert.equal(h.root.children.length,0);
  runtime.destroy();
  assert.equal(h.calls.length,1);
});

test("rejects invalid connection IDs before making a request", async () => {
  const h=setup();
  const runtime=mountAcceptedConnectionConversation({enabled:true,connectionStatus:"accepted",connectionId:"invalid",supabase:h.supabase,root:h.root,documentRef});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.calls.length,0);
  assert.match(h.root.children[0].children[4].textContent,/تعذر تنفيذ العملية/);
  runtime.destroy();
});
