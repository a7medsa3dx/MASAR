import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/employee-directory-consent/index.ts", import.meta.url), "utf8");

test("consent endpoint authenticates and resolves the company from trusted membership", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /resolveTenantActor\(/);
  assert.match(source, /\.eq\("company_id", resolution\.actor\.companyId\)/);
  assert.match(source, /\.eq\("user_id", authData\.user\.id\)/);
});

test("employees can change only their own active membership consent", () => {
  assert.match(source, /employee_directory_consent: consent/);
  assert.match(source, /\.eq\("status", "active"\)/);
  assert.match(source, /typeof consent !== "boolean"/);
  assert.doesNotMatch(source, /body\?\.user_id|body\?\.employee_id/);
});

test("consent endpoint changes no global identity or unrelated employment fields", () => {
  assert.match(source, /\.update\(\{\s*employee_directory_consent: consent,\s*updated_at:/);
  assert.doesNotMatch(source, /\.update\(\{[^}]*\b(role|employee_code|account_status|username)\s*:/s);
  assert.match(source, /"Cache-Control": "no-store"/);
});


test("directory consent writes remain disabled until the tenant cutover is explicitly enabled", () => {
  assert.match(source, /TENANT_DIRECTORY_CONSENT_ENABLED/);
  assert.match(source, /TENANT_DIRECTORY_CONSENT_ENABLED"\) !== "true"/);
  assert.match(source, /DIRECTORY_CONSENT_NOT_ENABLED/);
  assert.ok(source.indexOf("TENANT_DIRECTORY_CONSENT_ENABLED") < source.indexOf("createClient("));
});
