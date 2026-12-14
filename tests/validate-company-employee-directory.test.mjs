import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/company-employee-directory/index.ts", import.meta.url), "utf8");

test("company directory paginates all eligible memberships instead of imposing a 500-member ceiling", () => {
  assert.match(source, /async function fetchAllCompanyDirectoryMemberships/);
  assert.match(source, /for \(let offset = 0; ; offset \+= 500\)/);
  assert.match(source, /\.range\(offset, offset \+ 499\)/);
  assert.match(source, /if \(page\.length < 500\) break/);
  assert.doesNotMatch(source, /\.limit\(500\)/);
});

test("every directory page is constrained to the authenticated selected company and opted-in active members", () => {
  assert.match(source, /\.eq\("company_id", companyId\)[\s\S]*?\.eq\("status", "active"\)[\s\S]*?\.eq\("employee_directory_consent", true\)/);
  assert.match(source, /fetchAllCompanyDirectoryMemberships\(admin, resolution\.actor\.companyId\)/);
  assert.match(source, /resolveTenantActor\(admin, authData\.user\.id, requestedCompanyId\)/);
});

test("directory profile projection is limited to active identities belonging to the selected memberships", () => {
  assert.match(source, /\.in\("id", batch\)[\s\S]*?\.eq\("active", true\)[\s\S]*?\.eq\("account_status", "active"\)/);
  assert.match(source, /fetchActiveDirectoryProfiles\(admin, userIds\)/);
  assert.match(source, /fetchActiveDirectoryProfiles\(admin, userIds\)/);
  assert.match(source, /for \(let offset = 0; offset < userIds\.length; offset \+= 500\)/);
  assert.match(source, /buildCompanyDirectory\(/);
  assert.match(source, /if \(companyResult\.error \|\| membershipResult\.error\)/);
});

test("endpoint remains disabled until tenant cutover is explicitly enabled", () => {
  assert.match(source, /Deno\.env\.get\("TENANT_COMPANY_DIRECTORY_ENABLED"\) !== "true"/);
  assert.match(source, /code: "COMPANY_DIRECTORY_NOT_ENABLED"/);
  assert.ok(source.indexOf("TENANT_COMPANY_DIRECTORY_ENABLED") < source.indexOf("createClient("));
});
