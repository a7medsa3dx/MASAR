import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261209_connection_messaging.sql.draft", import.meta.url), "utf8");

test("connection messaging schema is draft-only, additive and transactional", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /create table if not exists public\.connection_conversations/i);
  assert.match(sql, /create table if not exists public\.connection_messages/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
  assert.equal((sql.match(/\$\$/g) || []).length, 4);
});

test("messages are constrained to a connection and bounded non-empty text", () => {
  assert.match(sql, /connection_id uuid not null unique[\s\S]*references public\.user_connections/i);
  assert.match(sql, /length\(btrim\(body\)\) between 1 and 5000/i);
  assert.match(sql, /conversation_id, created_at desc, id desc/i);
});

test("direct client access is revoked and RLS remains enabled", () => {
  assert.match(sql, /alter table public\.connection_conversations enable row level security/i);
  assert.match(sql, /alter table public\.connection_messages enable row level security/i);
  assert.match(sql, /revoke all on public\.connection_conversations from public, anon, authenticated/i);
  assert.match(sql, /revoke all on public\.connection_messages from public, anon, authenticated/i);
});

test("send RPC serializes with connection/block changes and revalidates every send", () => {
  assert.match(sql, /function public\.send_connection_message/i);
  assert.match(sql, /pg_advisory_xact_lock\(hashtextextended/i);
  assert.match(sql, /status <> 'accepted'/i);
  assert.match(sql, /NOT_CONNECTION_PARTICIPANT/);
  assert.match(sql, /account_status = 'active'/i);
  assert.match(sql, /from public\.user_blocks[\s\S]*blocker_id = p_actor_id[\s\S]*blocker_id = v_other_id/i);
  assert.match(sql, /insert into public\.connection_messages/i);
});

test("only service_role can execute the trusted message mutation RPC", () => {
  assert.match(sql, /revoke all on function public\.send_connection_message\(uuid,uuid,text\)[\s\S]*from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.send_connection_message\(uuid,uuid,text\)[\s\S]*to service_role/i);
});

test("read RPC rechecks accepted connection, participants, account state and blocks", () => {
  assert.ok(sql.includes("function public.read_connection_messages"));
  assert.ok(sql.includes("status <> 'accepted'"));
  assert.ok(sql.includes("NOT_CONNECTION_PARTICIPANT"));
  assert.ok(sql.includes("account_status = 'active'"));
  assert.ok(sql.includes("from public.user_blocks"));
  assert.ok(sql.includes("pg_advisory_xact_lock(hashtextextended"));
  assert.ok(sql.includes("blocker_id = p_actor_id"));
  assert.ok(sql.includes("blocker_id = v_other_id"));
});

test("read RPC uses bounded stable cursor pagination and grants execution only to service_role", () => {
  assert.ok(sql.includes("p_limit integer default 30"));
  assert.ok(sql.includes("p_limit < 1 or p_limit > 50"));
  assert.ok(sql.includes("p_before_created_at timestamptz default null"));
  assert.ok(sql.includes("p_before_message_id uuid default null"));
  assert.ok(sql.includes("(m.created_at, m.id) < (p_before_created_at, p_before_message_id)"));
  assert.ok(sql.includes("order by m.created_at desc, m.id desc"));
  assert.ok(sql.includes("'has_more'"));
  assert.ok(sql.includes("'next_cursor'"));
  assert.ok(sql.includes("revoke all on function public.read_connection_messages(uuid,uuid,timestamptz,uuid,integer)"));
  assert.ok(sql.includes("grant execute on function public.read_connection_messages(uuid,uuid,timestamptz,uuid,integer)"));
});
