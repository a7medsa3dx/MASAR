import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/connection-inbox/index.ts", import.meta.url), "utf8");
const sql = readFileSync(new URL("../supabase/drafts/20261209_connection_inbox.sql.draft", import.meta.url), "utf8");

test("inbox authenticates actor from bearer token and never trusts a body actor id", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /p_actor_id: authData\.user\.id/);
  assert.doesNotMatch(source, /body\?\.(actor_id|user_id|profile_id)/);
});

test("endpoint allows only incoming and accepted views with bounded limits", () => {
  assert.match(source, /new Set\(\["incoming", "accepted"\]\)/);
  assert.match(source, /Number\.isInteger\(limit\)/);
  assert.match(source, /\(limit as number\) > 50/);
});

test("inbox is fail-closed behind a dedicated feature flag", () => {
  assert.match(source, /TENANT_CONNECTION_INBOX_ENABLED.*!== "true"/);
  assert.match(source, /CONNECTION_INBOX_NOT_ENABLED/);
});

test("SQL returns only the caller's incoming pending or accepted relationships", () => {
  assert.match(sql, /c\.recipient_id = p_actor_id and c\.status = 'pending'/);
  assert.match(sql, /p_actor_id in \(c\.requester_id, c\.recipient_id\)/);
  assert.match(sql, /c\.status = 'accepted'/);
});

test("SQL excludes inactive users and either-direction blocks", () => {
  assert.match(sql, /p\.active is true/);
  assert.match(sql, /p\.account_status = 'active'/);
  assert.match(sql, /b\.blocker_id = p_actor_id and b\.blocked_id = p\.id/);
  assert.match(sql, /b\.blocker_id = p\.id and b\.blocked_id = p_actor_id/);
});

test("RPC is not executable by browser roles", () => {
  assert.match(sql, /revoke all on function public\.list_user_connections\(uuid,text,integer\)\s+from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.list_user_connections\(uuid,text,integer\)\s+to service_role/);
});

test("responses are no-store and malformed RPC data fails closed", () => {
  assert.match(source, /"Cache-Control": "no-store"/);
  assert.match(source, /!Array\.isArray\(data\.items\)/);
});
