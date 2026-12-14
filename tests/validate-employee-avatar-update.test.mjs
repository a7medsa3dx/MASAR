import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/employee-avatar-update/index.ts", import.meta.url), "utf8");

test("avatar updates authenticate the user and only mutate their own global profile", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /\.eq\("id", authData\.user\.id\)/);
  assert.match(source, /\.update\(\{ avatar_url: avatarUrl \}\)/);
});

test("avatar updates require an active global account", () => {
  assert.match(source, /profile\.active !== true/);
  assert.match(source, /profile\.account_status !== "active"/);
  assert.match(source, /ACCOUNT_INACTIVE/);
});

test("avatar URLs must belong to the authenticated user's company-media profile path", () => {
  assert.match(source, /company-media\/profiles\//);
  assert.match(source, /authData\.user\.id/);
  assert.match(source, /candidate\.protocol !== "https:"/);
  assert.match(source, /candidate\.origin !== expectedOrigin/);
  assert.match(source, /candidate\.search \|\| candidate\.hash/);
  assert.match(source, /\[a-z0-9\]\{1,10\}/);
  assert.match(source, /candidate\.pathname\.slice\(expectedPath\.length\)/);
});

test("avatar writes use no-store responses and fail closed on profile lookup errors", () => {
  assert.match(source, /"Cache-Control": "no-store"/);
  assert.match(source, /Unable to verify account status/);
  assert.match(source, /if \(!profile \|\| profile\.active !== true/);
});

test("endpoint remains disabled until tenant cutover is explicitly enabled", () => {
  assert.match(source, /Deno\.env\.get\("TENANT_PROFILE_AVATAR_ENABLED"\) !== "true"/);
  assert.match(source, /code: "PROFILE_AVATAR_NOT_ENABLED"/);
  assert.ok(source.indexOf("TENANT_PROFILE_AVATAR_ENABLED") < source.indexOf("createClient("));
});

const appSource = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("manager avatar upload uses the exact profile avatar path accepted by the endpoint", () => {
  assert.match(appSource, /options\.exactExtension === true \? path \+ '\.' \+ extByType\[f\.type\]/);
  assert.match(appSource, /upsert: options\.exactExtension === true/);
  assert.ok(appSource.includes("up('ownerAvatarFile', 'profiles/' + A.profile.id + '/avatar', { exactExtension: true })"));
});
