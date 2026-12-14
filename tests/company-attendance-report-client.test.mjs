import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadCompanyAttendanceReport } from "../platform/company-attendance-report-client.mjs";

const date = "2026-12-11";
const companyId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const row = {employee_id: userId};
function fixtures(role = "owner") {
  const state = {
    userId,
    company: {active: {id: companyId}},
    gate: {allowed: true, decision: "open_dashboard", companyId, role}
  };
  const contextProvider = {enabled: true, getSnapshot: () => state};
  const calls = [];
  const supabase = {from: table => {
    const request = {table, eq: [], orders: []};
    const q = {
      select: fields => (request.fields = fields, q),
      eq: (...args) => (request.eq.push(args), q),
      order: field => (request.orders.push(field), q),
      range: async (...args) => {
        request.range = args;
        calls.push(request);
        if (table === "attendance" && args[0] === 0) return {data: Array(500).fill(row)};
        return {data: [row]};
      }
    };
    return q;
  }};
  return {state, contextProvider, supabase, calls};
}
const roster = async ({activeOnly}) => {
  assert.equal(activeOnly, true);
  return [{id:userId}];
};

test("admin report pages attendance and leave by selected company/day using only report columns", async () => {
  const {contextProvider, supabase, calls} = fixtures();
  const result = await loadCompanyAttendanceReport({supabase, contextProvider, date, loadEmployeeChoices:roster});
  assert.equal(result.records.length, 501);
  assert.deepEqual(result.daysOff, [row]);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.filter(c => c.table === "attendance").map(c => c.range), [[0,499],[500,999]]);
  for (const call of calls) {
    assert.notEqual(call.fields, "*");
    assert.deepEqual(call.orders, ["employee_id", "id"]);
    assert.deepEqual(call.eq, [["company_id",companyId],[call.table==="attendance"?"work_date":"leave_date",date]]);
  }
});

test("admin data isn't rendered from a previous tenant and non-admin access fails before reads", async () => {
  const {state,contextProvider,supabase,calls} = fixtures("manager");
  await assert.rejects(loadCompanyAttendanceReport({supabase,contextProvider,date,loadEmployeeChoices:roster}), /owner or admin/);
  assert.equal(calls.length, 0);
  state.gate.role="owner";
  const result = await loadCompanyAttendanceReport({supabase,contextProvider,date,
    loadEmployeeChoices: async () => {state.company.active = {id:"other"}; return [{id:userId}];}});
  assert.equal(result,null);
});

test("legacy report path stays behind disabled company mode", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url),"utf8");
  const fn = html.split("async function loadAttendanceReport()")[1].split('$("loadAttendanceReportButton").addEventListener')[0];
  assert.match(fn, /if \(provider\?\.enabled === true\)[\s\S]*loadCompanyAttendanceReport[\s\S]*!result\.isCurrent\(\)[\s\S]*else \{[\s\S]*db\.from\("attendance"\)/);
});
