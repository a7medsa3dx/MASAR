/** One local fixture pass; never a hosted staging or release approval. */
import {spawnSync} from "node:child_process";
import {accessSync, constants} from "node:fs";
import {isAbsolute} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../",import.meta.url));

const localPaths=Object.freeze({
  TEAMHUB_CHROMIUM: constants.X_OK,
  TEAMHUB_PLAYWRIGHT_MODULE: constants.R_OK,
  TEAMHUB_BROWSER_SUPABASE_SDK: constants.R_OK,
  TEAMHUB_PGLITE_MODULE: constants.R_OK,
});
export const attendanceCalendarPreviewEnv=Object.freeze({TEAMHUB_TEST_ATTENDANCE_WORK_DATE:"1"});
export const stagedOwnerControlsPreviewEnv=Object.freeze({...attendanceCalendarPreviewEnv,
  TEAMHUB_TEST_SCHEDULE_EDITOR:"1",TEAMHUB_TEST_CAMPAIGN_ARCHIVE:"1",TEAMHUB_TEST_EMPLOYEE_PRIVATE_NOTE:"1"});
const checks=[
  ["Preview production guard","--test","tests/build-staging-preview.test.mjs"],
  ["Preview isolation (Chromium)","scripts/check-staging-preview-browser.mjs"],
  ["Employee login, attendance, leave and reports (Chromium)","scripts/check-company-employee-reports-browser.mjs"],
  ["Employee company calendar and reviewed owner controls (Chromium)","scripts/check-company-employee-reports-browser.mjs",stagedOwnerControlsPreviewEnv],
  ["Manager employee accounts (Chromium)","scripts/check-company-staff-roster-browser.mjs"],
  ["Manager team creation (Chromium)","scripts/check-company-team-create-browser.mjs"],
  ["Manager team staff list (Chromium)","scripts/check-company-team-staff-browser.mjs"],
  ["Manager attendance and company calendar (Chromium)","scripts/check-company-manager-attendance-browser.mjs"],
  ["Employee attendance history and company calendar (Chromium)","scripts/check-company-employee-attendance-history-browser.mjs"],
  ["Manager leave decisions (Chromium)","scripts/check-company-leave-review-browser.mjs"],
  ["Manager report CSV and changing access (Chromium)","scripts/check-company-manager-report-export-browser.mjs"],
  ["Manager report exemptions (Chromium)","scripts/check-company-report-exemption-browser.mjs"],
  ["Manager completed-sales app filter (Chromium)","scripts/check-company-customer-execution-filter-browser.mjs"],
  ["Manager sale request refresh (Chromium)","scripts/check-company-sale-request-refresh-browser.mjs"],
  ["Employee Account username scope (Chromium)","scripts/check-company-employee-account-browser.mjs"],
  ["Employee employment agreement summary (Chromium)","scripts/check-employee-employment-summary-browser.mjs"],
  ["Employment manager finance presentation (Chromium)","scripts/check-employment-finance-presentation-browser.mjs"],
  ["Employee assigned projects preview (Chromium)","scripts/check-employee-assigned-projects-browser.mjs"],
  ["Employee notes, tasks and workspace-switch recovery (Chromium)","scripts/check-company-employee-notebook-browser.mjs"],
  ["Global and company messaging separation (Chromium)","scripts/check-messaging-release-browser.mjs"],
  ["Sign-in restoration and exact company selection (Chromium)","scripts/check-company-session-startup-browser.mjs"],
  ["Accepted invitation and dashboard recovery (Chromium)","scripts/check-company-invite-handoff-browser.mjs"],
  ["Personal onboarding, finance settings and company interest (Chromium)","tests/personal-account-browser.mjs"],
  ["Tenant SQL rules (synthetic local databases)","scripts/check-teamhub-sql-local.mjs"],
];

export function localStaffFixtureEnv(env={}){
  const safe={PATH:env.PATH??"",TEAMHUB_TEST_EMPLOYEE_LEAVE_REQUESTS:"1",TEAMHUB_TEST_EMPLOYEE_LINKED_REPORT:"1",TEAMHUB_TEST_EMPLOYEE_REPORT_EDIT:"1",TEAMHUB_TEST_EMPLOYEE_DIRECT_CUSTOMER:"1",TEAMHUB_TEST_EMPLOYEE_ASSIGNMENT_RESPONSE:"1",TEAMHUB_TEST_EMPLOYEE_MONTHLY_SALES:"1",TEAMHUB_TEST_EMPLOYEE_SALE_APPLICATIONS:"1",TEAMHUB_TEST_EMPLOYEE_SALE_TERMS:"1",TEAMHUB_TEST_EMPLOYEE_SALE_CATEGORIES:"1",TEAMHUB_TEST_EMPLOYEE_INVITE_LINK:"1",TEAMHUB_TEST_EMPLOYEE_FIRST_INVITE:"1",TEAMHUB_TEST_EMPLOYEE_NOTEBOOK:"1",TEAMHUB_TEST_TEAM_LEADER_DASHBOARD:"1",TEAMHUB_TEST_TEAM_LEADER_ATTENDANCE:"1",TEAMHUB_TEST_PLATFORM_REGISTRY:"1"};
  for(const [key,mode] of Object.entries(localPaths)){
    const value=env[key];
    if(typeof value!=="string"||!isAbsolute(value))throw new Error(key+" must point to an absolute local file.");
    try{accessSync(value,mode);}catch{throw new Error(key+" is not available or lacks permission.");}
    safe[key]=value;
  }
  return Object.freeze(safe);
}

export function runStaffRolloutChecks(source=process.env){
  const env=localStaffFixtureEnv(source);
  let passed=0;
  for(const [label,...args] of checks){
    // Only this runner's single predeclared loopback fixture may override the default.
    const childEnv=args.at(-1)===stagedOwnerControlsPreviewEnv ? {...env,...args.pop()} : env;
    console.log("\n"+label);
    const result=spawnSync(process.execPath,args,{cwd:root,env:childEnv,stdio:"inherit",timeout:120000,killSignal:"SIGKILL"});
    if(result.status===0)passed++;
    else console.error("Failed: "+label+" ("+(result.error?.code??result.signal??result.status)+")");
  }
  console.log(`\nLocal staff readiness: ${passed}/${checks.length} passed. Hosted Auth, RLS and Storage are not verified.`);
  return passed===checks.length;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    if(process.argv.length!==2)throw new Error("This runner does not accept URLs or application arguments.");
    if(!runStaffRolloutChecks())process.exitCode=1;
  }catch(error){console.error(error.message);process.exitCode=1;}
}
