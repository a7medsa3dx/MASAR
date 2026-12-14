import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/company-employee-directory/index.ts", import.meta.url), "utf8");

test("directory endpoint authenticates the bearer token with Supabase Auth", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /resolveTenantActor\(admin, authData\.user\.id, requestedCompanyId\)/);
});

test("directory reads only active memberships and profiles for the resolved company", () => {
  assert.match(source, /from\("company_memberships"\)[\s\S]*\.eq\("company_id", companyId\)[\s\S]*\.eq\("status", "active"\)[\s\S]*\.eq\("employee_directory_consent", true\)/);
  assert.match(source, /fetchAllCompanyDirectoryMemberships\(admin, resolution\.actor\.companyId\)/);
  assert.match(source, /\.range\(offset, offset \+ 499\)/);
  assert.match(source, /from\("profiles"\)[\s\S]*\.in\("id", batch\)[\s\S]*\.eq\("active", true\)[\s\S]*?\.eq\("account_status", "active"\)/);
  assert.match(source, /fetchActiveDirectoryProfiles\(admin, userIds\)/);
  assert.match(source, /for \(let offset = 0; offset < userIds\.length; offset \+= 500\)/);
  assert.match(source, /buildCompanyDirectory\(/);
});

test("directory response excludes private account and credential fields", () => {
  assert.match(source, /select\("id, username, full_name, avatar_url, active, account_status"\)/);
  assert.doesNotMatch(source, /select\([^\n]*(email|phone|password|auth_email)/i);
  assert.doesNotMatch(source, /serviceKey[^\n]*respond|respond[^\n]*serviceKey/);
});

test("directory endpoint is read-only and returns no-store responses", () => {
  assert.match(source, /"Cache-Control": "no-store"/);
  assert.doesNotMatch(source, /\.insert\(|\.update\(|\.delete\(/);
});
