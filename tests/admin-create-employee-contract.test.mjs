import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../supabase/functions/admin-create-employee/index.ts", import.meta.url),
  "utf8",
);

test("employee creation is fail-closed behind the tenant member-admin feature gate", () => {
  assert.match(source, /Deno\.env\.get\("TENANT_MEMBER_ADMIN_ENABLED"\)\s*!==\s*"true"/);
  assert.match(source, /MEMBER_ADMINISTRATION_NOT_ENABLED/);
});

test("employee creation trusts authenticated identity and resolves selected company membership server-side", () => {
  assert.match(source, /authClient\.auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /resolveTenantActor\(\s*admin,\s*authData\.user\.id,\s*typeof company_id === "string" \? company_id : null/s);
  assert.match(source, /requireTenantRole\(actor,\s*\["owner",\s*"admin"\]\)/);
  assert.match(source, /actor\.companyId/);
});

test("employee creation validates global username uniqueness and current legacy employee-code compatibility", () => {
  assert.match(source, /\.from\("profiles"\)\.select\("id"\)\.eq\("username",\s*username\)/);
  assert.match(source, /\.from\("company_memberships"\)[\s\S]*?\.eq\("company_id",\s*actor\.companyId\)[\s\S]*?\.eq\("employee_code",\s*employee_code\)/);
  assert.match(source, /existingGlobalCode/);
  assert.match(source, /Keep the legacy global profile-code check/);
});

test("profile and company membership creation are compensated on partial failure", () => {
  assert.match(source, /async function rollbackCreatedUser/);
  assert.match(source, /admin\.from\("profiles"\)\.delete\(\)\.eq\("id",\s*userId\)/);
  assert.match(source, /admin\.auth\.admin\.deleteUser\(userId\)/);
  assert.match(source, /if \(profileError\)\s*\{\s*const cleaned = await rollbackCreatedUser/s);
  assert.match(source, /if \(membershipError\)\s*\{\s*const cleaned = await rollbackCreatedUser/s);
});

test("new membership is bound to the server-resolved company and ordinary member role", () => {
  assert.match(source, /\.from\("company_memberships"\)\.insert\(\{\s*company_id:\s*actor\.companyId,\s*user_id:\s*created\.user\.id,/s);
  assert.match(source, /role:\s*"member",\s*status:\s*"active"/);
  assert.match(source, /company_id:\s*actor\.companyId/);
});
