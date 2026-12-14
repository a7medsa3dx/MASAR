import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const endpoints = [
  "../supabase/functions/admin-create-employee/index.ts",
  "../supabase/functions/admin-reset-employee-password/index.ts",
  "../supabase/functions/employee-account-update/index.ts",
  "../supabase/functions/admin-update-company-member/index.ts",
].map((path) => readFileSync(new URL(path, import.meta.url), "utf8"));

test("employee creation, password reset, and username update bound request bodies", () => {
  for (const source of endpoints) {
    assert.match(source, /readLimitedRequestBody\(req, 8192\)/);
    assert.match(source, /REQUEST_TOO_LARGE/);
    assert.match(source, /}, 413\)/);
    assert.match(source, /JSON\.parse\(rawBody\)/);
    assert.match(source, /Array\.isArray\(parsed\)/);
    assert.match(source, /Invalid|غير صالحة/);
    assert.match(source, /\.\.\/_shared\/read-limited-request-body\.mjs/);
    assert.doesNotMatch(source, /req\.json\(\)/);
  }
});

test("oversized bodies are rejected before privileged database client creation", () => {
  for (const source of endpoints) {
    const bodyRead = source.indexOf("readLimitedRequestBody(req, 8192)");
    const adminClient = source.indexOf("createClient(url, serviceKey");
    assert.ok(bodyRead >= 0 && adminClient > bodyRead);
    assert.ok(source.indexOf("REQUEST_TOO_LARGE") < adminClient);
  }
});
