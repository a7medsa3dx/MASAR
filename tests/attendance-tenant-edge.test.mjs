import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/employee-attendance/index.ts", import.meta.url), "utf8");

test("attendance resolves a trusted active company membership before any operational query", () => {
  assert.match(source, /resolveTenantActor\([\s\S]*?authData\.user\.id[\s\S]*?company_id/);
  assert.match(source, /requireTenantRole\(actor, \["member"\]\)/);
  assert.match(source, /COMPANY_SELECTION_REQUIRED/);
  assert.match(source, /\.from\("companies"\)[\s\S]*?\.eq\("id", actor\.companyId\)/);
});

test("attendance reads company-specific settings and employee policies", () => {
  assert.match(source, /\.from\("company_workspace_settings"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)/);
  assert.match(source, /\.from\("employee_task_settings"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)/);
  assert.match(source, /\.from\("employee_work_schedules"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)/);
  assert.match(source, /\.from\("employee_days_off"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)/);
  assert.doesNotMatch(source, /\.from\("company_settings"\)|\.from\("attendance_deduction_settings"\)/);
});

test("attendance and deductions write the resolved company id", () => {
  const attendanceInserts = [...source.matchAll(/\.from\("attendance"\)\.insert\(\{[\s\S]*?\}\)/g)];
  assert.equal(attendanceInserts.length, 2);
  for (const insert of attendanceInserts) assert.match(insert[0], /company_id:\s*actor\.companyId/);
  const deductionInsert = source.match(/\.from\("employee_deductions"\)\.insert\(\{[\s\S]*?\}\)/);
  assert.ok(deductionInsert);
  assert.match(deductionInsert[0], /company_id:\s*actor\.companyId/);
});

test("attendance record reads and updates are scoped to the active company", () => {
  assert.match(source, /\.from\("attendance"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("employee_id", profile\.id\)/);
  const recordIdFilters = [...source.matchAll(/\.eq\("id", record\.id\)/g)];
  assert.equal(recordIdFilters.length, 3);
  for (const match of recordIdFilters) {
    assert.match(source.slice(match.index, match.index + 100), /\.eq\("company_id", actor\.companyId\)/);
  }
});

test("legacy Friday shift overrides cannot leak into other companies", () => {
  assert.match(source, /companyIdentity\.slug === "el-lithy-group"[\s\S]*?fridaySchedules\[actor\.employeeCode/);
  assert.doesNotMatch(source, /profile\.employee_code/);
});

test("attendance rejects oversized and non-object JSON bodies before tenant resolution", () => {
  assert.match(source, /readLimitedRequestBody\(req, 4096\)/);
  assert.match(source, /REQUEST_TOO_LARGE/);
  assert.match(source, /JSON\.parse\(rawBody\)/);
  assert.match(source, /Array\.isArray\(parsed\)/);
  assert.doesNotMatch(source, /await req\.json\(\)/);
  assert.ok(source.indexOf("readLimitedRequestBody(req, 4096)") < source.indexOf("resolveTenantActor("));
});

test("attendance status returns only reminder fields after company shift and company attendance reads", () => {
  const boundary = source.indexOf('    if (action === "status") {');
  const mutation = source.indexOf('    if (action === "check_in") {', boundary);
  const handler = source.slice(boundary, mutation);
  assert.ok(boundary > source.indexOf('const workEnd =') && mutation > boundary);
  assert.match(source.slice(0, boundary), /\.from\("attendance"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("employee_id", profile\.id\)/);
  assert.match(handler, /work_date: date[\s\S]*checkout_reminder_due: Boolean\(record\?\.check_in && !record\?\.check_out[\s\S]*minutes >= endMinutes/);
  assert.doesNotMatch(handler, /latitude:|longitude:|\.insert\(|\.update\(/);
});

test("offsite availability uses server task permission, approved leave, today's record and shift cutoff",()=>{
  assert.match(source,/offsite_check_in_available: Boolean\(!shiftReviewRequired && !unsupportedSchedule && offsiteAllowed && taskEnabled\("attendance_enabled", true\) &&\s*!dayOff && !record\?\.check_in && Number\.isFinite\(endMinutes\) && minutes <= endMinutes\)/);
});

test("opt-in company Attendance check depends on verified actor/company before settings and requires true",()=>{
  const gate=source.indexOf('admin.rpc("check_company_employee_attendance_module"');
  const actor=source.indexOf("const actor = tenantResolution.actor");
  const settings=source.indexOf('.from("company_workspace_settings")');
  assert.ok(gate>actor&&settings>gate);
  assert.match(source,/Deno\.env\.get\("TENANT_EMPLOYEE_ATTENDANCE_MODULE_GATE_ENABLED"\) === "true"/);
  assert.match(source,/p_actor: authData\.user\.id,\s*p_company: actor\.companyId/);
  assert.match(source,/moduleError \|\| enabled !== true/);
});

test("an expected work date from attendance preflight is checked before any attendance write",()=>{
  const source=readFileSync(new URL("../supabase/functions/employee-attendance/index.ts",import.meta.url),"utf8");
  assert.match(source,/action !== "status" && body\.expected_work_date !== undefined && body\.expected_work_date !== date[\s\S]*COMPANY_ATTENDANCE_WORK_DATE_CHANGED[\s\S]*\.from\("attendance"\)/);
});

test("company-calendar unsupported shift suppresses starts, reminders and guessed deductions without gating completion",()=>{
  assert.match(source,/unsupportedSchedule = useCompanyCalendar && !supportsSameDayAttendanceSchedule\(workStart, workEnd\)/);
  assert.match(source,/startsAttendance && unsupportedSchedule && !\(action === "check_in" && record\?\.check_in\)[\s\S]*?COMPANY_ATTENDANCE_SHIFT_REQUIRES_REVIEW/);
  assert.match(source,/checkout_reminder_due: Boolean\(record\?\.check_in && !record\?\.check_out && !unsupportedSchedule/);
  assert.match(source,/earlyMinutes = !unsupportedSchedule && minutes/);
});

test("company day guard only checks the verified employee when no exact-day record exists",()=>{
  const section=source.slice(source.indexOf("let shiftReviewRequired"),source.indexOf("const now = (useCompanyCalendar"));
  assert.match(section,/if \(useCompanyCalendar && !record && \(startsAttendance \|\| action === "status"\)\)/);
  assert.match(section,/\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("employee_id", profile\.id\)[\s\S]*?\.is\("check_out", null\)/);
  assert.match(section,/COMPANY_ATTENDANCE_OPEN_SHIFT_UNCONFIRMED/);
  assert.match(section,/shiftReviewRequired && startsAttendance[\s\S]*?COMPANY_ATTENDANCE_OPEN_SHIFT_REQUIRES_REVIEW/);
});
