import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261207_company_teams_rls.sql.draft", import.meta.url), "utf8");

test("team RLS draft is unapplied and transactional", () => {
  assert.ok(sql.includes("DRAFT ONLY — NOT APPLIED"));
  assert.ok(sql.toLowerCase().includes("begin;"));
  assert.ok(sql.trimEnd().toLowerCase().endsWith("commit;"));
});

test("authenticated users receive read-only grants on team resources", () => {
  assert.ok(sql.includes("revoke all on public.company_teams, public.company_team_memberships"));
  assert.ok(sql.includes("from public, anon, authenticated;"));
  assert.ok(sql.includes("grant select on public.company_teams, public.company_team_memberships"));
  assert.ok(!/grant (insert|update|delete|all) on public\\.company_(teams|team_memberships)/i.test(sql));
});

test("team RLS predicates require an active same-company session", () => {
  assert.ok(sql.includes("private.has_active_company_membership(p_company_id)"));
  assert.ok(sql.includes("create policy company_teams_select_visible_teams"));
  assert.ok(sql.includes("create policy company_team_memberships_select_visible_assignments"));
  assert.ok(sql.includes("private.can_view_company_team(company_id, id)"));
  assert.ok(sql.includes("private.can_view_company_team_membership(company_id, team_id, user_id)"));
});

test("team RLS has no browser-side write policies", () => {
  assert.ok(!/for (insert|update|delete|all)/i.test(sql));
  assert.ok(sql.includes("All mutations remain server-only"));
});

test("the shared membership predicate is safe for use inside RLS policies", () => {
  const workspaceRls = readFileSync(
    new URL("../supabase/drafts/20261205_workspace_membership_rls.sql.draft", import.meta.url),
    "utf8",
  );
  const start = workspaceRls.indexOf(
    "create or replace function private.has_active_company_membership(p_company_id uuid)",
  );
  const end = workspaceRls.indexOf("$function$;", start);
  assert.notEqual(start, -1, "shared active-membership helper must exist before team RLS uses it");
  assert.notEqual(end, -1, "shared membership helper must have a complete function body");
  const helper = workspaceRls.slice(start, end);
  for (const clause of [
    "language sql", "stable", "security definer", "set search_path = ''",
    "set row_security = off", "m.company_id = p_company_id",
    "m.user_id = (select auth.uid())", "m.status = 'active'",
    "p.account_status = 'active'", "c.status = 'active'",
  ]) {
    assert.ok(helper.toLowerCase().includes(clause.toLowerCase()), `membership helper missing: ${clause}`);
  }
  assert.ok(workspaceRls.includes("grant execute on function private.has_active_company_membership(uuid) to authenticated"));
  assert.ok(workspaceRls.includes("grant usage on schema private to authenticated"));
});

test("team reads are limited to company managers and members of that team", () => {
  for (const contract of [
    "create or replace function private.can_view_company_team(",
    "create or replace function private.can_view_company_team_membership(",
    "actor_membership.role in ('owner', 'admin', 'manager')",
    "actor_team.team_id = p_team_id",
    "actor_team.user_id = (select auth.uid())",
    "actor_membership.role = 'team_leader'",
    "actor_membership.user_id = actor_team.user_id",
    "p_target_user_id = (select auth.uid())",
    "target_membership.status = 'active'",
    "target_profile.account_status = 'active'",
    "target_team.status = 'active'",
    "set row_security = off",
    "grant execute on function private.can_view_company_team(uuid, uuid) to authenticated",
    "grant execute on function private.can_view_company_team_membership(uuid, uuid, uuid) to authenticated",
  ]) {
    assert.ok(sql.includes(contract), `least-privilege team visibility missing: ${contract}`);
  }
});

test("ordinary members see only their own assignment while team leaders see their roster", () => {
  const rosterPredicate = sql.slice(sql.indexOf("create or replace function private.can_view_company_team_membership("), sql.indexOf("$function$;", sql.indexOf("create or replace function private.can_view_company_team_membership(")));
  assert.ok(rosterPredicate.includes("p_target_user_id = (select auth.uid())"), "members must retain access to their own assignment");
  assert.ok(rosterPredicate.includes("actor_membership.role = 'team_leader'"), "roster access must require a team-leader membership");
  assert.ok(rosterPredicate.includes("actor_membership.user_id = actor_team.user_id"), "leader role must belong to the assigned actor");
});
