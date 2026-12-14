import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/admin-update-company-member/index.ts", import.meta.url), "utf8");

test("company member update authenticates and resolves the selected company from trusted membership", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /resolveTenantActor\(/);
  assert.match(source, /requireTenantRole\(actor, \["owner", "admin"\]\)/);
});

test("company member update is scoped to a member in the actor's company", () => {
  assert.match(source, /\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("user_id", employee_id\)/);
  assert.match(source, /target\.role !== "member"/);
  assert.match(source, /actor\.userId === employee_id/);
});

test("company membership suspension does not mutate global identity state", () => {
  assert.match(source, /from\("profiles"\)[\s\S]*select\("id, account_status, active"\)/);
  assert.match(source, /targetProfile\.account_status !== "active"/);
  assert.match(source, /from\("company_memberships"\)[\s\S]*update\(\{[\s\S]*status: active \? "active" : "suspended"/);
  const profileLookup = source.match(/from\("profiles"\)[\s\S]*?\.maybeSingle\(\)/)?.[0] ?? "";
  assert.ok(profileLookup, "global profile lookup must remain read-only and explicit");
  assert.doesNotMatch(profileLookup, /\.update\(/);
  assert.match(source, /from\("company_memberships"\)[\s\S]*?\.update\(/);
});

test("company member update fails closed on lookup and write errors", () => {
  assert.match(source, /Unable to verify employee membership/);
  assert.match(source, /Unable to verify employee account status/);
  assert.match(source, /Unable to save employee membership details/);
  assert.match(source, /\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("user_id", employee_id\)[\s\S]*?\.eq\("status", target\.status\)/);
});
test("company member writes remain disabled until the tenant migration is explicitly enabled", () => {
  assert.match(source, /TENANT_MEMBER_MANAGEMENT_ENABLED/);
  assert.match(source, /!== "true"/);
  assert.match(source, /MEMBER_MANAGEMENT_NOT_ENABLED/);
  assert.match(source, /Company member management is not enabled yet/);
});
test("member-management feature gate executes before parsing input or creating privileged clients", () => {
  const gate = source.indexOf('Deno.env.get("TENANT_MEMBER_MANAGEMENT_ENABLED")');
  const parseBody = source.indexOf("readLimitedRequestBody(req, 8192)");
  const serviceClient = source.indexOf("createClient(url, serviceKey");
  const authClient = source.indexOf("createClient(url, anonKey");
  assert.ok(gate >= 0);
  assert.ok(parseBody > gate, "request body must not be processed before the gate");
  assert.match(source, /REQUEST_TOO_LARGE/);
  assert.match(source, /JSON\.parse\(rawBody\)/);
  assert.ok(serviceClient > gate, "service-role client must not be created before the gate");
  assert.ok(authClient > gate, "Auth client must not be created before the gate");
});


test("employee profile update does not accept or mutate company role fields", () => {
  assert.match(source, /const \{ company_id, employee_id, display_name, job_title, active \} = body/);
  assert.doesNotMatch(source, /\brole\s*:/);
  assert.doesNotMatch(source, /\.update\(\{[^}]*\brole\s*:/);
  assert.match(source, /target\.role !== "member"/);
});

test("member writes bind explicit workspace, recheck actor and condition on exact target role and revision", () => {
  assert.match(source, /typeof company_id !== "string" \|\|/);
  const recheck = source.indexOf("const currentActor = await resolveTenantActor");
  const write = source.indexOf("const { data: updated, error: updateError }");
  assert.ok(recheck > 0 && write > recheck);
  assert.match(source.slice(recheck, write), /requireTenantRole\(currentActor.actor, \["owner", "admin"\]\)/);
  assert.match(source.slice(write), /\.eq\("role", "member"\)[\s\S]*?\.eq\("updated_at", target.updated_at\)/);
});
