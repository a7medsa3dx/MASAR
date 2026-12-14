import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(
  new URL("../supabase/drafts/20261207_company_invitations_foundation.sql.draft", import.meta.url),
  "utf8",
);
const auth = readFileSync(
  new URL("../supabase/functions/_shared/tenant-auth.ts", import.meta.url),
  "utf8",
);

test("company invitation schema is draft-only and has no browser access", () => {
  assert.ok(sql.includes("DRAFT ONLY"));
  assert.ok(sql.toLowerCase().includes("begin;"));
  assert.ok(sql.trimEnd().toLowerCase().endsWith("commit;"));
  assert.ok(sql.includes("alter table public.company_invitations enable row level security"));
  assert.ok(sql.includes("revoke all on public.company_invitations from public, anon, authenticated"));
  assert.ok(!sql.toLowerCase().includes("create policy"));
});

test("invitation records are company-scoped and have one pending invite per email", () => {
  assert.ok(sql.includes("company_id uuid not null references public.companies"));
  assert.ok(sql.includes("company_invitations_one_pending_email_uidx"));
  assert.ok(sql.includes("company_id, email"));
  assert.ok(sql.includes("where status = 'pending'"));
  assert.ok(sql.includes("foreign key (company_id, team_id)"));
  assert.ok(sql.includes("references public.company_teams(company_id, id)"));
  assert.ok(sql.includes("expires_at timestamptz not null"));
  assert.ok(sql.includes("token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$')"));
});

test("invitation schema excludes owner and platform super admin roles", () => {
  assert.ok(sql.includes("invited_role in ('admin','manager','team_leader','member')"));
  assert.ok(sql.includes("invited_role <> 'team_leader' or team_id is not null"));
  assert.ok(sql.includes("status in ('pending','accepted','revoked','expired')"));
});

test("server-side invitation authorization is least privilege", () => {
  assert.ok(auth.includes("export function canInviteCompanyMember"));
  assert.ok(auth.includes('actor.role === "owner"'));
  assert.ok(auth.includes('actor.role === "admin"'));
  assert.ok(auth.includes('actor.role === "manager"'));
  assert.ok(auth.includes("actorTeamIds.includes(invitedTeamId)"));
});
