import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/employee-login/index.ts", import.meta.url), "utf8");

test("employee login bounds and validates JSON before privileged profile lookup", () => {
  assert.match(source, /readLimitedRequestBody\(req, 4096\)/);
  assert.match(source, /REQUEST_TOO_LARGE/);
  assert.match(source, /}, 413\)/);
  assert.match(source, /JSON\.parse\(rawBody\)/);
  assert.match(source, /Array\.isArray\(parsed\)/);
  assert.match(source, /Invalid login request/);
  assert.doesNotMatch(source, /req\.json\(\)/);
  assert.ok(source.indexOf("readLimitedRequestBody(req, 4096)") < source.indexOf('from("profiles")'));
});

test("employee login rejects globally suspended accounts before password sign-in", () => {
  assert.match(source, /profile\.active !== true \|\| profile\.account_status !== "active"/);
  assert.ok(source.indexOf("profile.account_status !== \"active\"") < source.indexOf("signInWithPassword"));
});

test("tenant membership enforcement remains disabled by default pending frontend and schema cutover", () => {
  assert.match(source, /TENANT_COMPANY_MEMBERSHIPS_ENFORCED/);
  assert.match(source, /=== "true"/);
  assert.match(source, /resolveTenantActor\(admin, profile\.id\)/);
});
