import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/global-user-discovery/index.ts", import.meta.url), "utf8");

test("global discovery requires a valid Supabase Auth identity and active account", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /select\("id, active, account_status"\)/);
  assert.match(source, /viewer\?\.active !== true \|\| viewer\?\.account_status !== "active"/);
});

test("search requires normalized 3-80 character input and opts-in profiles", () => {
  assert.match(source, /normalizeDiscoveryQuery\(rawQuery\)/);
  assert.match(source, /\.eq\("discoverable", true\)/);
  assert.match(source, /\.eq\("active", true\)/);
  assert.equal((source.match(/\.eq\("active", true\)/g) ?? []).length, 2);
  assert.match(source, /\.eq\("account_status", "active"\)/);
  assert.match(source, /\.ilike\("username", pattern\)/);
  assert.match(source, /\.ilike\("full_name", pattern\)/);
});

test("privacy policy receives the authenticated viewer account status from the database", () => {
  assert.match(source, /accountStatus: viewer\.account_status/);
  assert.doesNotMatch(source, /userId: authData\.user\.id,\s*status: "active"/);
});

test("both directions of global blocks are excluded before public cards are returned", () => {
  assert.match(source, /fetchAllBlockEdges\(admin, "blocker_id", authData\.user\.id\)/);
  assert.match(source, /fetchAllBlockEdges\(admin, "blocked_id", authData\.user\.id\)/);
  assert.match(source, /\.eq\(column, userId\)/);
  assert.match(source, /\.range\(offset, offset \+ 499\)/);
  assert.match(source, /filterDiscoverableProfiles\(/);
});

test("search response exposes only the explicit public-card projection", () => {
  assert.match(source, /filterDiscoverableProfiles\(\[\.\.\.candidates\.values\(\)\]/);
  assert.match(source, /slice\(0, 25\)/);
  assert.match(source, /"Cache-Control": "no-store"/);
  assert.doesNotMatch(source, /select\([^\n]*(email|phone|employee_code|password|auth_email)/i);
});

test("endpoint remains disabled until tenant cutover is explicitly enabled", () => {
  assert.match(source, /Deno\.env\.get\("TENANT_GLOBAL_DISCOVERY_ENABLED"\) !== "true"/);
  assert.match(source, /code: "GLOBAL_DISCOVERY_NOT_ENABLED"/);
  assert.ok(source.indexOf("TENANT_GLOBAL_DISCOVERY_ENABLED") < source.indexOf("createClient("));
  assert.equal((source.match(/\.eq\("active", true\)/g) ?? []).length, 2);
  assert.match(source, /\.eq\("active", true\)[\s\S]*?\.ilike\("full_name", pattern\)/);
});

test("rejects oversized request bodies before parsing JSON", () => {
  assert.match(source, /readLimitedRequestBody\(req, MAX_REQUEST_BODY_BYTES\)/);
  assert.match(source, /MAX_REQUEST_BODY_BYTES = 4096/);
  assert.match(source, /rawBody === null/);
  assert.match(source, /REQUEST_BODY_TOO_LARGE/);
  assert.match(source, /return respond\(\{ code: "REQUEST_BODY_TOO_LARGE"[\s\S]*?\}, 413\)/);
  assert.doesNotMatch(source, /await req\.json\(\)/);
});
