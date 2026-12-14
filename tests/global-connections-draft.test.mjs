import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261207_global_connections.sql.draft", import.meta.url), "utf8");

test("global connection schema draft is un-applied and transactional", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});

test("connection rows reference global identities and constrain valid lifecycle states", () => {
  assert.match(sql, /requester_id uuid not null references public\.profiles\(id\)/i);
  assert.match(sql, /recipient_id uuid not null references public\.profiles\(id\)/i);
  assert.match(sql, /requester_id <> recipient_id/i);
  assert.match(sql, /'pending','accepted','declined','cancelled'/i);
});

test("undirected uniqueness prevents reverse duplicate connection rows", () => {
  assert.match(sql, /unique index if not exists user_connections_undirected_pair_uidx/i);
  assert.match(sql, /least\(requester_id, recipient_id\)/i);
  assert.match(sql, /greatest\(requester_id, recipient_id\)/i);
});

test("connection rows remain fail-closed until server authorization is reviewed", () => {
  assert.match(sql, /alter table public\.user_connections enable row level security/i);
  assert.doesNotMatch(sql, /create policy|grant\s+(select|insert|update|delete)/i);
});
