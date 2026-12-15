/** Pin a clean release candidate and record evidence from local checks only. */
import {spawnSync} from "node:child_process";
import {accessSync,constants,readdirSync,statSync} from "node:fs";
import {isAbsolute} from "node:path";
import {fileURLToPath} from "node:url";

const SHA = /^[0-9a-f]{40}$/;
const root = fileURLToPath(new URL("../", import.meta.url));
const checks = [
  ["inline", ["scripts/validate-inline.mjs"]],
  ["preview", ["tests/validate-platform-preview.mjs"]],
  ["node", ["--test"]],
  ["staff", ["scripts/check-staff-rollout-local.mjs"]],
];
const fixturePaths = ["TEAMHUB_CHROMIUM", "TEAMHUB_PLAYWRIGHT_MODULE",
  "TEAMHUB_BROWSER_SUPABASE_SDK", "TEAMHUB_PGLITE_MODULE"];

const nativePaths=Object.freeze({
  TEAMHUB_TEST_EMBEDDED_POSTGRES_MODULE:constants.R_OK,
  TEAMHUB_TEST_PG_MODULE:constants.R_OK,
  TEAMHUB_TEST_POSTGREST_BINARY:constants.X_OK,
  TEAMHUB_TEST_GOTRUE_BINARY:constants.X_OK,
  TEAMHUB_TEST_SUPABASE_SDK_MODULE:constants.R_OK,
  TEAMHUB_TEST_JPEG_JS_MODULE:constants.R_OK,
});

const restorePathKeys=["TEAMHUB_TEST_PG_DUMP","TEAMHUB_TEST_PG_RESTORE"];

export function localExpansionNativeEnv(source={}){
  if(source.TEAMHUB_TEST_EXPANSION_NATIVE!=="1")return null;
  const env={PATH:source.PATH??"",TEAMHUB_TEST_PERSONAL_CONFIRMATION:"1"};
  const binaryChecks=Object.entries(nativePaths);
  if(restorePathKeys.some(key=>source[key]!==undefined)){
    for(const key of restorePathKeys)binaryChecks.push([key,constants.X_OK]);
  }
  for(const [key,mode] of binaryChecks){
    const path=source[key];
    if(typeof path!=="string"||!isAbsolute(path))throw Error(key+" must be an absolute local file for native acceptance.");
    try{if(!statSync(path).isFile())throw Error("Not a file");accessSync(path,mode);}
    catch{throw Error(key+" is missing or not usable for native acceptance.");}
    env[key]=path;
  }
  return Object.freeze(env);
}

function git(cwd,args) {
  return spawnSync("git",args,{
    cwd, encoding:"utf8", timeout:30000,
    env:{PATH:process.env.PATH,GIT_NO_REPLACE_OBJECTS:"1",GIT_OPTIONAL_LOCKS:"0"},
  });
}

function readGit(cwd,args) {
  const out=git(cwd,args);
  if(out.status!==0) throw new Error("Could not read checkout metadata: "+args[0]+".");
  return out.stdout.trim();
}

export function assertLocalCandidate({cwd,base,candidate}) {
  if(!SHA.test(base??"")||!SHA.test(candidate??"")||base===candidate)
    throw new Error("Provide two distinct full commit SHAs for baseline and candidate.");
  if(readGit(cwd,["rev-parse","--is-shallow-repository"])!=="false")
    throw new Error("Fetch full history before measuring the baseline.");
  if(readGit(cwd,["rev-parse","HEAD"])!==candidate)
    throw new Error("The checked-out commit does not match the requested candidate.");
  if(readGit(cwd,["status","--porcelain=v1","--untracked-files=all"]))
    throw new Error("Use a clean checkout for the candidate. Store logs outside it.");
  if(git(cwd,["merge-base","--is-ancestor",base,candidate]).status!==0)
    throw new Error("The requested baseline is missing or is not an ancestor of the candidate.");
  const commitsAhead=Number(readGit(cwd,["rev-list","--count",base+".."+candidate]));
  if(!Number.isSafeInteger(commitsAhead)||commitsAhead<1) throw new Error("Could not measure the candidate.");
  return {base,candidate,commits_ahead:commitsAhead};
}

// A parent suite can exit successfully while skipping an optional child fixture.
const targetProof = Object.freeze({
  mobile_review_and_confirmation: "Target confirmation UI: no save before review, verified scoped receipt, optional employee review, conflict and uncertain replies require fresh read, stale save never updates another company.",
  native_reviewed_save: "Real local user bearer target save: one concurrent reviewed write, stale and closed denied, exact cents, and no cross-company changes.",
  native_private_audit_and_rollback: "Private target audit: one entry per real change, no rewrite, no grants; audit failure rolls back the target.",
  native_targets_only_and_no_legacy_writes: "Reviewed monthly targets: Targets-only company, exactly one concurrent update, stale and closed months denied, employee eligibility, no legacy or grants.",
});

