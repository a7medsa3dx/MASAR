import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readLimitedRequestBody } from "../platform/read-limited-request-body.mjs";
import {
  getPlatformOversightNextCursor,
  parsePlatformOversightCursor,
  PLATFORM_OVERSIGHT_PAGE_SIZE,
} from "../platform/platform-oversight-pagination.mjs";

const migration = readFileSync(
  new URL("../supabase/drafts/20261208_platform_admins.sql.draft", import.meta.url),
  "utf8",
);
const endpoint = readFileSync(
  new URL("../supabase/functions/platform-oversight/index.ts", import.meta.url),
  "utf8",
);

test("platform admin identity is a separate draft-only registry, not a tenant role", () => {
  assert.match(migration, /DRAFT ONLY/i);
  assert.match(migration, /create table if not exists public\.platform_admins/i);
  assert.match(migration, /references public\.profiles\(id\)/i);
  assert.doesNotMatch(migration, /company_memberships/i);
  assert.match(migration, /status in \('active', 'suspended'\)/i);
});

test("platform admin registry is inaccessible to browser roles", () => {
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on public\.platform_admins from public, anon, authenticated/i);
  assert.match(migration, /grant select on public\.platform_admins to service_role/i);
});

test("oversight endpoint verifies the authenticated identity against the protected registry", () => {
  assert.match(endpoint, /PLATFORM_OVERSIGHT_ENABLED/);
  assert.match(endpoint, /auth\.getUser/);
  assert.match(endpoint, /from\("platform_admins"\)/);
  assert.match(endpoint, /\.eq\("user_id", authData\.user\.id\)/);
  assert.match(endpoint, /\.eq\("status", "active"\)/);
  assert.doesNotMatch(endpoint, /authData\.user\.(app_metadata|user_metadata)/);
  assert.doesNotMatch(endpoint, /body\??\.platform_role|body\??\.role/);
});

test("platform oversight cursor parser validates stable keyset boundaries", () => {
  assert.deepEqual(parsePlatformOversightCursor({}), { ok: true, cursor: null });
  assert.deepEqual(parsePlatformOversightCursor({ cursor: null }), { ok: true, cursor: null });
  const cursor = { created_at: "2026-12-08T12:30:45.123Z", id: "123e4567-e89b-12d3-a456-426614174000" };
  assert.deepEqual(parsePlatformOversightCursor({ cursor }), { ok: true, cursor });
  const postgresCursor = { created_at: "2026-12-08T12:30:45.123+00:00", id: cursor.id };
  assert.deepEqual(parsePlatformOversightCursor({ cursor: postgresCursor }), { ok: true, cursor: postgresCursor });
  assert.deepEqual(parsePlatformOversightCursor({ cursor: { ...cursor, id: cursor.id.toUpperCase() } }), { ok: true, cursor });
  for (const body of [null, [], "cursor", 2, { offset: 0 }, { cursor: [] },
    { cursor: { created_at: cursor.created_at } },
    { cursor: { created_at: cursor.created_at, id: "not-a-uuid" } },
    { cursor: { created_at: "not-a-date", id: cursor.id } },
    { cursor: { created_at: "2026-02-31T12:30:45Z", id: cursor.id } },
    { cursor: { created_at: "2026-13-08T12:30:45Z", id: cursor.id } },
    { cursor: { created_at: "2026-12-08T25:30:45Z", id: cursor.id } },
    { cursor: { created_at: "2026-12-08T12:30:45+99:00", id: cursor.id } },
    { cursor: { created_at: "2026-12-08T12:30:45Z", id: cursor.id, extra: true } }]) {
    assert.equal(parsePlatformOversightCursor(body).ok, false);
  }
  assert.equal(PLATFORM_OVERSIGHT_PAGE_SIZE, 100);
});

test("platform oversight next cursor is emitted only for a full page", () => {
  const lastCompany = { created_at: "2026-12-08T12:30:45.123Z", id: "123e4567-e89b-12d3-a456-426614174000" };
  assert.deepEqual(getPlatformOversightNextCursor(lastCompany, 100), lastCompany);
  assert.equal(getPlatformOversightNextCursor(lastCompany, 99), null);
  assert.equal(getPlatformOversightNextCursor(null, 100), null);
  assert.equal(getPlatformOversightNextCursor(lastCompany, 0), null);
});

