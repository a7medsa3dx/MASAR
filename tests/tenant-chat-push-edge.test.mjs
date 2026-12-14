import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/send-chat-push/index.ts", import.meta.url), "utf8");

test("chat push resolves tenant context from the persisted message, not caller-supplied company IDs", () => {
  assert.match(source, /select\("id,company_id,employee_id,sender_id,body,attachment_name"\)/);
  assert.match(source, /data\.sender_id !== user\.id/);
  assert.match(source, /message!\.company_id/);
  assert.match(source, /resolveTenantActor\(admin, user\.id, requestedCompanyId\)/);
  assert.match(source, /COMPANY_SELECTION_REQUIRED/);
});

test("management recipients must be active members of the same company", () => {
  assert.match(source, /\.from\("company_memberships"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("user_id", message!\.employee_id\)[\s\S]*?\.eq\("status", "active"\)/);
  assert.match(source, /recipientMembership\.role !== "member"/);
});

test("employee messages route only to an active owner or admin in the same company", () => {
  assert.match(source, /\.from\("company_memberships"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("status", "active"\)[\s\S]*?\.in\("role", \["owner", "admin"\]\)/);
  assert.match(source, /item\.role === "owner"/);
  assert.doesNotMatch(source, /\.from\("profiles"\)[\s\S]*?\.eq\("role", "owner"\)/);
});

test("final recipient validation rejects globally suspended or inactive company members", () => {
  assert.match(source, /resolveTenantActor\(admin, recipientId, actor\.companyId\)/);
  assert.match(source, /recipient_not_active_in_company/);
});

test("notification preferences and subscriptions are scoped to the recipient inside the active company", () => {
  assert.match(source, /employee_chat_preferences/);
  assert.match(source, /employee_push_subscriptions/);
  assert.match(source, /\.eq\("company_id", actor\.companyId\)\.eq\("user_id", recipientId\)/);
  assert.match(source, /employee_chat_preferences[\s\S]*?\.eq\("company_id", actor\.companyId\)/);
  assert.match(source, /employee_push_subscriptions[\s\S]*?\.eq\("company_id", actor\.companyId\)/);
});
