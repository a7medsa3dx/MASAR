import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sql = readFileSync(new URL("../supabase/drafts/20261207_company_workspace_settings.sql.draft", import.meta.url), "utf8");
const endpoint = readFileSync(new URL("../supabase/functions/company-context/index.ts", import.meta.url), "utf8");

test("company workspace settings draft is explicitly un-applied and transactional", () => {
  assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(sql, /\bbegin;/i);
  assert.match(sql.trimEnd(), /commit;$/i);
});

test("settings are keyed to a company and preserve the existing singleton configuration", () => {
  assert.match(sql, /company_id uuid primary key[\s\S]*references public\.companies\(id\)/i);
  assert.match(sql, /from public\.companies c[\s\S]*join public\.company_settings cs/i);
  assert.match(sql, /on conflict \(company_id\) do nothing/i);
  assert.match(sql, /manager_logo_url, employee_logo_url/i);
  assert.match(sql, /latitude between -90 and 90[\s\S]*longitude between -180 and 180/i);
});

test("every setting selected by company-context exists in the draft", () => {
  const selected = endpoint.match(/\.select\("([^"]+)"\)\s*\n\s*\.eq\("company_id"/);
  assert.ok(selected, "company-context settings select must remain explicit");
  for (const column of selected[1].split(",").map(value => value.trim())) {
    assert.match(sql, new RegExp("\\b" + column + "\\b"), `missing draft column: ${column}`);
  }
});

test("new settings table remains fail-closed until policies are reviewed", () => {
  assert.match(sql, /alter table public\.company_workspace_settings enable row level security/i);
  assert.doesNotMatch(sql, /create policy|grant\s+(select|insert|update|delete)/i);
});
