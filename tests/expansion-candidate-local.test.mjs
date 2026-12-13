import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { assertLocalCandidate,localExpansionNativeEnv,targetFixtureEvidence,attendanceReportsFixtureEvidence,localRestoreEvidence,approvalFixtureEvidence } from "../scripts/check-expansion-candidate-local.mjs";

function fixture(t) {
  const cwd=mkdtempSync(join(tmpdir(),"th-expansion-test-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const git=(...args)=>execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init","-q","-b","main");
  git("config","user.name","Fixture");
  git("config","user.email","fixture@example.invalid");
  const commit=(value)=>{
    writeFileSync(join(cwd,"x"),value);
    git("add","x");
    git("commit","-qm",value);
    return git("rev-parse","HEAD");
  };
  const base=commit("baseline"),candidate=commit("candidate");
  return {cwd,git,commit,base,candidate};
}

test("candidate evidence only accepts the exact clean verifiable descendant",t=>{
  const {cwd,base,candidate}=fixture(t);
  assert.deepEqual(assertLocalCandidate({cwd,base,candidate}),{base,candidate,commits_ahead:1});
  assert.throws(()=>assertLocalCandidate({cwd,base,candidate:"HEAD"}),/full commit SHAs/);
  assert.throws(()=>assertLocalCandidate({cwd,base,candidate:"a".repeat(40)}),/checked-out commit/);
  writeFileSync(join(cwd,"draft.txt"),"not part of this candidate");
  assert.throws(()=>assertLocalCandidate({cwd,base,candidate}),/clean checkout/);
});
test("local evidence refuses a diverged baseline instead of calling it mergeable",t=>{
  const {cwd,base,candidate,git,commit}=fixture(t);
  git("checkout","--detach",base);
  const divergent=commit("different baseline");
  git("checkout","--detach",candidate);
  assert.throws(()=>assertLocalCandidate({cwd,base:divergent,candidate}),/not an ancestor/);
});

test("native acceptance is explicit and fails closed without absolute fixture binaries",t=>{
  assert.equal(localExpansionNativeEnv({TEAMHUB_TEST_PERSONAL_CONFIRMATION:"1",TEAMHUB_TEST_PG_MODULE:"remote"}),null);
  const nativeKeys=["TEAMHUB_TEST_EMBEDDED_POSTGRES_MODULE","TEAMHUB_TEST_PG_MODULE","TEAMHUB_TEST_POSTGREST_BINARY",
    "TEAMHUB_TEST_GOTRUE_BINARY","TEAMHUB_TEST_SUPABASE_SDK_MODULE","TEAMHUB_TEST_JPEG_JS_MODULE"];
  const local=Object.fromEntries(nativeKeys.map(key=>[key,process.execPath]));
  const src={...local,TEAMHUB_TEST_EXPANSION_NATIVE:"1",PATH:"/usr/bin",PGHOST:"production.example.invalid",
    SUPABASE_URL:"https://production.example.invalid",TEAMHUB_OPERATIONAL_DATABASE_URL:"untrusted"};
  assert.deepEqual(localExpansionNativeEnv(src),{...local,PATH:"/usr/bin",TEAMHUB_TEST_PERSONAL_CONFIRMATION:"1"});
  assert.throws(()=>localExpansionNativeEnv({...src,TEAMHUB_TEST_PG_DUMP:process.execPath}),/TEAMHUB_TEST_PG_RESTORE/);
  const pg={TEAMHUB_TEST_PG_DUMP:process.execPath,TEAMHUB_TEST_PG_RESTORE:process.execPath};
  assert.deepEqual(localExpansionNativeEnv({...src,...pg}),{...local,...pg,PATH:"/usr/bin",TEAMHUB_TEST_PERSONAL_CONFIRMATION:"1"});
  for(const value of [undefined,"https://remote.invalid","./relative","/this-fixture-does-not-exist"])
    assert.throws(()=>localExpansionNativeEnv({...src,TEAMHUB_TEST_GOTRUE_BINARY:value}),/TEAMHUB_TEST_GOTRUE_BINARY/);
});


test("target checkpoint requires the exact child proof, not a green parent alone",()=>{
  const mobile="Target confirmation UI: no save before review, verified scoped receipt, optional employee review, conflict and uncertain replies require fresh read, stale save never updates another company.";
  const audit="Private target audit: one entry per real change, no rewrite, no grants; audit failure rolls back the target.";
  assert.deepEqual(targetFixtureEvidence({status:0,stdout:mobile+"\r\n"}),{
    mobile_review_and_confirmation:"pass",
    native_reviewed_save:"not_requested",
    native_private_audit_and_rollback:"not_requested",
    native_targets_only_and_no_legacy_writes:"not_requested",
    scope:"local_fixtures_only",
  });
  const mixed=targetFixtureEvidence({status:1,stdout:mobile},{status:0,stdout:audit});
  assert.equal(mixed.mobile_review_and_confirmation,"not_confirmed");
  assert.equal(mixed.native_private_audit_and_rollback,"pass");
  assert.equal(mixed.native_reviewed_save,"not_confirmed");
  assert.equal(targetFixtureEvidence({status:0,stdout:"SKIPPED: "+mobile}).mobile_review_and_confirmation,"not_confirmed");
});

test("local release record requires separate attendance and report proof without promoting it to hosted evidence",()=>{
  const earlier="Attendance earlier-shift UI: no GPS or start, late other-workspace notice discarded, same-day actions continue.";
  const report="Employee report day: same instant yields two company dates, legacy Cairo preserved, missing/drift/revocation denied and report history unchanged.";
  const browser={status:0,stdout:earlier+"\r\n"};
  const native={status:0,stdout:report+"\n"};
  assert.equal(attendanceReportsFixtureEvidence(browser).earlier_shift_ui,"pass");
  assert.equal(attendanceReportsFixtureEvidence(browser).reports_cutover_preflight,"not_requested");
  assert.equal(attendanceReportsFixtureEvidence(browser,native).employee_report_day,"pass");
  assert.equal(attendanceReportsFixtureEvidence(browser,native).employee_report_calendar_gateway,"not_confirmed");
  assert.equal(attendanceReportsFixtureEvidence(browser,native).manager_open_shift_card,"not_confirmed");
  assert.equal(attendanceReportsFixtureEvidence({...browser,status:1},native).earlier_shift_ui,"not_confirmed");
  assert.equal(attendanceReportsFixtureEvidence({status:0,stdout:earlier+"\n"+earlier},native).earlier_shift_ui,"not_confirmed");
  assert.equal(attendanceReportsFixtureEvidence(browser,{status:0,stdout:"Skipped: "+report}).employee_report_day,"not_confirmed");
  assert.equal(attendanceReportsFixtureEvidence(browser,native).scope,"local_fixtures_only");
});

test("backup rehearsal remains unrequested or requires independent exact local proofs",()=>{
  const wave="Tenancy first-wave logical restore: separate PostgreSQL cluster restored all 52 pre-migration rows, settings, enabled hooks and grant; migrated source unchanged.";
  const attendance="Logical pg_dump/pg_restore to a separate disposable PostgreSQL cluster: restored rows, RLS and grants; source unchanged.";
  assert.equal(localRestoreEvidence(null,false).pre_tenancy_wave,"not_requested");
  assert.equal(localRestoreEvidence(null,true).pre_tenancy_wave,"not_confirmed");
  assert.equal(localRestoreEvidence({status:0,stdout:attendance},true).pre_tenancy_wave,"not_confirmed");
  assert.equal(localRestoreEvidence({status:1,stdout:wave},true).pre_tenancy_wave,"not_confirmed");
  assert.deepEqual(localRestoreEvidence({status:0,stdout:wave+"\n"+attendance},true),{
    pre_tenancy_wave:"pass",attendance_archive:"pass",production_backup:"not_verified",scope:"local_fixtures_only"
  });
});

test("release evidence requires the real browser-to-database approval proof, with no hosted credit",()=>{
  const line="Chromium > real staged review handler > real PGlite write and scoped list passed: one confirmed sale per synthetic company, stale response discarded, no duplicate and no commission fixture change.";
  assert.equal(approvalFixtureEvidence(null,false).manager_browser_through_local_sale_write,"not_requested");
  assert.equal(approvalFixtureEvidence({status:0,stdout:"browser opened"},true).manager_browser_through_local_sale_write,"not_confirmed");
  assert.equal(approvalFixtureEvidence({status:1,stdout:line},true).manager_browser_through_local_sale_write,"not_confirmed");
  assert.deepEqual(approvalFixtureEvidence({status:0,stdout:line+"\n"},true),{
    manager_browser_through_local_sale_write:"pass",production_approval_activation:"not_verified",scope:"local_fixtures_only",
  });
});
