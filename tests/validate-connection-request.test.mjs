import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/connection-request/index.ts", import.meta.url), "utf8");

test("connection endpoint authenticates the actor from the bearer token", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /p_actor_id: authData\.user\.id/);
  assert.doesNotMatch(source, /body\?\.(actor_id|requester_id|user_id)/);
});

test("all connection writes and trusted eligibility checks go through one atomic RPC", () => {
  assert.match(source, /admin\.rpc\("mutate_user_connection"/);
  assert.match(source, /p_action: action/);
  assert.match(source, /p_recipient_id: action === "request" \? body\.recipient_id : null/);
  assert.match(source, /p_connection_id: action === "request" \? null : body\.connection_id/);
  assert.doesNotMatch(source, /\.from\("(user_connections|user_blocks|company_memberships)"\)/);
  assert.doesNotMatch(source, /canRequestConnection|transitionConnection/);
});

test("request and transition inputs are validated before invoking the RPC", () => {
  assert.match(source, /const UUID_RE =/);
  assert.match(source, /typeof body\.recipient_id !== "string" \|\| !UUID_RE\.test\(body\.recipient_id\)/);
  assert.match(source, /typeof body\.connection_id !== "string" \|\| !UUID_RE\.test\(body\.connection_id\)/);
  assert.match(source, /!\["request", "accept", "decline", "cancel"\]\.includes\(action\)/);
});

test("known transactional database errors map to stable API responses", () => {
  for (const code of [
    "ACTOR_INACTIVE", "RECIPIENT_UNAVAILABLE", "BLOCKED", "CONNECTION_NOT_ALLOWED",
    "CONNECTION_ACTION_DENIED", "CONNECTION_NOT_FOUND", "CONNECTION_UNAVAILABLE",
    "CONNECTION_POLICY_CHANGED",
  ]) assert.ok(source.includes(code), `missing mapping for ${code}`);
  assert.match(source, /error\.code === "23505"/);
});

test("social mutation endpoint remains disabled until the migration is approved and applied", () => {
  assert.match(source, /Deno\.env\.get\("TENANT_CONNECTION_REQUESTS_ENABLED"\) !== "true"/);
  assert.match(source, /CONNECTION_REQUESTS_NOT_ENABLED/);
  assert.ok(source.indexOf("TENANT_CONNECTION_REQUESTS_ENABLED") < source.indexOf("createClient("));
});

test("responses are not cacheable and unexpected RPC output fails closed", () => {
  assert.match(source, /"Cache-Control": "no-store"/);
  assert.match(source, /if \(!connection\)/);
});
