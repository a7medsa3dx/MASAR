import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261209_atomic_connection_mutations.sql.draft", import.meta.url), "utf8");

test("atomic social mutation SQL is explicitly unapplied and transactional", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
  assert.equal((sql.match(/\$\$/g) || []).length, 4, "both PL/pgSQL functions must have balanced dollar-quote delimiters");
});

test("connection and block mutations share an unordered-pair advisory transaction lock", () => {
  assert.match(sql, /function public\.mutate_user_connection/i);
  assert.match(sql, /function public\.mutate_user_block/i);
  assert.equal((sql.match(/pg_advisory_xact_lock\(hashtextextended/gi) || []).length, 3);
  assert.match(sql, /least\(p_actor_id::text,[\s\S]*greatest\(p_actor_id::text/);
  assert.match(sql, /for update/i);
});

test("request and acceptance revalidate active accounts, policy, membership and bilateral blocks", () => {
  assert.match(sql, /account_status = 'active'/i);
  assert.match(sql, /connection_policy = 'any_teamhub_user'/i);
  assert.match(sql, /company_memberships a[\s\S]*company_memberships b/i);
  assert.match(sql, /from public\.user_blocks[\s\S]*blocker_id = p_actor_id[\s\S]*blocker_id = p_recipient_id/i);
  assert.match(sql, /CONNECTION_POLICY_CHANGED/);
});

test("blocking cancels relationships in both directions inside the same transaction", () => {
  assert.match(sql, /insert into public\.user_blocks[\s\S]*on conflict \(blocker_id, blocked_id\) do nothing/i);
  assert.match(sql, /update public\.user_connections[\s\S]*requester_id = p_actor_id[\s\S]*requester_id = p_target_id[\s\S]*status in \('pending','accepted'\)/i);
  assert.match(sql, /delete from public\.user_blocks where blocker_id = p_actor_id and blocked_id = p_target_id/i);
});

test("only service_role can execute trusted mutation functions", () => {
  assert.match(sql, /revoke all on function public\.mutate_user_connection\(uuid,text,uuid,uuid\) from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.mutate_user_connection\(uuid,text,uuid,uuid\) to service_role/i);
  assert.match(sql, /revoke all on function public\.mutate_user_block\(uuid,uuid,text\) from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.mutate_user_block\(uuid,uuid,text\) to service_role/i);
});
