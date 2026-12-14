import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/employee-account-update/index.ts", import.meta.url), "utf8");

test("tenant username updates are disabled until the identity cutover is explicitly enabled", () => {
  assert.ok(source.includes('Deno.env.get("TENANT_USERNAME_UPDATE_ENABLED") !== "true"'));
  assert.ok(source.includes('code: "USERNAME_UPDATE_NOT_ENABLED"'));
  const gate = source.indexOf('Deno.env.get("TENANT_USERNAME_UPDATE_ENABLED")');
  const boundedReader = source.indexOf("readLimitedRequestBody(req, 8192)");
  assert.ok(gate > source.indexOf('req.method !== "POST"'));
  assert.ok(boundedReader > gate, "feature gate must run before request body parsing");
  assert.ok(!source.includes("await req.json()"), "unbounded JSON parsing must not be reintroduced");
  assert.ok(gate < source.indexOf("createClient("));
});

test("username collision lookup remains global across companies", () => {
  assert.ok(source.includes('.eq("username", username)'));
  assert.ok(!source.includes('.eq("company_id"'), "username uniqueness must not be tenant-scoped");
  assert.ok(source.includes('.update({ username })'));
  assert.ok(source.includes('.eq("id", authData.user.id)'));
});
