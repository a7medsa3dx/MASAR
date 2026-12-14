import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const profileRls = readFileSync(new URL("../supabase/drafts/20261206_profiles_tenant_rls.sql.draft", import.meta.url), "utf8");
const memberUpdate = readFileSync(new URL("../supabase/functions/admin-update-company-member/index.ts", import.meta.url), "utf8");

const profileCalls = [...html.matchAll(/\.from\(\s*["']profiles["']\s*\)/g)];
const profileWrites = [...html.matchAll(/\.from\(\s*["']profiles["']\s*\)\s*\.(insert|upsert|update|delete)\b/g)];

test("legacy frontend profile access remains explicitly inventoried before identity cutover", () => {
  assert.equal(profileCalls.length, 20, "profile callsite count changed; re-audit every global identity access");
  assert.equal(profileWrites.length, 1, "profile write inventory changed; review server-side replacement before cutover");
  assert.equal(profileWrites[0]?.[1], "update");
  assert.equal((html.match(/company_id/g) || []).length, 3, "only gated account administration requests may pass selected-company scope before the broader frontend cutover");
  const passwordResetCall = html.split("admin-reset-employee-password")[1]?.slice(0, 1800) || "";
  assert.match(passwordResetCall, /company_id: companyId/);
});

test("global discovery and privacy controls are not enabled through direct legacy profile queries", () => {
  assert.doesNotMatch(html, /functions\.invoke\(\s*["']global-user-discovery["']/);
  assert.doesNotMatch(html, /functions\.invoke\(\s*["']profile-privacy-settings["']/);
  assert.match(profileRls, /revoke insert, update, delete on public\.profiles from public, anon, authenticated/i);
  assert.match(profileRls, /No direct client writes are allowed/i);
  assert.match(profileRls, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
});


test("legacy employee profile editing has a tenant-authorized server replacement ready for frontend wiring", () => {
  assert.match(memberUpdate, /resolveTenantActor/);
  assert.match(memberUpdate, /requireTenantRole\(actor, \["owner", "admin"\]\)/);
  assert.match(memberUpdate, /\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("user_id", employee_id\)/);
  assert.match(memberUpdate, /from\("company_memberships"\)[\s\S]*?\.update\(/);
  assert.match(memberUpdate, /actor\.userId === employee_id/);
  assert.doesNotMatch(memberUpdate, /from\("profiles"\)\s*\.update\(/);
});
