import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const backfill = read("../supabase/drafts/20261206_operational_company_id_backfill.sql.draft");
const guards = read("../supabase/drafts/20261206_operational_tenant_rls_guards.sql.draft");
const views = read("../supabase/drafts/20261206_tenant_aware_views.sql.draft");

const expectedCallsites = {
  daily_reports: 8,
  sales_transactions: 7,
  employee_customers: 16,
  ad_campaigns: 8,
  employee_sale_requests: 9,
  customer_assignments: 7,
  customer_identity_conflicts: 1,
  customer_sale_executions: 1
};

function callIndexes(table) {
  const markers = [`.from("${table}")`, `.from('${table}')`];
  const found = [];
  for (const marker of markers) {
    let cursor = 0;
    while (true) {
      const index = html.indexOf(marker, cursor);
      if (index < 0) break;
      found.push({ index, length: marker.length });
      cursor = index + marker.length;
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

function callSnippet(table, item) {
  const tail = html.slice(item.index + item.length);
  const nextFrom = tail.indexOf(".from(");
  const nextSemicolon = tail.indexOf(";");
  const end = Math.min(nextFrom < 0 ? Infinity : nextFrom, nextSemicolon < 0 ? Infinity : nextSemicolon);
  return html.slice(item.index, item.index + item.length + end);
}

function declaredBackfillTables() {
  const block = backfill.split("v_tables text[] := array[")[1]?.split("];")[0];
  assert.ok(block, "expected explicit company_id backfill inventory");
  return block.split("\n").map((line) => line.trim())
    .filter((line) => line.startsWith("'"))
    .map((line) => line.slice(1, line.indexOf("'", 1)));
}

test("sales, reports and customer frontend callsites remain explicitly inventoried", () => {
  for (const [table, expected] of Object.entries(expectedCallsites)) {
    assert.equal(callIndexes(table).length, expected, `Unexpected ${table} callsite count`);
  }
});

test("legacy sales and reporting calls remain blocked from tenant cutover until explicitly scoped", () => {
  for (const table of Object.keys(expectedCallsites)) {
    for (const item of callIndexes(table)) {
      const snippet = callSnippet(table, item);
      assert.ok(!snippet.includes('.eq("company_id"') && !snippet.includes(".eq('company_id'"),
        `${table} still requires active-company scoping or a trusted server replacement`);
    }
  }
  assert.ok(!html.includes("TEAMHUB_COMPANY_CONTEXT_ENABLED"));
  assert.ok(!html.includes("bootLegacyCompanySession"));
});

test("tenant-owned sales, report and customer tables are included in backfill and restrictive RLS drafts", () => {
  const tables = declaredBackfillTables();
  for (const table of ["daily_reports", "sales_transactions", "employee_customers", "ad_campaigns", "employee_sale_requests", "customer_assignments", "customer_identity_conflicts", "customer_sale_executions"]) {
    assert.ok(tables.includes(table), `Missing ${table} from company_id backfill`);
    const policy = guards.split(`create policy tenant_guard_${table}`)[1]?.split(";")[0] || "";
    assert.ok(policy.includes(`on public.${table}`), `Missing restrictive tenant guard for ${table}`);
    assert.ok(policy.includes("as restrictive") && policy.includes("private.has_active_company_membership(company_id)"));
  }
});

test("sales aggregate and campaign views execute as invoker and retain company-keyed joins", () => {
  for (const view of ["monthly_company_sales_performance", "monthly_employee_sales_performance", "campaign_summary"]) {
    const marker = `create or replace view public.${view}`;
    const start = views.indexOf(marker);
    assert.ok(start >= 0, `Missing tenant-aware view ${view}`);
    const end = views.indexOf(";", start);
    const definition = views.slice(start, end < 0 ? undefined : end + 1);
    assert.ok(definition.includes("with (security_invoker = true)"), `${view} must run with invoker privileges`);
    assert.ok(definition.includes("company_id"), `${view} must preserve company identity`);
  }
  assert.ok(views.includes("s.company_id = c.company_id"));
  assert.ok(views.includes("r.company_id = c.company_id"));
  assert.ok(views.includes("m.company_id = cm.company_id"));
});

test("tenant sales and reporting drafts remain un-applied", () => {
  for (const sql of [backfill, guards, views]) assert.ok(sql.includes("DRAFT ONLY — NOT APPLIED"));
});
