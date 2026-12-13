import test from "node:test";
import assert from "node:assert/strict";
import {localStaffFixtureEnv,attendanceCalendarPreviewEnv,stagedOwnerControlsPreviewEnv} from "../scripts/check-staff-rollout-local.mjs";
const fixture={
  PATH:"/usr/bin",TEAMHUB_CHROMIUM:process.execPath,TEAMHUB_PLAYWRIGHT_MODULE:process.execPath,
  TEAMHUB_BROWSER_SUPABASE_SDK:process.execPath,TEAMHUB_PGLITE_MODULE:process.execPath,
};
test("local staff runner passes only local fixtures and never inherits hosted settings or secrets",()=>{
  const output=localStaffFixtureEnv({...fixture,SUPABASE_URL:"https://production.example.test",SUPABASE_SERVICE_ROLE_KEY:"not-passed",
    TEAMHUB_STAGING_SUPABASE_ORIGIN:"https://production.example.test",TEAMHUB_TEST_EMPLOYEE_LEAVE_REQUESTS:"0",TEAMHUB_TEST_ATTENDANCE_WORK_DATE:"1"});
  assert.deepEqual(output,{...fixture,TEAMHUB_TEST_EMPLOYEE_LEAVE_REQUESTS:"1",TEAMHUB_TEST_EMPLOYEE_LINKED_REPORT:"1",TEAMHUB_TEST_EMPLOYEE_REPORT_EDIT:"1",TEAMHUB_TEST_EMPLOYEE_DIRECT_CUSTOMER:"1",TEAMHUB_TEST_EMPLOYEE_ASSIGNMENT_RESPONSE:"1",TEAMHUB_TEST_EMPLOYEE_MONTHLY_SALES:"1",TEAMHUB_TEST_EMPLOYEE_SALE_APPLICATIONS:"1",TEAMHUB_TEST_EMPLOYEE_SALE_TERMS:"1",TEAMHUB_TEST_EMPLOYEE_SALE_CATEGORIES:"1",TEAMHUB_TEST_EMPLOYEE_INVITE_LINK:"1",TEAMHUB_TEST_EMPLOYEE_FIRST_INVITE:"1",TEAMHUB_TEST_EMPLOYEE_NOTEBOOK:"1",TEAMHUB_TEST_TEAM_LEADER_DASHBOARD:"1",TEAMHUB_TEST_TEAM_LEADER_ATTENDANCE:"1",TEAMHUB_TEST_PLATFORM_REGISTRY:"1"});
});
test("local staff runner rejects missing, remote or relative dependencies",()=>{
  for(const value of [undefined,"https://production.example.test","relative/demo","/unavailable/fixture"]){
    assert.throws(()=>localStaffFixtureEnv({...fixture,TEAMHUB_CHROMIUM:value}),/TEAMHUB_CHROMIUM/);
  }
});

test("only the opt-in attendance browser fixture receives the work date switch",()=>{
  assert.deepEqual(attendanceCalendarPreviewEnv,{TEAMHUB_TEST_ATTENDANCE_WORK_DATE:"1"});
  assert.ok(Object.isFrozen(attendanceCalendarPreviewEnv));
  assert.equal(localStaffFixtureEnv(fixture).TEAMHUB_TEST_ATTENDANCE_WORK_DATE,undefined);
});


test("employee note, schedule and campaign write flags exist only in the predeclared isolated child",()=>{
  assert.deepEqual(stagedOwnerControlsPreviewEnv,{...attendanceCalendarPreviewEnv,
    TEAMHUB_TEST_SCHEDULE_EDITOR:"1",TEAMHUB_TEST_CAMPAIGN_ARCHIVE:"1",TEAMHUB_TEST_EMPLOYEE_PRIVATE_NOTE:"1"});
  assert.ok(Object.isFrozen(stagedOwnerControlsPreviewEnv));
});
