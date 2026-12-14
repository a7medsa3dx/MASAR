import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_revoke_legacy_avatar_rpc.sql.draft", import.meta.url), "utf8");

test("legacy avatar RPC revocation is explicitly deferred until frontend cutover", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*APPLY ONLY AFTER/i);
  assert.match(sql, /SECURITY DEFINER/i);
  assert.match(sql, /revoke execute on function public\.set_my_avatar_url\(text\) from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.set_my_avatar_url\(text\) to service_role/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});
