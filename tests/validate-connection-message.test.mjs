import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/connection-message/index.ts", import.meta.url), "utf8");

test("connection message endpoint authenticates actor from the verified bearer token", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /p_actor_id: authData\.user\.id/);
  assert.doesNotMatch(source, /body\?\.(actor_id|sender_id|user_id)/);
});

test("message writes are delegated to the trusted atomic RPC only", () => {
  assert.match(source, /admin\.rpc\("send_connection_message"/);
  assert.match(source, /p_connection_id: body\.connection_id/);
  assert.match(source, /p_body: message/);
  assert.doesNotMatch(source, /\.from\("(connection_messages|connection_conversations|user_connections|user_blocks)"\)/);
});

test("endpoint validates connection UUID and bounded non-empty message text", () => {
  assert.match(source, /const UUID_RE =/);
  assert.match(source, /!UUID_RE\.test\(body\.connection_id\)/);
  assert.match(source, /message\.length < 1 \|\| message\.length > 5000/);
  assert.match(source, /typeof body\.message !== "string"/);
});

test("endpoint fails closed until the messaging SQL draft is approved and applied", () => {
  assert.match(source, /Deno\.env\.get\("TENANT_CONNECTION_MESSAGING_ENABLED"\) !== "true"/);
  assert.match(source, /CONNECTION_MESSAGING_NOT_ENABLED/);
  assert.ok(source.indexOf("TENANT_CONNECTION_MESSAGING_ENABLED") < source.indexOf("createClient("));
});

test("transactional authorization failures map to safe API responses", () => {
  for (const code of [
    "INVALID_MESSAGE", "CONNECTION_NOT_FOUND", "CONNECTION_NOT_ACCEPTED",
    "NOT_CONNECTION_PARTICIPANT", "ACTOR_INACTIVE", "PARTICIPANT_INACTIVE",
    "CONNECTION_BLOCKED",
  ]) assert.ok(source.includes(code), `missing mapping for ${code}`);
  assert.match(source, /"This conversation is unavailable\."/);
});

test("response is private, non-cacheable, and validates RPC output", () => {
  assert.match(source, /"Cache-Control": "no-store"/);
  assert.match(source, /data\.sender_id !== authData\.user\.id/);
  assert.match(source, /if \(!data \|\| typeof data !== "object"/);
});
