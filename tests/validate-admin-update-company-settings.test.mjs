import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/admin-update-company-settings/index.ts", import.meta.url), "utf8");

test("company settings writes are disabled until tenant settings migration is enabled", () => {
  assert.match(source, /TENANT_COMPANY_SETTINGS_ENABLED/);
  assert.match(source, /!== "true"/);
  assert.match(source, /COMPANY_SETTINGS_NOT_ENABLED/);
});

test("company settings feature gate runs before parsing input or creating privileged clients", () => {
  const gate = source.indexOf('Deno.env.get("TENANT_COMPANY_SETTINGS_ENABLED")');
  const parseBody = source.indexOf("readLimitedRequestBody(req, 16384)");
  const serviceClient = source.indexOf("createClient(url, serviceKey");
  const authClient = source.indexOf("createClient(url, anonKey");
  assert.ok(gate >= 0);
  assert.ok(parseBody > gate, "request body must not be processed before the gate");
  assert.ok(serviceClient > gate, "service-role client must not be created before the gate");
  assert.ok(authClient > gate, "Auth client must not be created before the gate");
});

test("company settings writes remain owner/admin-only and tenant scoped", () => {
  assert.match(source, /requireTenantRole\(resolution\.actor, \["owner", "admin"\]\)/);
  assert.match(source, /\.eq\("company_id", resolution\.actor\.companyId\)/);
});
