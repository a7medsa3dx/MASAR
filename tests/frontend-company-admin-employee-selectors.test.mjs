import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

function functionSource(name, nextMarker) {
  const start = html.indexOf(name);
  assert.notEqual(start, -1, `Missing function: ${name}`);
  const end = html.indexOf(nextMarker, start + name.length);
  assert.notEqual(end, -1, `Missing end marker after: ${name}`);
  return html.slice(start, end);
}

test("shared admin employee choices use selected-company roster when tenant context is enabled", () => {
  const helper = functionSource(
    "async function loadCompanyAdminEmployeeChoices",
    "async function loadSmartMessageEmployees",
  );
  assert.match(helper, /companyContextProvider\?\.enabled === true/);
  assert.match(helper, /loadCompanyMemberAdminRoster/);
  assert.match(helper, /toLegacyCompanyEmployees/);
  assert.match(helper, /if \(error\) throw error/);
  assert.match(helper, /return activeOnly \? employees\.filter/);
  assert.doesNotMatch(helper, /catch\s*\([^)]+\)[\s\S]*?from\(["']profiles["']\)/);
});

test("smart-message, employment-terms, and leave selectors share the tenant-aware employee source", () => {
  const smart = functionSource("async function loadSmartMessageEmployees", "// حفظ إعدادات الرسالة");
  const terms = functionSource("async function loadTermsEmployees", "async function saveEmploymentTermsDraft");
  const days = functionSource("async function loadDayOffEmployees", "// إعدادات حصص الإجازات لكل موظف");
  const history = functionSource("async function loadDayOffHistory", "async function renderDayOffHistory");
  for (const source of [smart, terms, days, history]) {
    assert.match(source, /loadCompanyAdminEmployeeChoices/);
    assert.doesNotMatch(source, /\.from\(["']profiles["']\)/);
  }
  assert.match(days, /activeOnly:\s*true/);
});

test("sales entry, sales history, attendance report, and day-off history use selected-company employee choices", () => {
  const saleEntry = functionSource("$(\"addSaleForm\").addEventListener", "// تحميل سجل المبيعات حسب التاريخ المختار");
  const salesHistory = functionSource("async function loadSalesList", "async function loadMonthlySalesPerformance");
  const attendance = functionSource("async function loadAttendanceReport", '$("loadAttendanceReportButton").addEventListener');
  const dayOffHistory = functionSource("async function loadDayOffHistory", "async function renderDayOffHistory");
  for (const source of [saleEntry, salesHistory, attendance, dayOffHistory]) {
    assert.match(source, /loadCompanyAdminEmployeeChoices/);
  }
  assert.doesNotMatch(saleEntry, /\.from\(["']profiles["']\)/);
  assert.doesNotMatch(salesHistory, /\.from\(["']profiles["']\)/);
  assert.doesNotMatch(attendance, /\.from\(["']profiles["']\)/);
});

test("dashboard employee cache uses the shared fail-closed company roster source", () => {
  const dashboardLoader = functionSource("async function loadEmployees()", "async function loadEmployeeTaskSettings");
  assert.match(dashboardLoader, /loadCompanyAdminEmployeeChoices/);
  assert.match(dashboardLoader, /A\.employees = sortStaff\(employees \|\| \[\]\)/);
  assert.doesNotMatch(dashboardLoader, /\.from\(["']profiles["']\)/);
});

test("selected employee password and preview picker uses shared tenant-aware roster", () => {
  const picker = functionSource("async function loadEmployeeList()", "async function");
  assert.match(picker, /loadCompanyAdminEmployeeChoices/);
  assert.doesNotMatch(picker, /\.from\(["']profiles["']\)/);
});
