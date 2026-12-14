import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261205_stable_auth_email.sql.draft", import.meta.url), "utf8");

test("stable Auth email draft is un-applied and transactional", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});

test("Auth email mapping is backfilled from the actual Auth user email", () => {
  assert.match(sql, /add column if not exists auth_email text/i);
  assert.match(sql, /update public\.profiles p[\s\S]*from auth\.users u[\s\S]*u\.id = p\.id/i);
  assert.match(sql, /create unique index if not exists profiles_auth_email_lower_uidx/i);
  assert.match(sql, /raise exception 'Auth email backfill incomplete/i);
});

test("Auth email phase does not remove the legacy employee code before frontend cutover", () => {
  assert.doesNotMatch(sql, /drop\s+(column|constraint)|employee_code\s+drop\s+not\s+null/i);
});
