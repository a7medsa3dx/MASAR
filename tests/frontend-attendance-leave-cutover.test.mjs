import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const backfill = read("../supabase/drafts/20261206_operational_company_id_backfill.sql.draft");
const guards = read("../supabase/drafts/20261206_operational_tenant_rls_guards.sql.draft");

const expectedCallsites = {
  attendance: 7,
  employee_days_off: 8,
  employee_leave_settings: 4,
  employee_deductions: 1,
  employee_work_schedules: 1,
  attendance_deduction_settings: 1,
  daily_report_deduction_settings: 1
};

function querySnippets(table) {
  const markers = [`.from("${table}")`, `.from('${table}')`];
  const indexes = [];
  for (const marker of markers) {
    let from = 0;
    while (true) {
      const index = html.indexOf(marker, from);
      if (index < 0) break;
      indexes.push({ index, length: marker.length });
      from = index + marker.length;
    }
  }
  return indexes.sort((a, b) => a.index - b.index).map(({ index, length }) => {
    const tail = html.slice(index + length);
    const nextFrom = tail.indexOf(".from(");
    const nextSemicolon = tail.indexOf(";");
    const end = Math.min(nextFrom < 0 ? Infinity : nextFrom, nextSemicolon < 0 ? Infinity : nextSemicolon);
    return html.slice(index, index + length + end);
  });
}

function declaredBackfillTables() {
  const block = backfill.split("v_tables text[] := array[")[1]?.split("];")[0];
  assert.ok(block, "expected explicit company_id backfill inventory");
  return block.split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("'"))
    .map((line) => line.slice(1, line.indexOf("'", 1)));
}

test("attendance, leave and deduction frontend callsites remain explicitly inventoried before tenant cutover", () => {
  for (const [table, expected] of Object.entries(expectedCallsites)) {
    assert.equal(querySnippets(table).length, expected, `Unexpected ${table} callsite count`);
  }
});

test("legacy attendance and leave frontend queries cannot be treated as tenant-cutover complete", () => {
  for (const table of Object.keys(expectedCallsites)) {
    for (const snippet of querySnippets(table)) {
      assert.ok(!snippet.includes('.eq("company_id"') && !snippet.includes(".eq('company_id'"),
        `${table} still needs an explicit active-company query context or server-side replacement`);
    }
  }
  assert.ok(!html.includes("TEAMHUB_COMPANY_CONTEXT_ENABLED"));
  assert.ok(!html.includes("bootLegacyCompanySession"));
  assert.ok(!html.includes("TEAMHUB_COMPANY_SESSION"));
});

test("operational attendance and leave tables are covered by draft backfill and restrictive tenant guards", () => {
  const tables = declaredBackfillTables();
  for (const table of ["attendance", "employee_days_off", "employee_leave_settings", "employee_deductions", "employee_work_schedules"]) {
    assert.ok(tables.includes(table), `Missing ${table} from company_id backfill`);
    const policy = guards.split(`create policy tenant_guard_${table}`)[1]?.split(";")[0] || "";
    assert.ok(policy.includes(`on public.${table}`), `Missing tenant policy for ${table}`);
    assert.ok(policy.includes("as restrictive") && policy.includes("for all"));
    assert.ok(policy.includes("private.has_active_company_membership(company_id)"));
  }
});

test("legacy singleton deduction settings are copied into company workspace settings, not bulk-backfilled as tenant rows", () => {
  const tables = declaredBackfillTables();
  assert.ok(!tables.includes("attendance_deduction_settings"));
  assert.ok(!tables.includes("daily_report_deduction_settings"));
  assert.ok(backfill.includes("left join public.attendance_deduction_settings ads on ads.id is true"));
  assert.ok(backfill.includes("left join public.daily_report_deduction_settings drds on drds.id is true"));
  assert.ok(backfill.includes("create table if not exists public.company_workspace_settings"));
  assert.ok(backfill.includes("DRAFT ONLY — NOT APPLIED"));
});
