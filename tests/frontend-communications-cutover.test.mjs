import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const backfill = readFileSync(new URL("../supabase/drafts/20261206_operational_company_id_backfill.sql.draft", import.meta.url), "utf8");
const guards = readFileSync(new URL("../supabase/drafts/20261206_operational_tenant_rls_guards.sql.draft", import.meta.url), "utf8");
const chatPush = readFileSync(new URL("../supabase/functions/send-chat-push/index.ts", import.meta.url), "utf8");
const dispatch = readFileSync(new URL("../supabase/functions/push-dispatch/index.ts", import.meta.url), "utf8");

const expected = {
  manager_alerts: 6,
  employee_chat_preferences: 4,
  employee_chat_messages: 7,
  employee_chat_reactions: 4,
  employee_daily_notes: 7,
  employee_note_audience: 2,
  employee_note_reactions: 10,
  employee_note_replies: 3,
  employee_push_subscriptions: 3,
  employee_smart_messages: 4,
  employee_smart_message_deliveries: 8,
};

test("communications and notification legacy callsites remain inventoried and explicitly blocked from cutover", () => {
  for (const [resource, count] of Object.entries(expected)) {
    const actual = html.split(`.from(\"${resource}\")`).length - 1 + html.split(`.from('${resource}')`).length - 1;
    assert.equal(actual, count, resource + " callsite count changed; review the cutover inventory");
    assert.match(backfill, new RegExp("'" + resource + "'"));
    assert.match(guards, new RegExp("tenant_guard_" + resource));
  }
  assert.equal((html.match(/company_id/g) || []).length, 3);
  const passwordResetCall = html.split("admin-reset-employee-password")[1]?.slice(0, 1800) || "";
  assert.match(passwordResetCall, /company_id: companyId/);
});

test("chat push preferences and subscriptions are scoped to the persisted message company", () => {
  assert.match(chatPush, /employee_chat_preferences[\s\S]*?\.eq\("company_id", actor\.companyId\)\.eq\("user_id", recipientId\)/);
  assert.match(chatPush, /employee_push_subscriptions[\s\S]*?\.eq\("company_id", actor\.companyId\)\.eq\("user_id", recipientId\)/);
  assert.match(chatPush, /employee_push_subscriptions[\s\S]*?delete\(\)\.eq\("company_id", actor\.companyId\)/);
});

test("scheduled push preferences, subscriptions, and stale cleanup are company-scoped", () => {
  assert.match(dispatch, /employee_chat_preferences[\s\S]*?\.eq\("company_id", companyId\)\.eq\("user_id", userId\)/);
  assert.match(dispatch, /employee_push_subscriptions[\s\S]*?\.eq\("company_id", companyId\)\.eq\("user_id", userId\)/);
  assert.match(dispatch, /employee_push_subscriptions[\s\S]*?delete\(\)\.eq\("company_id", companyId\)/);
});
