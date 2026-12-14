import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {captureCompanyAttendanceScope, loadCompanyAttendanceToday, performCompanyAttendanceAction, loadCompanyCheckoutReminder} from "../platform/company-attendance-client.mjs";

const employeeId = "11111111-1111-4111-8111-111111111111";
const companyId = "22222222-2222-4222-8222-222222222222";
const secondId = "33333333-3333-4333-8333-333333333333";
function makeProvider(role = "member") {
  const snap = {
    userId: employeeId,
    company: { active: { id: companyId } },
    gate: { allowed: true, decision: "open_dashboard", role, companyId }
  };
  return { enabled: true, getSnapshot: () => snap, snap };
}

test("attendance preflight reads today's record for only the active company and authenticated employee", async () => {
  const provider = makeProvider(), scope = captureCompanyAttendanceScope(provider, employeeId);
  const filters = [];
  const query = { select: () => query, eq: (...args) => (filters.push(args), query), maybeSingle: async () => ({ data: { attendance_type: "office" } }) };
  const result = await loadCompanyAttendanceToday({ supabase: { from: t => (assert.equal(t, "attendance"), query) }, scope, workDate: "2026-12-11" });
  assert.deepEqual(filters, [["company_id", companyId], ["employee_id", employeeId], ["work_date", "2026-12-11"]]);
  assert.equal(result.current, true);
  assert.throws(() => captureCompanyAttendanceScope(makeProvider("admin"), employeeId), /signed-in employee/);
});

test("attendance action sends selected company and drops the result after a company switch", async () => {
  const provider = makeProvider(), scope = captureCompanyAttendanceScope(provider, employeeId);
  let calls = 0;
  const supabase = { functions: { invoke: async (name, {body}) => {
    calls++;
    assert.equal(name, "employee-attendance");
    assert.equal(body.company_id, companyId);
    assert.equal(body.action, "offsite_check_in");
    provider.snap.company.active = { id: secondId };
    provider.snap.gate.companyId = secondId;
    return { data: { success: true, company_id: companyId } };
  } } };
  assert.deepEqual(await performCompanyAttendanceAction({ supabase, scope, action: "offsite_check_in" }), { current: false, data: null });
  await performCompanyAttendanceAction({ supabase, scope, action: "offsite_check_in" });
  assert.equal(calls, 1);
});

test("attendance rejects a response which doesn't confirm the selected workspace", async () => {
  const scope = captureCompanyAttendanceScope(makeProvider(), employeeId);
  const supabase = { functions: { invoke: async () => ({data: {success: true, company_id: secondId}}) } };
  await assert.rejects(performCompanyAttendanceAction({ supabase, scope, action: "check_in" }), /confirm attendance/);
});

test("employee attendance UI uses the pinned company path only when enabled", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const handler = html.split("async function performAttendanceAction(")[1].split("window.performAttendanceAction")[0];
  assert.match(handler, /companyProvider\?\.enabled === true[\s\S]*captureCompanyAttendanceScope[\s\S]*loadCompanyAttendanceToday/);
  assert.match(handler, /if \(attendanceScope\)[\s\S]*performCompanyAttendanceAction[\s\S]*else \{[\s\S]*functions\.invoke\("employee-attendance"/);
});

test("company checkout reminder uses the server shift result and requires the matching company and date", async () => {
  const provider = makeProvider(), scope = captureCompanyAttendanceScope(provider, employeeId);
  const date = "2026-12-11";
  const client = work_date => ({functions:{invoke:async (name,{body})=>{
    assert.equal(name,"employee-attendance");
    assert.deepEqual(body,{action:"status",company_id:companyId});
    return {data:{success:true,company_id:companyId,work_date,checkout_reminder_due:true}};
  }}});
  assert.equal(await loadCompanyCheckoutReminder({supabase:client(date),scope,workDate:date}),true);
  assert.equal(await loadCompanyCheckoutReminder({supabase:client("2026-12-12"),scope,workDate:date}),null);
  provider.snap.company.active = { id: secondId };
  provider.snap.gate.companyId = secondId;
  assert.equal(await loadCompanyCheckoutReminder({supabase:client(date),scope,workDate:date}),null);
});

test("checkout reminder avoids legacy manager notification when company mode is enabled", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const handler = html.split("Emp.checkForgottenCheckout =")[1].split("Emp.tab =")[0];
  assert.match(handler, /companyProvider\?\.enabled === true[\s\S]*loadCompanyCheckoutReminder[\s\S]*reminderKey = scope\.companyId/);
  const companyPart = handler.split("} catch (error)")[0];
  assert.doesNotMatch(companyPart, /notify_missing_checkout/);
  assert.match(handler, /notify_missing_checkout/);
});
