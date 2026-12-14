import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../supabase/functions/company-member-leave-settings/index.ts", import.meta.url),
  "utf8"
);

test("company leave settings endpoint is gated before privileged work", () => {
  const gate = source.indexOf('TENANT_LEAVE_SETTINGS_ENABLED');
  const serviceClient = source.indexOf('createClient(url, serviceKey');
  assert.ok(gate >= 0 && serviceClient > gate);
  assert.match(source, /TENANT_LEAVE_SETTINGS_NOT_ENABLED/);
});

test("company leave settings requires bearer auth and resolves the requested company server-side", () => {
  assert.match(source, /Authorization/);
  assert.match(source, /authClient\.auth\.getUser/);
  assert.match(source, /resolveTenantActor\(admin, authData\.user\.id, company_id\)/);
  assert.match(source, /requireTenantRole\(actor, \["owner", "admin"\]\)/);
});

test("leave settings target must be a member of the resolved company", () => {
  assert.match(source, /\.eq\("company_id", actor\.companyId\)/);
  assert.match(source, /\.eq\("user_id", employee_id\)/);
  assert.match(source, /target\.role !== "member"/);
  assert.match(source, /\["active", "suspended"\]\.includes\(target\.status\)/);
});

test("read and write are company-scoped and write uses the composite conflict key", () => {
  assert.match(source, /\.eq\("employee_id", employee_id\)/);
  assert.match(source, /onConflict: "company_id,employee_id"/);
  assert.match(source, /company_id: actor\.companyId/);
  assert.match(source, /updated_by: actor\.userId/);
});

test("leave settings preserve bounded monthly, annual and consecutive-day rules", () => {
  assert.match(source, /monthly_leave_limit\).*>= 0/);
  assert.match(source, /annual_leave_allowance\).*<= 366/);
  assert.match(source, /max_consecutive_annual_days\).*>= 1/);
});

test("leave settings validates action and narrows the validated settings payload for TypeScript", () => {
  assert.match(source, /action !== "read" && action !== "save"/);
  assert.doesNotMatch(source, /\["read", "save"\]\.includes\(action\)/);
  assert.match(source, /const leaveSettings = settings as \{/);
  assert.match(source, /monthly_leave_limit: leaveSettings\.monthly_leave_limit/);
  assert.match(source, /annual_leave_allowance: leaveSettings\.annual_leave_allowance/);
  assert.match(source, /max_consecutive_annual_days: leaveSettings\.max_consecutive_annual_days/);
});

test("company leave mutations have a separate gate and are addressed within the active company", () => {
  assert.ok(source.indexOf('TENANT_LEAVE_RECORD_MUTATIONS_ENABLED') < source.indexOf('createClient(url, serviceKey'));
  const cancel = source.slice(source.indexOf('    if (action === "cancel_day") {'), source.indexOf('    const { data: target'));
  assert.match(cancel, /rpc\("cancel_company_approved_leave_day"[\s\S]*p_actor: actor\.userId[\s\S]*p_company: actor\.companyId[\s\S]*p_day_id: leave_id/);
  const approve = source.slice(source.indexOf('    if (action === "approve_days" && leaveDays) {'), source.indexOf('    if (action === "read")'));
  assert.match(approve, /target\.status !== "active"/);
  assert.match(approve, /rpc\("record_company_manual_leave_days"[\s\S]*p_actor: actor\.userId[\s\S]*p_company: actor\.companyId[\s\S]*p_employee: employee_id[\s\S]*p_days: leaveDays/);
  assert.match(approve, /LEAVE_POLICY_CONFLICT/);
  assert.doesNotMatch(cancel+approve,/\.from\("employee_days_off"\)|\.delete\(\)|\.insert\(/);
});

test("leave input validates real calendar dates, unique dates and supported types", async () => {
  const { normalizeCompanyLeaveDays } = await import("../supabase/functions/_shared/company-leave-record-input.mjs");
  const row = (date, type = "weekly_day_off") => ({ date, type });
  assert.deepEqual(normalizeCompanyLeaveDays([row("2028-05-01"), row("2028-02-29", "annual_leave")]),
    [row("2028-02-29", "annual_leave"), row("2028-05-01")]);
  assert.equal(normalizeCompanyLeaveDays([row("2026-02-29")]), null);
  assert.equal(normalizeCompanyLeaveDays([row("2026-04-31")]), null);
  assert.equal(normalizeCompanyLeaveDays([row("2026-01-01", "other")]), null);
  assert.equal(normalizeCompanyLeaveDays([row("2026-01-01"), row("2026-01-01", "annual_leave")]), null);
  assert.equal(normalizeCompanyLeaveDays(Array(32).fill(row("2026-01-01"))), null);
});
