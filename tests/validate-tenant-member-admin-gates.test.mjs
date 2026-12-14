import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const endpoints = [
  ["employee creation", "../supabase/functions/admin-create-employee/index.ts"],
  ["employee password reset", "../supabase/functions/admin-reset-employee-password/index.ts"],
];

for (const [label, relativePath] of endpoints) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");

  test(`${label} remains disabled until tenant member administration is explicitly enabled`, () => {
    assert.match(source, /TENANT_MEMBER_ADMIN_ENABLED/);
    assert.match(source, /!== "true"/);
    assert.match(source, /MEMBER_ADMINISTRATION_NOT_ENABLED/);
  });

  test(`${label} feature gate runs before body parsing and privileged client setup`, () => {
    const gate = source.indexOf('Deno.env.get("TENANT_MEMBER_ADMIN_ENABLED")');
    const parseBody = source.indexOf("readLimitedRequestBody(req, 8192)");
    const serviceClient = source.indexOf("createClient(url, serviceKey");
    const authClient = source.indexOf("createClient(url, anonKey");
    assert.ok(gate >= 0);
    assert.ok(parseBody > gate, "request body must not be processed before the gate");
    assert.ok(serviceClient > gate, "service-role client must not be created before the gate");
    assert.ok(authClient > gate, "Auth client must not be created before the gate");
  });
}
