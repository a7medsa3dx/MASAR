import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261206_company_scoped_colleague_rpc.sql.draft", import.meta.url), "utf8");

test("company colleague RPC requires active membership in the requested company", () => {
  assert.match(sql, /private\.has_active_company_membership\(p_company_id\)/i);
  assert.match(sql, /m\.company_id = p_company_id/i);
  assert.match(sql, /m\.status = 'active'/i);
  assert.match(sql, /p\.account_status = 'active'/i);
  assert.match(sql, /m\.role <> 'owner'/i);
});

test("legacy colleague RPC auto-resolves only a single active company", () => {
  assert.match(sql, /private\.require_single_active_company_id\(\)/i);
  assert.match(sql, /if v_count > 1 then[\s\S]*COMPANY_SELECTION_REQUIRED/i);
  assert.match(sql, /return query select \* from public\.list_company_members\(v_company_id\)/i);
});

test("colleague RPCs are not executable by PUBLIC or anon", () => {
  assert.match(sql, /revoke all on function public\.list_company_members\(uuid\) from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.list_company_members\(uuid\) to authenticated/i);
  assert.match(sql, /revoke all on function public\.list_colleagues\(\) from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.list_colleagues\(\) to authenticated/i);
});

test("colleague RPC replacement is transactional and not applied", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});
