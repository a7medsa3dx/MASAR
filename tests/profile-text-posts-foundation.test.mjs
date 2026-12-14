import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const sql=readFileSync(new URL("../supabase/drafts/20261211_profile_text_posts_foundation.sql.draft",import.meta.url),"utf8");
test("profile text posts are private by default, nonempty, and isolated from operation data",()=>{
  assert.match(sql,/DRAFT ONLY/);
  assert.match(sql,/author_id uuid not null references public\.profiles\(id\)/);
  assert.match(sql,/visibility text not null default 'private'/);
  assert.match(sql,/char_length\(body\) between 1 and 3000/);
  assert.doesNotMatch(sql,/company_id|customer_id|employee_daily_notes/);
});
test("post visibility honors authoritative profile privacy and both block directions",()=>{
  assert.match(sql,/viewer\.id = \(select auth\.uid\(\)\)/);
  assert.match(sql,/author\.discoverable is true and author\.profile_visibility = 'public'/);
  assert.match(sql,/b\.blocker_id = viewer\.id and b\.blocked_id = author\.id/);
  assert.match(sql,/b\.blocker_id = author\.id and b\.blocked_id = viewer\.id/);
  assert.match(sql,/security definer\s+set search_path = ''\s+set row_security = off/);
});
test("post foundation allows authenticated scoped reads only, with neither anonymous access nor client writes",()=>{
  assert.match(sql,/enable row level security/);
  assert.match(sql,/grant select on public\.profile_text_posts to authenticated;/);
  assert.match(sql,/revoke all on public\.profile_text_posts from public, anon, authenticated;/);
  assert.doesNotMatch(sql,/grant[^;]*\b(insert|update|delete)\b/i);
});
