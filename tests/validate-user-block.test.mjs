import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/user-block/index.ts", import.meta.url), "utf8");

test("block endpoint authenticates actor from bearer token and rejects self-blocking", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /authData\.user\.id === targetId/);
  assert.doesNotMatch(source, /body\?\.(actor_id|blocker_id|user_id)/);
});

test("block and unblock execute through the trusted atomic RPC only", () => {
  assert.match(source, /admin\.rpc\("mutate_user_block"/);
  assert.match(source, /p_actor_id: authData\.user\.id/);
  assert.match(source, /p_target_id: targetId/);
  assert.match(source, /p_action: action/);
  assert.doesNotMatch(source, /\.from\("(user_blocks|user_connections|profiles)"\)/);
});

test("block endpoint maps inactive and unavailable account errors", () => {
  assert.match(source, /ACTOR_INACTIVE/);
  assert.match(source, /TARGET_UNAVAILABLE/);
  assert.match(source, /INVALID_ARGUMENT/);
});

test("block endpoint does not expose private account fields", () => {
  assert.match(source, /"Cache-Control": "no-store"/);
  assert.doesNotMatch(source, /select\([^\n]*(email|phone|password|auth_email)/i);
});

test("social mutation endpoint remains disabled until migration approval", () => {
  assert.match(source, /Deno\.env\.get\("TENANT_USER_BLOCKS_ENABLED"\) !== "true"/);
  assert.match(source, /USER_BLOCKS_NOT_ENABLED/);
  assert.ok(source.indexOf("TENANT_USER_BLOCKS_ENABLED") < source.indexOf("createClient("));
});
