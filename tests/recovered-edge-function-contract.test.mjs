import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const attendance = read("../supabase/functions/employee-attendance/index.ts");
const chatPush = read("../supabase/functions/send-chat-push/index.ts");
const dispatch = read("../supabase/functions/push-dispatch/index.ts");

test("attendance authenticates the bearer token against Supabase Auth", () => {
  assert.match(attendance, /Authorization/);
  assert.match(attendance, /authClient\.auth\.getUser\(token\)/);
  assert.match(attendance, /\.eq\("id",\s*authData\.user\.id\)/);
  assert.match(attendance, /profile\.active\s*!==\s*true/);
  assert.match(attendance, /requireTenantRole\(actor, \["member"\]\)/);
});

test("chat push binds the sender to Auth and to the persisted message", () => {
  assert.match(chatPush, /admin\.auth\.getUser\(token\)/);
  assert.match(chatPush, /data\.sender_id\s*!==\s*user\.id/);
  assert.match(chatPush, /message!\.employee_id\s*!==\s*user\.id/);
  assert.match(chatPush, /employee_push_subscriptions/);
});

test("scheduled push dispatch requires its server-held dispatch secret", () => {
  assert.match(dispatch, /get_teamhub_dispatch_secret/);
  assert.match(dispatch, /x-dispatch-secret/);
  assert.match(dispatch, /constantTimeEqual\(given, secret\)/);
  assert.doesNotMatch(dispatch, /auth\.getUser\(/);
});

test("recovered attendance and push handlers enforce tenant boundaries", () => {
  assert.match(attendance, /resolveTenantActor/);
  assert.match(attendance, /\.eq\("company_id", actor\.companyId\)/);
  assert.match(chatPush, /resolveTenantActor/);
  assert.match(chatPush, /\.eq\("company_id", actor\.companyId\)/);
  assert.match(dispatch, /\.from\("company_memberships"\)/);
  assert.match(dispatch, /\.from\("companies"\)/);
  assert.match(dispatch, /company_id/);
  assert.match(dispatch, /\.eq\("kind",\s*"task"\)/);
});
