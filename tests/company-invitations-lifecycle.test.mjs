import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const endpoint = readFileSync(
  new URL("../supabase/functions/company-invitations/index.ts", import.meta.url), "utf8",
);
const sql = readFileSync(
  new URL("../supabase/drafts/20261207_accept_company_invitation.sql.draft", import.meta.url), "utf8",
);

test("invitation lifecycle endpoint is feature-gated and authenticates every request", () => {
  assert.match(endpoint, /TENANT_INVITATIONS_ENABLED/);
  assert.match(endpoint, /auth\.getUser/);
  assert.match(endpoint, /Cache-Control.*no-store/);
  assert.match(endpoint, /resolveTenantActor/);
});

test("invitation creation uses cryptographically random one-time token and stores only its SHA-256 hash", () => {
  assert.match(endpoint, /crypto\.getRandomValues/);
  assert.match(endpoint, /crypto\.subtle\.digest\("SHA-256"/);
  assert.match(endpoint, /token_hash: tokenHash/);
  assert.match(endpoint, /inviteUrl\.searchParams\.set\("token", rawToken\)/);
  assert.doesNotMatch(endpoint, /token: rawToken\s*,/);
});

test("acceptance requires verified signed-in email and delegates to atomic RPC", () => {
  assert.match(endpoint, /authData\.user\.email_confirmed_at/);
  assert.match(endpoint, /authData\.user\.email\?\.trim\(\)\.toLowerCase\(\)/);
  assert.match(endpoint, /admin\.rpc\("accept_company_invitation"/);
  assert.match(endpoint, /p_token_hash: tokenHash/);
  assert.match(endpoint, /p_user_id: authData\.user\.id/);
  assert.match(endpoint, /p_email: email/);
});

test("revocation is constrained to the actor's active company and pending invitations", () => {
  assert.match(endpoint, /\.eq\("company_id", actor\.companyId\)[\s\S]*\.eq\("id", invitationId\)/);
  assert.match(endpoint, /\.eq\("status", "pending"\)/);
  assert.match(endpoint, /INVITATION_REVOKE_FORBIDDEN/);
});

test("acceptance SQL is a service-role-only transactional one-time consume", () => {
  assert.match(sql, /DRAFT ONLY/i);
  assert.match(sql, /begin;[\s\S]*commit;/i);
  assert.match(sql, /where i\.token_hash = p_token_hash[\s\S]*for update/i);
  assert.match(sql, /v_invitation\.status <> 'pending'/);
  assert.match(sql, /v_invitation\.expires_at <= pg_catalog\.now\(\)/);
  assert.match(sql, /lower\(v_invitation\.email\) <> lower\(btrim\(p_email\)\)/);
  assert.match(sql, /p\.account_status = 'active'/);
  assert.match(sql, /insert into public\.company_memberships/);
  assert.match(sql, /insert into public\.company_team_memberships/);
  assert.match(sql, /set status = 'accepted'[\s\S]*accepted_user_id = p_user_id/);
  assert.match(sql, /revoke all on function public\.accept_company_invitation[\s\S]*from public, anon, authenticated/);
  assert.match(sql, /grant execute on function public\.accept_company_invitation[\s\S]*to service_role/);
});


test("expired pending invitations are closed before a replacement is issued", () => {
  assert.match(endpoint, /status: "expired"[\s\S]*\.eq\("company_id", actor\.companyId\)[\s\S]*\.eq\("email", email\)[\s\S]*\.eq\("status", "pending"\)[\s\S]*\.lt\("expires_at"/);
});

test("invitation acceptance revalidates the team is still active and same-company", () => {
  assert.match(sql, /if v_invitation\.team_id is not null then[\s\S]*from public\.company_teams t[\s\S]*t\.company_id = v_invitation\.company_id[\s\S]*t\.status = 'active'[\s\S]*for update[\s\S]*if not found then[\s\S]*Invitation team is no longer active/);
  assert.ok(sql.includes("p_token_hash !~ '^[0-9a-f]{64}$'"));
});

test("revocation reports success only when its conditional pending-to-revoked transition wins", () => {
  const revokeBlock = endpoint.slice(endpoint.indexOf('if (action === "revoke")'));
  assert.match(revokeBlock, /\.eq\("status", "pending"\)[\s\S]*\.select\("id, status"\)[\s\S]*\.maybeSingle\(\)/);
  assert.match(revokeBlock, /!revokedInvitation \|\| revokedInvitation\.status !== "revoked"/);
  assert.match(revokeBlock, /INVITATION_STATE_CHANGED[\s\S]*409/);
  assert.match(revokeBlock, /invitation_id: revokedInvitation\.id/);
});
