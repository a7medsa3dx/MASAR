import test from "node:test";
import assert from "node:assert/strict";
import { applyCompanyScope, assertGlobalResourceAccess, applyFrontendResourcePolicy } from "../platform/company-query-scope.mjs";

function fakeQuery() { const calls = []; return { calls, eq(column, value) { calls.push([column, value]); return this; } }; }

test("company scope adds exact company_id filter and preserves query builder", () => {
  const query = fakeQuery();
  assert.equal(applyCompanyScope(query, " company-a ", { resource: "attendance" }), query);
  assert.deepEqual(query.calls, [["company_id", "company-a"]]);
});
test("company scope fails closed when active company id is missing", () => {
  for (const id of [undefined, null, "", "   ", 42]) assert.throws(() => applyCompanyScope(fakeQuery(), id), /active company id is required/);
});
test("company scope rejects builders that cannot apply a filter", () => { assert.throws(() => applyCompanyScope({}, "company-a"), /must expose eq/); });
test("company scope does not permit changing the tenant key", () => {
  assert.throws(() => applyCompanyScope(fakeQuery(), "company-a", { column: "owner_id" }), /must use the company_id column/);
});
test("global resources require explicit allowlist entry", () => {
  assert.equal(assertGlobalResourceAccess("global-directory", { allowlist: ["global-directory"] }), true);
  assert.throws(() => assertGlobalResourceAccess("attendance", { allowlist: ["global-directory"] }), /not approved/);
});

test("resource policy always scopes tenant-owned attendance data", () => {
  const query = fakeQuery();
  assert.equal(applyFrontendResourcePolicy(query, "attendance", "company-a"), query);
  assert.deepEqual(query.calls, [["company_id", "company-a"]]);
});
test("resource policy rejects tenant-owned queries without an active company", () => {
  for (const id of [undefined, null, "", "  "]) {
    assert.throws(() => applyFrontendResourcePolicy(fakeQuery(), "daily_reports", id), /active company id is required/);
  }
});
test("global identity is denied unless the caller explicitly allows that exact resource", () => {
  assert.throws(() => applyFrontendResourcePolicy(fakeQuery(), "profiles", "company-a"), /not approved for global access/);
  const query = fakeQuery();
  assert.equal(applyFrontendResourcePolicy(query, "profiles", "company-a", { globalAllowlist: ["profiles"] }), query);
  assert.deepEqual(query.calls, []);
});
test("legacy singleton, storage and unknown resources fail closed", () => {
  for (const resource of ["company_settings", "employee-signatures", "not-a-real-resource"]) {
    assert.throws(() => applyFrontendResourcePolicy(fakeQuery(), resource, "company-a"), /cannot be queried through the generic frontend policy/);
  }
});
test("platform configuration and shared catalogs also require exact allowlisting", () => {
  assert.throws(() => applyFrontendResourcePolicy(fakeQuery(), "app_settings", "company-a"), /not approved/);
  assert.throws(() => applyFrontendResourcePolicy(fakeQuery(), "application_types", "company-a"), /not approved/);
  assert.doesNotThrow(() => applyFrontendResourcePolicy(fakeQuery(), "app_settings", "company-a", { globalAllowlist: ["app_settings"] }));
  assert.doesNotThrow(() => applyFrontendResourcePolicy(fakeQuery(), "application_types", "company-a", { globalAllowlist: ["application_types"] }));
});

test("tenant-aware master customer employee view is scoped by company_id", () => {
  const query = fakeQuery();
  assert.equal(applyFrontendResourcePolicy(query, "master_customer_employee_apps", "company-a"), query);
  assert.deepEqual(query.calls, [["company_id", "company-a"]]);
});
