import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("employee account list uses the selected company roster when tenant context is enabled", () => {
  assert.match(html, /async function loadEmployeeList\(\)[\s\S]*?companyContextProvider\?\.enabled === true/);
  assert.match(html, /loadCompanyMemberAdminRoster\(\{[\s\S]*?contextProvider: companyContextProvider[\s\S]*?\}\)/);
  assert.match(html, /toLegacyCompanyEmployees\(roster\)/);
});

test("employee leave settings read uses the tenant endpoint when company context is enabled", () => {
  assert.match(html, /async function loadEmployeeLeaveSettings\(employeeId\)[\s\S]*?loadCompanyMemberLeaveSettings/);
  assert.match(html, /company-member-leave-settings-client\.mjs/);
});

test("employee leave settings save uses the tenant endpoint and preserves legacy behavior only while disabled", () => {
  assert.match(html, /saveCompanyMemberLeaveSettings\(\{[\s\S]*?employeeId,[\s\S]*?settings:/);
  assert.match(html, /if \(companyContextProvider\?\.enabled === true\)[\s\S]*?saveCompanyMemberLeaveSettings[\s\S]*?\} else \{[\s\S]*?onConflict: "employee_id"/);
});

test("tenant roster and leave settings paths do not fall back after an enabled-path error", () => {
  const listStart = html.indexOf("async function loadEmployeeList()");
  const listEnd = html.indexOf("\nfunction ", listStart + 20);
  const listSource = html.slice(listStart, listEnd > listStart ? listEnd : listStart + 9000);
  assert.doesNotMatch(listSource, /catch[\s\S]{0,500}from\("profiles"\)/);
  const leaveStart = html.indexOf("async function loadEmployeeLeaveSettings(employeeId)");
  const leaveEnd = html.indexOf("$(\"saveEmployeeLeaveSettings\")", leaveStart);
  const leaveSource = html.slice(leaveStart, leaveEnd);
  assert.doesNotMatch(leaveSource, /catch[\s\S]{0,500}employee_leave_settings/);
});


test("username update sends the selected company when tenant context is enabled", () => {
  const call = html.indexOf("db.functions.invoke('employee-account-update'");
  assert.ok(call >= 0);
  const source = html.slice(Math.max(0, call - 900), call + 500);
  assert.match(source, /teamHubCompanyContextProviderReady/);
  assert.match(source, /company_id:companyId/);
  assert.match(source, /gate\.decision!=='open_dashboard'/);
});


test("employee creation sends the selected company and requires owner/admin context", () => {
  const call = html.indexOf('"admin-create-employee"');
  assert.ok(call >= 0);
  const source = html.slice(Math.max(0, call - 1300), call + 500);
  assert.match(source, /teamHubCompanyContextProviderReady/);
  assert.match(source, /\["owner", "admin"\]\.includes\(gate\.role\)/);
  assert.match(source, /company_id: companyId/);
});

test("leave history ignores stale employee or company results without falling back", () => {
  const source = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const fn = source.split("async function renderDayOffHistory(")[1]?.split("async function loadManagerSmartMessageReplies")[0] || "";
  assert.ok(fn.includes("viewCurrent() && loadId === dayOffHistoryLoadId"));
  assert.ok(fn.includes('$("dayOffHistoryEmployee")?.value === employeeId'));
  const enabled = fn.split("if (companyContextProvider?.enabled === true)")[1]?.split("} else {")[0] || "";
  assert.ok(enabled.includes("loadCompanyMemberLeaveHistory("));
  assert.ok(enabled.includes("!result.isCurrent() || !selectionIsCurrent()"));
  assert.ok(!enabled.includes(".from("));
});

test("leave approval and cancellation require the rendered company context with no legacy fallback", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const approval = html.split('$("addDayOffButton").addEventListener')[1].split('// إلغاء إجازة')[0];
  const cancel = html.split('// إلغاء إجازة\n$("dayOffTableBody")')[1].split('// تحميل بيانات قسم الإجازات')[0];
  assert.match(approval, /if \(provider\?\.enabled === true \|\| roster\)[\s\S]*roster\.ids\.has\(employeeId\)[\s\S]*approveCompanyLeaveDays/);
  assert.match(cancel, /if \(provider\?\.enabled === true \|\| records\)[\s\S]*records\.ids\.has\(dayOffId\)[\s\S]*cancelCompanyLeaveDay/);
  assert.ok(approval.indexOf('} else {') < approval.indexOf('.from("employee_days_off")'));
  assert.ok(cancel.indexOf('} else {') < cancel.indexOf('.from("employee_days_off")'));
});
