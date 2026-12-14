import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const teams = readFileSync(new URL("../supabase/drafts/20261207_company_teams_foundation.sql.draft", import.meta.url), "utf8");
const memberships = readFileSync(new URL("../supabase/drafts/20261205_workspace_membership_foundation.sql.draft", import.meta.url), "utf8");

test("company teams schema is an unapplied transactional draft", () => {
  assert.match(teams, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(teams, /\bbegin;/i);
  assert.match(teams.trimEnd(), /commit;$/i);
  assert.match(teams, /20261205_workspace_membership_foundation/i);
});

test("teams and assignments are isolated by company composite foreign keys", () => {
  assert.match(teams, /unique \(company_id, id\)/i);
  assert.match(teams, /foreign key \(company_id, team_id\)[\s\S]*references public\.company_teams\(company_id, id\)/i);
  assert.match(teams, /foreign key \(company_id, user_id, company_role\)[\s\S]*references public\.company_memberships\(company_id, user_id, role\)/i);
  assert.match(memberships, /unique \(company_id, user_id, role\)/i);
  assert.match(teams, /check \(company_role = team_role\)/i);
});

test("team names are case- and whitespace-insensitively unique using a valid expression index", () => {
  assert.match(teams, /create unique index if not exists company_teams_company_name_uidx\s+on public\.company_teams \(company_id, lower\(btrim\(name\)\)\)/i);
  assert.doesNotMatch(teams, /constraint\s+company_teams_company_name_key\s+unique\s*\([^)]*lower\s*\(/i);
});

test("team assignments prevent duplicate members and multiple active leaders per team", () => {
  assert.match(teams, /unique \(company_id, team_id, user_id\)/i);
  assert.match(teams, /where team_role = 'team_leader' and status = 'active'/i);
  assert.match(teams, /status in \('active','suspended','left'\)/i);
});

test("new team resources fail closed until explicit RLS policies are designed", () => {
  assert.match(teams, /alter table public\.company_teams enable row level security/i);
  assert.match(teams, /alter table public\.company_team_memberships enable row level security/i);
  assert.doesNotMatch(teams, /create policy/i);
  assert.doesNotMatch(teams, /drop\s+(table|column|constraint|policy)|truncate\s+|delete\s+from|disable\s+row\s+level\s+security/i);
});
