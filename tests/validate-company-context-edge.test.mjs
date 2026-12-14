import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/company-context/index.ts", import.meta.url), "utf8");

test("company context verifies the bearer token through Supabase Auth", () => {
  assert.match(source, /Authorization/);
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
});

test("company context loads account, memberships and company state from the database", () => {
  assert.match(source, /\.from\(["']profiles["']\)[\s\S]*?\.select\(["']active, account_status["']\)/);
  assert.match(source, /\.from\(["']company_memberships["']\)[\s\S]*?\.eq\(["']user_id["'],\s*authData\.user\.id\)/);
  assert.match(source, /\.from\(["']companies["']\)[\s\S]*?\.eq\(["']status["'],\s*["']active["']\)/);
  assert.match(source, /resolveTenantActor\(admin, authData\.user\.id, companyId\)/);
  assert.match(source, /profile\?\.active !== true \|\| profile\?\.account_status !== "active"/);
  assert.match(source, /display_name:\s*membership\.display_name/);
  assert.match(source, /job_title:\s*membership\.job_title/);
});

test("company context returns settings only for the selected active company", () => {
  assert.match(source, /\.from\(["']company_workspace_settings["']\)/);
  assert.match(source, /\.eq\(["']company_id["'],\s*resolution\.actor\.companyId\)/);
  assert.match(source, /company_settings:\s*workspaceSettings/);
  assert.match(source, /COMPANY_SETTINGS_NOT_READY/);
});

test("multiple memberships require explicit company selection and unauthorized IDs are denied", () => {
  assert.match(source, /availableCompanies\.length > 1/);
  assert.match(source, /COMPANY_SELECTION_REQUIRED/);
  assert.match(source, /COMPANY_ACCESS_DENIED/);
  assert.doesNotMatch(source, /body\.(role|account_status|membership_status)/);
});

test("company context bounds and parses request input before privileged database reads", () => {
  assert.match(source, /readLimitedRequestBody\(req, 4096\)/);
  assert.match(source, /REQUEST_TOO_LARGE/);
  assert.ok(source.includes('return respond({ code: "REQUEST_TOO_LARGE", error: "Request body is too large." }, 413);'));
  assert.ok(source.indexOf("readLimitedRequestBody(req, 4096)") < source.indexOf('.from("profiles")'));
  assert.doesNotMatch(source, /req\.json\(\)/);
});

test("company context responses do not expose service secrets and are not cacheable", () => {
  assert.match(source, /Cache-Control["']:\s*["']no-store["']/);
  assert.doesNotMatch(source, /JSON\.stringify\(\{[^}]*serviceKey/i);
  assert.doesNotMatch(source, /SUPABASE_SERVICE_ROLE_KEY[^\n]*return/);
});

test("company context rejects ambiguous duplicate active memberships for one company", () => {
  assert.match(source, /new Set\(membershipCompanyIds\)\.size !== membershipCompanyIds\.length/);
  assert.match(source, /COMPANY_MEMBERSHIP_CONFLICT/);
  assert.match(source, /administrator review/);
});