// Parent exit codes are insufficient: require each isolated workflow's completed proof.
const attendanceReportsProofs=Object.freeze({
  "browser": {
    "earlier_shift_ui": "Attendance earlier-shift UI: no GPS or start, late other-workspace notice discarded, same-day actions continue.",
    "manager_open_shift_card": "Manager attendance open-shift review card: separate current date, capped and unresolved counts, two verified workspaces, expired reply and revoked access cleared."
  },
  "native": {
    "attendance_start_schema": "Attendance start schema preflight: typed columns, generated ID, exact full tenant key, insert hook/ACL drift, no attendance changes and no rollout permission.",
    "manager_open_shift_summary": "Open shift review summary: owner/admin exact company, earlier versus unresolved, bounded counts, legacy and revocation denied, no records or coordinates exposed or written.",
    "employee_report_day": "Employee report day: same instant yields two company dates, legacy Cairo preserved, missing/drift/revocation denied and report history unchanged.",
    "reports_cutover_preflight": "Reports cutover preflight: bounded two-day aggregates, duplicate candidates, campaign set and exceptions, hidden under filtered RLS, no writes or release approval.",
    "earlier_shift_edge": "Company attendance earlier shift guard: exact company midnight, prior or unknown date blocks new starts, no automatic close, same-day replay/checkout and tenant scope preserved.",
    "employee_report_calendar_gateway": "Employee report calendar through actual local Auth, SDK and PostgREST: exact server day and workspace, legacy Cairo, missing zone and revoked employee denied, report rows unchanged.",
    "manager_open_shift_gateway": "Open shift review through actual local Auth, SDK and PostgREST: each approved company sees only counts, frontline/lead/revoked denied, no writes or sensitive data."
  }
});

function exactFixtureProof(execution,line){
  if(execution===null)return "not_requested";
  const lines=(execution?.stdout??"").split(/\r?\n/);
  return execution?.status===0&&lines.filter(item=>item===line).length===1?"pass":"not_confirmed";
}

export function attendanceReportsFixtureEvidence(staff,native=null) {
  return Object.fromEntries([
    ...Object.entries(attendanceReportsProofs.browser).map(([key,line])=>[key,exactFixtureProof(staff,line)]),
    ...Object.entries(attendanceReportsProofs.native).map(([key,line])=>[key,exactFixtureProof(native,line)]),
    ["scope","local_fixtures_only"],
  ]);
}

const approvalProof="Chromium > real staged review handler > real PGlite write and scoped list passed: one confirmed sale per synthetic company, stale response discarded, no duplicate and no commission fixture change.";
export function approvalFixtureEvidence(execution,requested) {
  return {
    manager_browser_through_local_sale_write:requested?exactFixtureProof(execution??{},approvalProof):"not_requested",
    production_approval_activation:"not_verified",
    scope:"local_fixtures_only",
  };
}

const tenancyRestoreProof="Tenancy first-wave logical restore: separate PostgreSQL cluster restored all 52 pre-migration rows, settings, enabled hooks and grant; migrated source unchanged.";
const attendanceRestoreProof="Logical pg_dump/pg_restore to a separate disposable PostgreSQL cluster: restored rows, RLS and grants; source unchanged.";

export function localRestoreEvidence(nativeExecution,requested) {
  return {
    pre_tenancy_wave:requested?exactFixtureProof(nativeExecution??{},tenancyRestoreProof):"not_requested",
    attendance_archive:requested?exactFixtureProof(nativeExecution??{},attendanceRestoreProof):"not_requested",
    production_backup:"not_verified",
    scope:"local_fixtures_only",
  };
}

export function targetFixtureEvidence(staff,native=null) {
  const prove=(execution,line)=>{
    if(execution===null)return "not_requested";
    const lines=(execution.stdout??"").split(/\r?\n/);
    return execution.status===0&&lines.includes(line)?"pass":"not_confirmed";
  };
  return {
    mobile_review_and_confirmation:prove(staff,targetProof.mobile_review_and_confirmation),
    native_reviewed_save:prove(native,targetProof.native_reviewed_save),
    native_private_audit_and_rollback:prove(native,targetProof.native_private_audit_and_rollback),
    native_targets_only_and_no_legacy_writes:prove(native,targetProof.native_targets_only_and_no_legacy_writes),
    scope:"local_fixtures_only",
  };
}

function echoFixtureOutput(execution){
  process.stderr.write(execution.stdout??"");
  process.stderr.write(execution.stderr??"");
  if(execution.error)console.error(execution.error.message);
}

