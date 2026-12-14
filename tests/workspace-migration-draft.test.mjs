import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261205_workspace_membership_foundation.sql.draft", import.meta.url), "utf8");

test("workspace foundation draft is explicitly marked un-applied and transactional", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});

test("workspace foundation is additive and preserves legacy profile identifiers", () => {
  assert.match(sql, /create table if not exists public\.companies/i);
  assert.match(sql, /create table if not exists public\.company_memberships/i);
  assert.match(sql, /references public\.profiles\(id\)/i);
  assert.match(sql, /on conflict \(company_id, user_id\) do nothing/i);
  assert.doesNotMatch(sql, /drop\s+(table|column|constraint|policy)|truncate\s+|delete\s+from|disable\s+row\s+level\s+security/i);
});

test("membership roles and employee codes are company-scoped", () => {
  assert.match(sql, /unique \(company_id, user_id\)/i);
  assert.match(sql, /on public\.company_memberships \(company_id, lower\(btrim\(employee_code\)\)\)/i);
  assert.match(sql, /'owner','admin','manager','team_leader','member'/i);
  assert.match(sql, /'invited','active','suspended','left'/i);
  assert.match(sql, /display_name text null/i);
  assert.match(sql, /job_title text null/i);
  assert.match(sql, /employee_directory_consent boolean not null default false/i);
  assert.match(sql, /p\.full_name,[\s\S]*p\.job_title/i);
  assert.match(sql, /set account_status = case when active is true then 'active' else 'suspended' end/i);
  assert.match(sql, /p\.job_title,[\s\S]*case lower\(btrim\(coalesce\(p\.role, ''\)\)\)[\s\S]*when 'owner' then 'owner'[\s\S]*when 'admin' then 'admin'[\s\S]*when 'manager' then 'manager'[\s\S]*when 'team_leader' then 'team_leader'[\s\S]*else 'member'[\s\S]*'active'/i);
});

test("new tenant tables fail closed until explicit RLS policies are designed", () => {
  assert.match(sql, /alter table public\.companies enable row level security/i);
  assert.match(sql, /alter table public\.company_memberships enable row level security/i);
  assert.doesNotMatch(sql, /create policy/i);
});
