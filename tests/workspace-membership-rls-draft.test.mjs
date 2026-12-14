import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261205_workspace_membership_rls.sql.draft", import.meta.url), "utf8");

test("workspace membership RLS draft is unapplied and transactional", () => {
  assert.ok(sql.includes("DRAFT ONLY — NOT APPLIED"));
  assert.ok(sql.toLowerCase().includes("begin;"));
  assert.ok(sql.trimEnd().toLowerCase().endsWith("commit;"));
});

test("workspace membership tables are read-only to authenticated browser clients", () => {
  assert.ok(sql.includes("revoke all on public.companies, public.company_memberships, public.company_workspace_settings"));
  assert.ok(sql.includes("grant select on public.companies, public.company_memberships, public.company_workspace_settings to authenticated"));
  assert.ok(!/create policy[\\s\\S]*?for (insert|update|delete|all)/i.test(sql));
});

test("users can read their own membership only while account and company are active", () => {
  assert.ok(sql.includes("memberships_select_self"));
  assert.ok(sql.includes("user_id = (select auth.uid()) and private.has_active_company_membership(company_id)"));
  assert.ok(sql.includes("p.account_status = 'active'"));
  assert.ok(sql.includes("c.status = 'active'"));
});

test("owners and admins can read company memberships", () => {
  assert.ok(sql.includes("private.has_company_role(company_id, array['owner','admin']::text[])"));
});

test("managers can read subordinate memberships but not peer or higher roles", () => {
  assert.ok(sql.includes("private.has_company_role(company_id, array['manager']::text[])"));
  assert.ok(sql.includes("and role in ('team_leader', 'member')"));
});

test("membership role predicates are hardened security definer functions", () => {
  for (const fragment of [
    "security definer", "set search_path = ''", "set row_security = off",
    "m.user_id = (select auth.uid())", "m.status = 'active'",
    "m.role = any(coalesce(p_allowed_roles, array[]::text[]))",
    "revoke all on function private.has_company_role(uuid, text[]) from public, anon, authenticated",
    "grant execute on function private.has_company_role(uuid, text[]) to authenticated",
  ]) assert.ok(sql.toLowerCase().includes(fragment.toLowerCase()), `missing security contract: ${fragment}`);
});