function run(base,candidate) {
  const pinned=assertLocalCandidate({cwd:root,base,candidate});
  const tests=readdirSync(new URL("../tests/",import.meta.url))
    .filter(name=>/^[a-z\d][\w.-]+\.test\.mjs$/.test(name)).sort()
    .map(name=>"tests/"+name);
  if(!tests.length)throw new Error("No checked-in Node test files were found.");
  const env={PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR};
  for(const key of fixturePaths) if(process.env[key])env[key]=process.env[key];
  const nativeEnv=localExpansionNativeEnv(process.env);
  if(nativeEnv)env.TEAMHUB_APPROVAL_NATIVE_MODULE=nativeEnv.TEAMHUB_TEST_EMBEDDED_POSTGRES_MODULE;
  const approvalRequested=["TEAMHUB_CHROMIUM","TEAMHUB_PLAYWRIGHT_MODULE","TEAMHUB_PGLITE_MODULE"]
    .every(key=>Boolean(env[key]));
  const evidence={...pinned,kind:"local_synthetic_only",suites:{},
    isolated_staging:"not_verified",
    release_gates:{
      hosted_auth_rls_storage:"not_verified",
      employee_sale_writer_matching_schema_and_behavior:"not_verified",
      tenant_attendance_calendar_hosted:"not_verified",
      monthly_target_hosted_schema_defaults_precision_and_legacy_triggers:"not_verified",
      monthly_target_browser_and_api_activation:"not_attempted",
      monthly_target_all_enabled_writers_use_reviewed_gateway:"not_verified",
      existing_overnight_shifts_at_cutover:"not_verified",
      tenant_attendance_manager_notifications:"not_enabled",
      production_rollout:"not_attempted",
    },
    merge_or_release_ready:false};

  let staffExecution,nativeExecution=null;
  for(const [key,args] of checks){
    console.error("\nLocal candidate check: "+key);
    const execution=spawnSync(process.execPath,key==="node"?[...args,...tests]:args,{
      cwd:root,env,stdio:key==="staff"?["ignore","pipe","pipe"]:["ignore",2,2],
      encoding:"utf8",maxBuffer:8*1024*1024,timeout:key==="staff"?600000:120000,killSignal:"SIGKILL",
    });
    if(key==="staff"){staffExecution=execution;echoFixtureOutput(execution);}
    evidence.suites[key]=execution.status===0?"pass":"fail";
  }
  if(nativeEnv){
    console.error("\nLocal candidate check: native disposable Auth + PostgREST");
    nativeExecution=spawnSync(process.execPath,["scripts/check-operational-postgres-isolated.mjs"],{
      cwd:root,env:nativeEnv,stdio:["ignore","pipe","pipe"],encoding:"utf8",
      maxBuffer:8*1024*1024,timeout:180000,killSignal:"SIGKILL",
    });
    echoFixtureOutput(nativeExecution);
    evidence.suites.native_auth_postgrest=nativeExecution.status===0?"pass":"fail";
  }else evidence.suites.native_auth_postgrest="not_requested";
  let approvalExecution=null;
  if(approvalRequested){
    console.error("\nLocal candidate check: manager sale approval browser + SQL");
    approvalExecution=spawnSync(process.execPath,["scripts/check-company-sale-approval-end-to-end.mjs"],{
      cwd:root,env,stdio:["ignore","pipe","pipe"],encoding:"utf8",
      maxBuffer:2*1024*1024,timeout:120000,killSignal:"SIGKILL",
    });
    echoFixtureOutput(approvalExecution);
  }
  evidence.approval_workflow_evidence=approvalFixtureEvidence(approvalExecution,approvalRequested);
  evidence.suites.manager_approval=approvalExecution
    ? (evidence.approval_workflow_evidence.manager_browser_through_local_sale_write==="pass"?"pass":"fail")
    : "not_requested";
  evidence.attendance_calendar_evidence={
    browser_employee_manager_and_history:evidence.suites.staff==="pass"?"pass":"not_confirmed",
    native_employee_edge:evidence.suites.native_auth_postgrest,
    scope:"local_fixtures_only",
  };
  evidence.attendance_reports_workflow_evidence=attendanceReportsFixtureEvidence(staffExecution,nativeExecution);
  const missingAttendanceReportsEvidence=Object.values(evidence.attendance_reports_workflow_evidence).includes("not_confirmed");
  if(missingAttendanceReportsEvidence)console.error("Required local attendance or report workflow evidence was not confirmed.");
  evidence.monthly_target_evidence=targetFixtureEvidence(staffExecution,nativeExecution);
  const missingTargetEvidence=Object.values(evidence.monthly_target_evidence).includes("not_confirmed");
  if(missingTargetEvidence)console.error("Required fixture evidence for monthly targets was not confirmed.");
  evidence.logical_restore_evidence=localRestoreEvidence(nativeExecution, Boolean(nativeEnv?.TEAMHUB_TEST_PG_DUMP));
  const missingRestoreEvidence=Object.values(evidence.logical_restore_evidence).includes("not_confirmed");
  if(missingRestoreEvidence)console.error("Required local logical restore evidence was not confirmed.");
  assertLocalCandidate({cwd:root,base,candidate});
  console.log(JSON.stringify(evidence,null,2));
  if(missingTargetEvidence||missingAttendanceReportsEvidence||missingRestoreEvidence||Object.values(evidence.suites).includes("fail"))process.exitCode=1;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    const [base,candidate]=process.argv.slice(2);
    if(process.argv.length!==4)throw new Error("Usage: node scripts/check-expansion-candidate-local.mjs BASE_SHA CANDIDATE_SHA");
    run(base,candidate);
  }catch(error){console.error(error.message);process.exitCode=1;}
}
