import test from "node:test";
import assert from "node:assert/strict";
import { mountConnectionConversationView } from "../platform/connection-conversation-view.mjs";

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.listeners = new Map();
    this.attributes = {};
    this.dataset = {};
    this.textContent = "";
    this.value = "";
    this.hidden = false;
    this.disabled = false;
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  setAttribute(key,value) { this.attributes[key] = value; }
  addEventListener(name,fn) { this.listeners.set(name,fn); }
  removeEventListener(name,fn) { if(this.listeners.get(name)===fn)this.listeners.delete(name); }
  click() { this.listeners.get("click")?.({ preventDefault(){} }); }
  submit() { this.listeners.get("submit")?.({ preventDefault(){} }); }
}
const documentRef = { createElement: tag => new FakeElement(tag) };

function setup() {
  const root = new FakeElement("root");
  const state = { messages:[], hasMore:true, loading:false, sending:false };
  const calls = [];
  const controller = {
    snapshot: () => ({ ...state, messages:state.messages.slice() }),
    async loadInitial() { calls.push("initial"); },
    async loadOlder() { calls.push("older"); state.hasMore=false; },
    async sendMessage(message) { calls.push(["send",message]); state.messages.push({id:"m1",body:message,created_at:"2026-12-09T10:00:00Z"}); },
  };
  return { root, state, calls, controller };
}

test("mounts an accessible Arabic conversation view and loads initial messages", async () => {
  const h=setup();
  const view=mountConnectionConversationView({root:h.root,controller:h.controller,documentRef});
  await Promise.resolve();
  assert.equal(h.calls[0],"initial");
  assert.equal(h.root.children[0].children[0].textContent,"المحادثة");
  view.destroy();
  assert.equal(h.root.children.length,0);
});

test("renders message body as text, not HTML", () => {
  const h=setup();
  h.state.messages=[{id:"x",body:"<img src=x onerror=alert(1)>",created_at:"2026-12-09T10:00:00Z"}];
  const view=mountConnectionConversationView({root:h.root,controller:h.controller,documentRef});
  const list=h.root.children[0].children[2];
  assert.equal(list.children[0].children[0].textContent,"<img src=x onerror=alert(1)>");
  assert.equal(list.children[0].children[0].children.length,0);
  view.destroy();
});

test("older and send actions call controller methods and clear sent text", async () => {
  const h=setup();
  const view=mountConnectionConversationView({root:h.root,controller:h.controller,documentRef,locale:"en"});
  const section=h.root.children[0];
  const older=section.children[1];
  const form=section.children[4];
  const input=form.children[0];
  older.click();
  await Promise.resolve();
  input.value="hello";
  form.submit();
  await Promise.resolve();
  await Promise.resolve();
  assert.ok(h.calls.includes("older"));
  assert.ok(h.calls.some(x=>Array.isArray(x)&&x[0]==="send"&&x[1]==="hello"));
  assert.equal(input.value,"");
  view.destroy();
});

test("rejects missing root or controller", () => {
  assert.throws(()=>mountConnectionConversationView({controller:{},documentRef}),/root/i);
  assert.throws(()=>mountConnectionConversationView({root:new FakeElement("root"),documentRef}),/controller/i);
});


test("keeps an accessible error message visible after a failed send", async () => {
  const h = setup();
  h.controller.sendMessage = async () => { throw new Error("network failure"); };
  const view = mountConnectionConversationView({ root: h.root, controller: h.controller, documentRef, locale: "en" });
  const section = h.root.children[0];
  const form = section.children[4];
  form.children[0].value = "hello";
  form.submit();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(section.children[3].textContent, "Could not send message");
  view.render();
  assert.equal(section.children[3].textContent, "Could not send message");
  view.destroy();
});
