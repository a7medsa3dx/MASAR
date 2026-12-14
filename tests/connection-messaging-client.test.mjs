import test from "node:test";
import assert from "node:assert/strict";
import { createConnectionMessagingClient } from "../platform/connection-messaging-client.mjs";

const connectionId = "123e4567-e89b-12d3-a456-426614174000";

function mockSupabase(handler) {
  const calls = [];
  return {
    calls,
    client: {
      functions: {
        async invoke(name, options) {
          calls.push({ name, options });
          return handler(name, options);
        },
      },
    },
  };
}

test("send delegates to the message Edge Function and never accepts an actor ID", async () => {
  const mock = mockSupabase(async () => ({ data: { success: true }, error: null }));
  const client = createConnectionMessagingClient({ supabase: mock.client });
  await client.sendMessage({ connectionId, message: "  Hello  " });
  assert.deepEqual(mock.calls, [{
    name: "connection-message",
    options: { body: { connection_id: connectionId, message: "Hello" } },
  }]);
});

test("read delegates cursor and page size to the conversation Edge Function", async () => {
  const data = { success: true, conversation_id: "conversation-1", messages: [], has_more: false, next_cursor: null };
  const mock = mockSupabase(async () => ({ data, error: null }));
  const client = createConnectionMessagingClient({ supabase: mock.client });
  const result = await client.readMessages({ connectionId, limit: 25 });
  assert.equal(result, data);
  assert.equal(mock.calls[0].name, "connection-conversation");
  assert.deepEqual(mock.calls[0].options.body, {
    connection_id: connectionId,
    before_created_at: null,
    before_message_id: null,
    limit: 25,
  });
});

test("read supports a stable timestamp and message ID cursor", async () => {
  const mock = mockSupabase(async () => ({
    data: { success: true, conversation_id: "conversation-1", messages: [], has_more: false, next_cursor: null },
    error: null,
  }));
  const client = createConnectionMessagingClient({ supabase: mock.client });
  await client.readMessages({
    connectionId,
    beforeCreatedAt: "2026-12-09T12:00:00.000Z",
    beforeMessageId: "123e4567-e89b-12d3-a456-426614174001",
  });
  assert.equal(mock.calls[0].options.body.before_message_id, "123e4567-e89b-12d3-a456-426614174001");
});

test("client rejects malformed IDs, empty/oversized messages, invalid cursors and limits before network calls", async () => {
  const mock = mockSupabase(async () => ({ data: { success: true, messages: [], has_more: false }, error: null }));
  const client = createConnectionMessagingClient({ supabase: mock.client });
  await assert.rejects(client.sendMessage({ connectionId: "not-a-uuid", message: "Hi" }), TypeError);
  await assert.rejects(client.sendMessage({ connectionId, message: "  " }), RangeError);
  await assert.rejects(client.sendMessage({ connectionId, message: "x".repeat(5001) }), RangeError);
  await assert.rejects(client.readMessages({ connectionId, limit: 0 }), RangeError);
  await assert.rejects(client.readMessages({ connectionId, limit: 51 }), RangeError);
  await assert.rejects(client.readMessages({ connectionId, beforeCreatedAt: "not-a-date", beforeMessageId: "bad" }), TypeError);
  assert.equal(mock.calls.length, 0);
});

test("client propagates Edge Function failures and rejects malformed success payloads", async () => {
  const failed = mockSupabase(async () => ({ data: null, error: { message: "Forbidden" } }));
  const failedClient = createConnectionMessagingClient({ supabase: failed.client });
  await assert.rejects(failedClient.sendMessage({ connectionId, message: "Hello" }), /Forbidden/);

  const malformed = mockSupabase(async () => ({ data: { success: true, messages: "not-an-array" }, error: null }));
  const malformedClient = createConnectionMessagingClient({ supabase: malformed.client });
  await assert.rejects(malformedClient.readMessages({ connectionId }), /Conversation response is invalid/);
});
