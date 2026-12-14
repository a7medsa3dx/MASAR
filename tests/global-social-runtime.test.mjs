import test from "node:test";
import assert from "node:assert/strict";
import { mountGlobalSocialRuntime } from "../platform/global-social-runtime.mjs";

class FakeElement {
  constructor(tag) {
    this.tagName=tag; this.children=[]; this.listeners=new Map();
    this.attributes={}; this.textContent=""; this.disabled=false; this.value="";
  }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children=[...items]; }
  setAttribute(name,value) { this.attributes[name]=value; }
  addEventListener(name,fn) { this.listeners.set(name,fn); }
  removeEventListener(name) { this.listeners.delete(name); }
  async fire(name) { return this.listeners.get(name)?.(); }
}
const documentRef={createElement:tag=>new FakeElement(tag)};
const emptyDiscovery={success:true,query:"",users:[]};
const emptyIncoming={success:true,view:"incoming",items:[]};
const emptyAccepted={success:true,view:"accepted",items:[]};

function setup() {
  const discoveryRoot=new FakeElement("discovery");
  const inboxRoot=new FakeElement("inbox");
  const calls=[];
  const supabase={functions:{async invoke(name,options) {
    calls.push({name,body:options.body});
    if(name==="global-user-discovery") return {data:emptyDiscovery,error:null};
    if(name==="connection-inbox") return {
      data:options.body.view==="incoming"?emptyIncoming:emptyAccepted,error:null,
    };
    if(name==="connection-request") return {
      data:{success:true,connection:{id:"11111111-1111-1111-1111-111111111111",status:"pending",requester_id:"22222222-2222-2222-2222-222222222222",recipient_id:"33333333-3333-3333-3333-333333333333"}},error:null,
    };
    throw new Error("Unexpected function");
  }}};
  const runtime=mountGlobalSocialRuntime({
    enabled:true,supabase,discoveryRoot,inboxRoot,documentRef,locale:"en",
  });
  return {runtime,discoveryRoot,inboxRoot,calls};
}

test("global social runtime is explicitly opt-in",()=>{
  assert.throws(()=>mountGlobalSocialRuntime({}),/not enabled/);
});

test("mounts people discovery and connection inbox through authenticated function clients",async()=>{
  const h=setup();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.discoveryRoot.children.length,1);
  assert.equal(h.inboxRoot.children.length,1);
  assert.ok(h.calls.some(call=>call.name==="connection-inbox"&&call.body.view==="incoming"));
  assert.equal(h.discoveryRoot.children[0].children[0].textContent,"Find people");
  assert.equal(h.inboxRoot.children[0].children[0].textContent,"Connections");
  h.runtime.destroy();
  assert.equal(h.discoveryRoot.children.length,0);
  assert.equal(h.inboxRoot.children.length,0);
});

test("refresh reloads the inbox and destroy is idempotent",async()=>{
  const h=setup();
  await new Promise(resolve=>setImmediate(resolve));
  const before=h.calls.filter(call=>call.name==="connection-inbox").length;
  await h.runtime.refresh();
  assert.equal(h.calls.filter(call=>call.name==="connection-inbox").length,before+1);
  h.runtime.destroy();
  h.runtime.destroy();
  await h.runtime.refresh();
  assert.equal(h.discoveryRoot.children.length,0);
  assert.equal(h.inboxRoot.children.length,0);
});

test("requires separate mount roots and valid callbacks",()=>{
  const root=new FakeElement("root");
  assert.throws(()=>mountGlobalSocialRuntime({enabled:true,discoveryRoot:root,inboxRoot:root}),/Separate/);
  assert.throws(()=>mountGlobalSocialRuntime({enabled:true,discoveryRoot:root,inboxRoot:new FakeElement("inbox"),onProfileOpen:null}),/callbacks/);
});
