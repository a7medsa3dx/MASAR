import test from "node:test";
import assert from "node:assert/strict";
import { createConnectionConversationController } from "../platform/connection-conversation-controller.mjs";

const connectionId = "11111111-1111-4111-8111-111111111111";
const message = (id, second, body = id) => ({
  id,
  sender_id: "22222222-2222-4222-8222-222222222222",
  body,
  created_at: `2026-12-09T10:00:${String(second).padStart(2,"0")}.000Z`,
});

function harness(pages = []) {
  const reads = [];
  const sends = [];
  const client = {
    async readMessages(args) {
      reads.push(args);
      const page = pages.shift() || { messages: [], has_more: false };
      return page;
    },
    async sendMessage(args) {
      sends.push(args);
      return { success: true, message_id: "server-message" };
    },
  };
  return { client, reads, sends };
}

test("loads a newest page and presents messages in chronological order", async () => {
  const h = harness([{ messages: [message("m2",2), message("m1",1)], has_more: true }]);
  const controller = createConnectionConversationController({ client:h.client, connectionId });
  const state = await controller.loadInitial();
  assert.deepEqual(state.messages.map(x => x.id), ["m1","m2"]);
  assert.equal(state.hasMore, true);
  assert.deepEqual(h.reads[0], { connectionId, limit: 30 });
});

test("refreshLatest re-reads the newest page and merges server-confirmed messages", async () => {
  const h = harness([
    { messages: [message("m2",2), message("m1",1)], has_more: true },
    { messages: [message("m3",3), message("m2",2)], has_more: true },
  ]);
  const controller = createConnectionConversationController({ client:h.client, connectionId });
  await controller.loadInitial();
  const state = await controller.refreshLatest();
  assert.deepEqual(state.messages.map(x => x.id), ["m1","m2","m3"]);
  assert.equal(h.reads.length, 2);
  assert.deepEqual(h.reads[1], { connectionId, limit: 30 });
});

test("older-page cursor uses the oldest displayed row and deduplicates overlap", async () => {
  const h = harness([
    { messages: [message("m3",3), message("m2",2)], has_more: true },
    { messages: [message("m2",2), message("m1",1)], has_more: false },
  ]);
  const controller = createConnectionConversationController({ client:h.client, connectionId });
  await controller.loadInitial();
  const state = await controller.loadOlder();
  assert.deepEqual(state.messages.map(x => x.id), ["m1","m2","m3"]);
  assert.equal(state.hasMore, false);
  assert.equal(h.reads[1].beforeMessageId, "m2");
  assert.equal(h.reads[1].beforeCreatedAt, message("m2",2).created_at);
});

test("sending uses the verified client and refreshes server-confirmed messages", async () => {
  const h = harness([
    { messages: [message("m1",1)], has_more: false },
  ]);
  const controller = createConnectionConversationController({ client:h.client, connectionId });
  await controller.sendMessage(" hello ");
  assert.deepEqual(h.sends, [{ connectionId, message:" hello " }]);
  assert.deepEqual(controller.snapshot().messages.map(x => x.id), ["m1"]);
});

test("does not start a message send while a conversation read is in progress", async () => {
  let resolveRead;
  const client = {
    readMessages: () => new Promise(resolve => { resolveRead = resolve; }),
    sendMessage: async () => ({ success:true }),
  };
  const controller = createConnectionConversationController({ client, connectionId });
  const pendingRead = controller.loadInitial();
  await assert.rejects(controller.sendMessage("hello"), /conversation is loading/i);
  resolveRead({ messages:[], has_more:false });
  await pendingRead;
});

test("rejects malformed message rows and invalid configuration", async () => {
  const h = harness([{ messages: [{ id:"bad" }], has_more:false }]);
  const controller = createConnectionConversationController({ client:h.client, connectionId });
  await assert.rejects(controller.loadInitial(), /invalid message/i);
  assert.throws(() => createConnectionConversationController({ client:h.client, connectionId, pageSize:51 }), /page size/i);
});

test("destroy prevents late responses from changing the snapshot callback", async () => {
  let resolveRead;
  const client = {
    readMessages: () => new Promise(resolve => { resolveRead = resolve; }),
    sendMessage: async () => ({ success:true }),
  };
  let changes = 0;
  const controller = createConnectionConversationController({ client, connectionId, onChange:()=>changes++ });
  const pending = controller.loadInitial();
  controller.destroy();
  resolveRead({ messages:[message("m1",1)], has_more:false });
  await pending;
  assert.equal(controller.snapshot().messages.length, 0);
  assert.equal(changes, 1);
});

test("subscribers receive state changes and can unsubscribe", async () => {
  const h = harness([{ messages: [message("m1",1)], has_more: false }]);
  const controller = createConnectionConversationController({ client:h.client, connectionId });
  const states = [];
  const unsubscribe = controller.subscribe(state => states.push(state));
  await controller.loadInitial();
  assert.equal(states.length >= 3, true);
  assert.deepEqual(states.at(-1).messages.map(x => x.id), ["m1"]);
  unsubscribe();
  const count = states.length;
  await controller.sendMessage("hello");
  assert.equal(states.length, count);
});
