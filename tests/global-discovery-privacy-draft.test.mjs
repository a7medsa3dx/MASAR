import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261207_global_discovery_privacy.sql.draft", import.meta.url), "utf8");

test("global discovery privacy draft is explicitly un-applied and transactional", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});

test("existing and new accounts are private and undiscoverable by default", () => {
  assert.match(sql, /discoverable boolean not null default false/i);
  assert.match(sql, /profile_visibility text not null default 'private'/i);
  assert.match(sql, /connection_policy text not null default 'company_only'/i);
});

test("global profile preferences have bounded and enumerated values", () => {
  assert.match(sql, /headline text null/i);
  assert.match(sql, /length\(headline\) <= 160/i);
  assert.match(sql, /profile_visibility in \('private','company','connections','public'\)/i);
  assert.match(sql, /connection_policy in \('nobody','company_only','any_teamhub_user'\)/i);
});

test("global blocks prevent self-blocking and duplicate directed pairs", () => {
  assert.match(sql, /create table if not exists public\.user_blocks/i);
  assert.match(sql, /blocker_id <> blocked_id/i);
  assert.match(sql, /unique \(blocker_id, blocked_id\)/i);
  assert.match(sql, /references public\.profiles\(id\)/i);
});

test("block relationships remain fail-closed until backend policy review", () => {
  assert.match(sql, /alter table public\.user_blocks enable row level security/i);
  assert.doesNotMatch(sql, /create policy|grant\s+(select|insert|update|delete)/i);
});
