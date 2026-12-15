import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {captureCompanyAttendanceScope, loadCompanyAttendanceToday, performCompanyAttendanceAction, loadCompanyCheckoutReminder, loadCompanyAttendanceHistoryCalendar} from "../platform/company-attendance-client.mjs";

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

test("opt-in attendance uses the explicit server day, pins the session and sends the expected date", async () => {
  const scope = captureCompanyAttendanceScope(makeProvider(), employeeId);
  const serverDate = "2031-01-02", filters=[], invocations=[];
  const query={select:()=>query,eq:(...args)=>(filters.push(args),query),maybeSingle:async()=>({data:{attendance_type:"offsite"}})};
  const supabase={
    auth:{getSession:async()=>({data:{session:{user:{id:employeeId},access_token:"fixture-signed-session"}}})},
    functions:{invoke:async(name,request)=>{
      invocations.push(request);
      assert.equal(name,"employee-attendance");
      return {data:{success:true,company_id:companyId,work_date:serverDate,checkout_reminder_due:true,offsite_check_in_available:false}};
    }},
    from:name => (assert.equal(name,"attendance"),query)
  };
  const preflight=await loadCompanyAttendanceToday({supabase,scope,workDate:"2031-01-01",useServerDate:true});
  assert.equal(preflight.workDate,serverDate);
  assert.equal(preflight.record.attendance_type,"offsite");
  assert.deepEqual(filters,[["company_id",companyId],["employee_id",employeeId],["work_date",serverDate]]);
  assert.equal((await performCompanyAttendanceAction({supabase,scope,action:"check_out",workDate:preflight.workDate,token:preflight.token})).current,true);
  assert.equal(invocations[1].body.expected_work_date,serverDate);
  assert.ok(invocations.every(request=>request.headers.Authorization==="Bearer fixture-signed-session"));
});

test("opt-in date has no fallback on failure, and ignores stale workspace or same-user session replacement", async () => {
  for(const scenario of ["wrong-company","invalid-date","fetch-error","switch-company","reauthenticate"]){
    const provider=makeProvider(),scope=captureCompanyAttendanceScope(provider,employeeId);
    let token="initial";
    const supabase={
      auth:{getSession:async()=>({data:{session:{user:{id:employeeId},access_token:token}}})},
      from:()=>assert.fail("must not query attendance from an unverified day"),
      functions:{invoke:async()=>{
        if(scenario==="switch-company"){
          provider.snap.company.active={id:secondId};
          provider.snap.gate.companyId=secondId;
        }
        if(scenario==="reauthenticate")token="replacement";
        if(scenario==="fetch-error")return {error:new Error("fixture status failed")};
        return {data:{success:true,company_id:scenario==="wrong-company"?secondId:companyId,
          work_date:scenario==="invalid-date"?"2031-02-31":"2031-02-28",checkout_reminder_due:true,offsite_check_in_available:false}};
      }}
    };
    const reading=loadCompanyAttendanceToday({supabase,scope,workDate:"2031-02-27",useServerDate:true});
    if(["switch-company","reauthenticate"].includes(scenario)) assert.deepEqual(await reading,{current:false,record:null});
    else await assert.rejects(reading,/work date|fixture status failed/);
  }
});

test("history calendar is a minimal, token-bound reply from the selected workspace",async()=>{
  const scope=captureCompanyAttendanceScope(makeProvider(),employeeId);
  let token="fixture", mode="valid";
  const supabase={
    auth:{getSession:async()=>({data:{session:{user:{id:employeeId},access_token:token}}})},
    functions:{invoke:async(name,request)=>{
      assert.equal(name,"employee-attendance");
      assert.deepEqual(request,{headers:{Authorization:"Bearer fixture"},body:{action:"history_calendar",company_id:companyId}});
      if(mode==="reauthenticate")token="replaced";
      return {data:{success:true,company_id:mode==="wrong"?secondId:companyId,
        work_date:"2031-01-01",time_zone:mode==="offset"?"+14:00":"Pacific/Kiritimati",ignored:"Fixture only"}};
    }}
  };
  assert.deepEqual(await loadCompanyAttendanceHistoryCalendar({supabase,scope}),{workDate:"2031-01-01",timeZone:"Pacific/Kiritimati"});
  for(const bad of ["offset","wrong"]){
    mode=bad;
    await assert.rejects(loadCompanyAttendanceHistoryCalendar({supabase,scope}),/confirm the attendance history calendar/);
  }
  mode="reauthenticate";
  assert.equal(await loadCompanyAttendanceHistoryCalendar({supabase,scope}),null);
});

test("verified prior-shift status cannot expose another company's flag or disable today's completion",async()=>{
  const scope=captureCompanyAttendanceScope(makeProvider(),employeeId),work_date="2031-01-02";
  let record=null,extra={prior_shift_review_required:true},company_id=companyId;
  const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:record})};
  const supabase={
    auth:{getSession:async()=>({data:{session:{user:{id:employeeId},access_token:"fixture"}}})},
    functions:{invoke:async()=>({data:{success:true,company_id,work_date,checkout_reminder_due:false,
      offsite_check_in_available:false,...extra}})},from:()=>query,
  };
  const read=()=>loadCompanyAttendanceToday({supabase,scope,useServerDate:true});
  assert.equal((await read()).priorShiftReview,true);
  record={check_in:"2031-01-02T10:00:00.000Z"};
  assert.equal((await read()).priorShiftReview,false);
  record=null;extra={};
  assert.equal((await read()).priorShiftReview,false);
  for(const invalid of [{prior_shift_review_required:"true"},{prior_shift_review_required:true,offsite_check_in_available:true}]){
    extra=invalid;
    await assert.rejects(read(),/work date/);
  }
  extra={prior_shift_review_required:true};company_id=secondId;
  await assert.rejects(read(),/work date/);
});
