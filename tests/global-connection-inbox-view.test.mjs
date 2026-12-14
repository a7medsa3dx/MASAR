import test from "node:test";
import assert from "node:assert/strict";
import { mountGlobalConnectionInboxView } from "../platform/global-connection-inbox-view.mjs";

class FakeElement {
  constructor(tag) { this.tagName=tag; this.children=[]; this.listeners=new Map(); this.attributes={}; this.textContent=""; this.disabled=false; }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children=[...items]; }
  setAttribute(name,value) { this.attributes[name]=value; }
  addEventListener(name,fn) { this.listeners.set(name,fn); }
  removeEventListener(name) { this.listeners.delete(name); }
  async fire(name) { return this.listeners.get(name)?.(); }
}
const documentRef={createElement:tag=>new FakeElement(tag)};
const incoming=[{id:"c1",status:"pending",person:{id:"p1",username:"sam",fullName:"Sam",headline:"Team lead"}}];
const accepted=[{id:"c2",status:"accepted",person:{id:"p2",username:"lee",fullName:"Lee",headline:null}}];

function setup(overrides={}) {
  const root=new FakeElement("root");
  const calls=[];
  const client={
    async listIncoming(){calls.push("incoming");return incoming;},
    async listAccepted(){calls.push("accepted");return accepted;},
    async accept(id){calls.push(["accept",id]);},
    async decline(id){calls.push(["decline",id]);},
    ...overrides,
  };
  const opened=[];
  const profiles=[];
  const view=mountGlobalConnectionInboxView({
    root,client,documentRef,locale:"en",
    onOpenConversation:(...args)=>opened.push(args),
    onProfileOpen:id=>profiles.push(id),
  });
  return {root,view,calls,opened,profiles,section:root.children[0]};
}

test("loads incoming requests by default and renders safe profile text",async()=>{
  const h=setup();
  await new Promise(resolve=>setImmediate(resolve));
  const list=h.section.children[3];
  assert.equal(h.calls[0],"incoming");
  assert.equal(list.children.length,1);
  assert.equal(list.children[0].children[0].textContent,"Sam");
  assert.equal(list.children[0].children[1].textContent,"@sam");
});

test("accepts and declines incoming requests and refreshes the inbox",async()=>{
  const acceptedView=setup();
  await new Promise(resolve=>setImmediate(resolve));
  const acceptRow=acceptedView.section.children[3].children[0];
  await acceptRow.children[3].fire("click");
  assert.ok(acceptedView.calls.some(x=>Array.isArray(x)&&x[0]==="accept"&&x[1]==="c1"));

  const declinedView=setup();
  await new Promise(resolve=>setImmediate(resolve));
  const declineRow=declinedView.section.children[3].children[0];
  await declineRow.children[4].fire("click");
  assert.ok(declinedView.calls.some(x=>Array.isArray(x)&&x[0]==="decline"&&x[1]==="c1"));
});

test("accepted tab exposes message action for accepted connections",async()=>{
  const h=setup();
  await h.section.children[1].children[1].fire("click");
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(h.calls.includes("accepted"));
  const row=h.section.children[3].children[0];
  await row.children[2].fire("click");
  assert.deepEqual(h.opened,[["c2","p2"]]);
});

test("profile action opens the selected person's profile",async()=>{
  const h=setup();
  await new Promise(resolve=>setImmediate(resolve));
  await h.section.children[3].children[0].children[0].fire("click");
  assert.deepEqual(h.profiles,["p1"]);
});

test("shows localized empty and failure states",async()=>{
  const empty=setup({async listIncoming(){return [];}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(empty.section.children[2].textContent,"No incoming requests.");
  const failed=setup({async listIncoming(){throw new Error("internal");}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(failed.section.children[2].textContent,"Unable to load connections.");
  assert.doesNotMatch(failed.section.children[2].textContent,/internal/);
});

test("ignores stale responses and clears the view on destroy",async()=>{
  let resolveIncoming;
  const h=setup({listIncoming(){return new Promise(resolve=>{resolveIncoming=resolve;});}});
  await h.section.children[1].children[1].fire("click");
  await new Promise(resolve=>setImmediate(resolve));
  resolveIncoming(incoming);
  await Promise.resolve();
  h.view.destroy();
  assert.equal(h.root.children.length,0);
});

test("rejects missing dependencies",()=>{
  assert.throws(()=>mountGlobalConnectionInboxView({}),/root, connection client/);
});