test("oversight feature gate runs before request body parsing", () => {
  const gateIndex = endpoint.indexOf('if (Deno.env.get("PLATFORM_OVERSIGHT_ENABLED") !== "true")');
  const authIndex = endpoint.indexOf("auth.getUser");
  const profileIndex = endpoint.indexOf('.from("profiles")');
  const platformAdminIndex = endpoint.indexOf('.from("platform_admins")');
  const bodyIndex = endpoint.indexOf("readLimitedRequestBody(req, MAX_REQUEST_BODY_BYTES)");
  assert.notEqual(gateIndex, -1);
  assert.notEqual(authIndex, -1);
  assert.notEqual(profileIndex, -1);
  assert.notEqual(platformAdminIndex, -1);
  assert.notEqual(bodyIndex, -1);
  assert.ok(gateIndex < authIndex, "disabled endpoint should reject before authentication work");
  assert.ok(authIndex < profileIndex, "identity must be authenticated before profile lookup");
  assert.ok(profileIndex < platformAdminIndex, "global account status must be checked before platform role");
  assert.ok(platformAdminIndex < bodyIndex, "non-admin users must be rejected before reading input");
});

test("oversight endpoint rejects oversized request bodies before JSON parsing", () => {
  assert.match(endpoint, /MAX_REQUEST_BODY_BYTES = 4_096/);
  assert.match(endpoint, /readLimitedRequestBody\(req, MAX_REQUEST_BODY_BYTES\)/);
  assert.match(endpoint, /REQUEST_TOO_LARGE/);
  assert.match(endpoint, /}, 413\)/);
  assert.ok(endpoint.indexOf("REQUEST_TOO_LARGE") < endpoint.indexOf("JSON.parse(bodyText)"));
});

test("limited request reader stops consuming as soon as the byte limit is exceeded", async () => {
  const exact = new Request("https://example.test", { method: "POST", body: "1234" });
  assert.equal(await readLimitedRequestBody(exact, 4), "1234");

  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("1234"));
      controller.enqueue(new TextEncoder().encode("5"));
    },
    cancel() {
      cancelled = true;
    },
  });
  const oversized = new Request("https://example.test", { method: "POST", body: stream, duplex: "half" });
  assert.equal(await readLimitedRequestBody(oversized, 4), null);
  assert.equal(cancelled, true);
});

test("oversight response is limited to company metadata and coarse aggregates", () => {
  assert.match(endpoint, /from\("companies"\)[\s\S]*select\("id, name, slug, status, created_at"\)/);
  assert.match(endpoint, /active_member_count/);
  assert.match(endpoint, /active_team_count/);
  assert.match(endpoint, /\.range\(0, pageSize - 1\)/);
  assert.match(endpoint, /companiesQuery\.or\([\s\S]*created_at\.lt\./);
  assert.match(endpoint, /created_at\.eq\.[\s\S]*id\.gt\./);
  assert.match(endpoint, /const pageSize = PAGE_SIZE/);
  assert.match(endpoint, /page\.slice\(start, start \+ 20\)/);
  assert.match(endpoint, /next_cursor: getPlatformOversightNextCursor\(page\.at\(-1\), page\.length\)/);
  assert.match(endpoint, /parsePlatformOversightCursor\(body\)/);
  assert.match(endpoint, /const PAGE_SIZE = PLATFORM_OVERSIGHT_PAGE_SIZE/);
  assert.match(endpoint, /PLATFORM_OVERSIGHT_PAGE_SIZE/);
  assert.doesNotMatch(endpoint, /Promise\.all\(registry\.map/);
  assert.doesNotMatch(endpoint, /\.limit\(500\)/);
  assert.doesNotMatch(endpoint, /select\("\*"/);
  assert.doesNotMatch(endpoint, /full_name|employee_code|sales_total|attendance|messages|storage\.from/);
  assert.match(endpoint, /Cache-Control": "no-store"/);
});
