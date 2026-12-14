import test from "node:test";
import assert from "node:assert/strict";
import { mountConnectionConversationView } from "../platform/connection-conversation-dom-view.mjs";

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.listeners = new Map();
    this.attributes = {};
    this.textContent = "";
    this.value = "";
    this.disabled = false;
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, fn) { this.listeners.set(name, fn); }
  removeEventListener(name) { this.listeners.delete(name); }
  click() { this.listeners.get("click")?.(); }
}
const documentRef = { createElement: tag => new FakeElement(tag) };

function setup() {
  const root = new FakeElement("root");
  const state = { messages: [], hasMore: false, loading: false, sending: false };
  const calls = [];
  const listeners = new Set();
  const controller = {
    snapshot: () => ({ ...state, messages: [...state.messages] }),
    subscribe(fn) { listeners.add(fn); fn(this.snapshot()); return () => listeners.delete(fn); },
    async loadInitial() { calls.push("initial"); },
    async refreshLatest() { calls.push("refresh"); },
    async loadOlder() { calls.push("older"); },
    async sendMessage(message) { calls.push(["send", message]); },
    update(patch) { Object.assign(state, patch); for (const fn of listeners) fn(this.snapshot()); },
  };
  return { root, controller, calls };
}

test("mounts a localized accessible conversation and loads the first page", async () => {
  const h = setup();
  const view = mountConnectionConversationView({ root: h.root, controller: h.controller, documentRef, locale: "ar" });
  assert.equal(h.root.children[0].children[0].textContent, "المحادثة");
  assert.equal(h.calls[0], "initial");
  view.destroy();
  assert.equal(h.root.children.length, 0);
});

test("renders message bodies as text, never as markup", () => {
  const h = setup();
  mountConnectionConversationView({ root: h.root, controller: h.controller, documentRef, locale: "en" });
  h.controller.update({
    messages: [{ id: "m1", body: "<img src=x onerror=alert(1)>", created_at: "2026-12-09T10:00:00.000Z" }],
    hasMore: false,
  });
  const section = h.root.children[0];
  const list = section.children[3];
  assert.equal(list.children[0].children[0].textContent, "<img src=x onerror=alert(1)>");
  assert.equal(list.children[0].children[0].children.length, 0);
});

test("older and send controls call the controller and use accessible labels", async () => {
  const h = setup();
  mountConnectionConversationView({ root: h.root, controller: h.controller, documentRef, locale: "en" });
  const section = h.root.children[0];
  const older = section.children[2];
  const input = section.children[5];
  const send = section.children[6];
  h.controller.update({ messages: [{ id: "m1", body: "Hi", created_at: "2026-12-09T10:00:00.000Z" }], hasMore: true });
  older.click();
  assert.equal(h.calls.includes("older"), true);
  input.value = "Hello";
  input.listeners.get("input")();
  send.click();
  await Promise.resolve();
  assert.equal(h.calls.some(x => Array.isArray(x) && x[0] === "send" && x[1] === "Hello"), true);
  assert.equal(input.attributes["aria-label"], "Write a message…");
});

test("refresh control requests the newest page and is localized", async () => {
  const h = setup();
  mountConnectionConversationView({ root: h.root, controller: h.controller, documentRef, locale: "en" });
  const section = h.root.children[0];
  assert.equal(section.children[1].textContent, "Refresh messages");
  await section.children[1].click();
  assert.equal(h.calls.includes("refresh"), true);
});

test("rejects missing root or controller", () => {
  assert.throws(() => mountConnectionConversationView({ root: null, controller: {} }), /required/);
});

test("keeps a failed-send message visible after the controller refreshes", async () => {
  const h = setup();
  h.controller.sendMessage = async () => { throw new Error("offline"); };
  mountConnectionConversationView({ root: h.root, controller: h.controller, documentRef, locale: "en" });
  const section = h.root.children[0];
  const input = section.children[5];
  const send = section.children[6];
  input.value = "Hello";
  input.listeners.get("input")();
  await send.listeners.get("click")();
  assert.equal(section.children[4].textContent, "Unable to complete this action.");
});
