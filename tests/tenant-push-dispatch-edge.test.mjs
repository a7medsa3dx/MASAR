import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/push-dispatch/index.ts", import.meta.url), "utf8");

test("dispatch secret comparison is constant-time for equal-length values", () => {
  assert.match(source, /function constantTimeEqual/);
  assert.match(source, /difference \|= a\.charCodeAt\(i\) \^ b\.charCodeAt\(i\)/);
  assert.match(source, /constantTimeEqual\(given, secret\)/);
});

test("push recipient must have an active membership in an active company and active global account", () => {
  assert.match(source, /\.from\("company_memberships"\)[\s\S]*?\.eq\("company_id", companyId\)[\s\S]*?\.eq\("user_id", userId\)[\s\S]*?\.eq\("status", "active"\)/);
  assert.match(source, /\.from\("companies"\)[\s\S]*?\.eq\("id", companyId\)[\s\S]*?company\?\.status !== "active"/);
  assert.match(source, /\.from\("profiles"\)[\s\S]*?\.eq\("id", userId\)[\s\S]*?profile\?\.account_status !== "active"/);
});

test("chat and task notification queries carry company identity", () => {
  assert.match(source, /employee_chat_messages"\)\.select\("id,company_id,employee_id,body"\)/);
  assert.match(source, /employee_daily_notes"\)\.select\("id,company_id,employee_id,title,body"\)/);
  assert.match(source, /pushTo\(m\.company_id, m\.employee_id/);
  assert.match(source, /pushTo\(task\.company_id, task\.employee_id/);
});

test("reminder claim updates remain bound to the selected company and employee", () => {
  assert.match(source, /\.eq\("id", task\.id\)\.eq\("company_id", task\.company_id\)\.eq\("employee_id", task\.employee_id\)/);
});


test("dispatch preferences, subscriptions, and stale cleanup are scoped to the task company", () => {
  assert.match(source, /employee_chat_preferences[\s\S]*?\.eq\("company_id", companyId\)\.eq\("user_id", userId\)/);
  assert.match(source, /employee_push_subscriptions[\s\S]*?\.eq\("company_id", companyId\)\.eq\("user_id", userId\)/);
  assert.match(source, /employee_push_subscriptions[\s\S]*?delete\(\)\.eq\("company_id", companyId\)/);
});
