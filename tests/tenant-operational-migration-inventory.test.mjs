import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const backfill = read("../supabase/drafts/20261206_operational_company_id_backfill.sql.draft");
const guards = read("../supabase/drafts/20261206_operational_tenant_rls_guards.sql.draft");
const links = read("../supabase/drafts/20261206_tenant_composite_foreign_keys.sql.draft");
const views = read("../supabase/drafts/20261206_tenant_aware_views.sql.draft");

function arrayTables(sql) {
  const block = sql.match(/v_tables text\[\] := array\[([\s\S]*?)\n\s*\];/i)?.[1];
  assert.ok(block, "expected an explicit operational table inventory");
  return [...block.matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

test("operational company_id backfill covers all 52 declared base tables exactly once", () => {
  const tables = arrayTables(backfill);
  assert.equal(tables.length, 52);
  assert.equal(new Set(tables).size, tables.length);
  assert.match(backfill, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  assert.match(backfill, /add column company_id uuid default %L::uuid not null/i);
});

test("master_customer_employee_apps is treated as a tenant-aware view, not a base table", () => {
  assert.ok(!arrayTables(backfill).includes("master_customer_employee_apps"));
  assert.doesNotMatch(guards, /on public\.master_customer_employee_apps/i);
  assert.ok(!arrayTables(links).includes("master_customer_employee_apps"));
  assert.match(views, /create or replace view public\.master_customer_employee_apps[\s\S]*?with \(security_invoker = true\)/i);
  assert.match(views, /latest\.company_id/i);
});

test("tenant-aware view definition derives company_id from its tenant-owned source rows", () => {
  assert.match(views, /join public\.employee_customer_apps a[\s\S]*?a\.company_id = c\.company_id/i);
  assert.match(views, /where c\.master_customer_id is not null/i);
});

test("composite foreign key draft retains a fail-closed catalog count", () => {
  assert.match(links, /v_expected integer := 90/i);
  assert.match(links, /v_processed <> v_expected/i);
});

test("tenant migration drafts remain explicitly un-applied", () => {
  for (const sql of [backfill, guards, links, views]) {
    assert.match(sql, /DRAFT ONLY[\s\S]*NOT APPLIED/i);
  }
});


test("communications and notification rows have same-company parent and membership FK coverage", () => {
  const sql = read("../supabase/drafts/20261206_tenant_composite_foreign_keys.sql.draft");
  const inventoryStart = sql.indexOf("v_tables text[] := array[");
  const inventoryEnd = sql.indexOf("\n  ];", inventoryStart);
  assert.ok(inventoryStart >= 0 && inventoryEnd > inventoryStart, "expected the explicit composite-FK table inventory");
  const block = sql.slice(inventoryStart, inventoryEnd);
  const tables = [...block.matchAll(/'([^']+)'/g)].map((match) => match[1]);
  const communicationTables = [
    "manager_alerts",
    "employee_chat_messages",
    "employee_chat_preferences",
    "employee_chat_reactions",
    "employee_daily_notes",
    "employee_note_audience",
    "employee_note_reactions",
    "employee_note_replies",
    "employee_push_subscriptions",
    "employee_smart_messages",
    "employee_smart_message_deliveries",
  ];
  for (const table of communicationTables) {
    assert.ok(tables.includes(table), table + " is missing from composite tenant FK inventory");
  }
  assert.ok(sql.includes("foreign key (company_id, %I) references public.company_memberships (company_id, user_id)"));
  assert.ok(sql.includes("foreign key (company_id, %s) references public.%I (company_id, %s)"));
  assert.match(sql, /v_processed <> v_expected/);
});
