import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/connection-conversation/index.ts", import.meta.url), "utf8");

test("conversation read authenticates actor from the verified bearer token", () => {
  assert.ok(source.includes("auth.getUser(authorization.slice(7))"));
  assert.ok(source.includes("p_actor_id: authData.user.id"));
  assert.ok(!source.includes("body.actor_id"));
  assert.ok(!source.includes("body.sender_id"));
});

test("conversation reads use the trusted RPC without direct table access", () => {
  assert.ok(source.includes('admin.rpc("read_connection_messages"'));
  assert.ok(source.includes("p_connection_id: body.connection_id"));
  assert.ok(source.includes("p_before_created_at: beforeCreatedAt"));
  assert.ok(source.includes("p_before_message_id: beforeMessageId"));
  assert.ok(source.includes("p_limit: limit"));
  for (const table of ["connection_messages", "connection_conversations", "user_connections", "user_blocks"]) assert.ok(!source.includes(`.from("${table}")`));
});

test("conversation endpoint validates connection ID, paired cursor and bounded page size", () => {
  assert.ok(source.includes("const UUID_RE ="));
  assert.ok(source.includes("!UUID_RE.test(body.connection_id)"));
  assert.ok(source.includes("(beforeCreatedAt === null) !== (beforeMessageId === null)"));
  assert.ok(source.includes("Date.parse(beforeCreatedAt)"));
  assert.ok(source.includes("if (typeof limit !== \"number\" || !Number.isInteger(limit) || limit < 1 || limit > 50)"));
});

test("conversation endpoint remains disabled until migration approval and application", () => {
  assert.ok(source.includes('Deno.env.get("TENANT_CONNECTION_MESSAGING_ENABLED") !== "true"'));
  assert.ok(source.includes("CONNECTION_MESSAGING_NOT_ENABLED"));
  assert.ok(source.indexOf("TENANT_CONNECTION_MESSAGING_ENABLED") < source.indexOf("createClient("));
});

test("conversation responses are non-cacheable and validate the RPC result", () => {
  assert.ok(source.includes('"Cache-Control": "no-store"'));
  assert.ok(source.includes("Array.isArray(data.messages)"));
  assert.ok(source.includes('typeof data.has_more !== "boolean"'));
  assert.ok(source.includes('data.next_cursor === null || typeof data.next_cursor === "object"'));
});
