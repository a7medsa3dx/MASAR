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

export function localExpansionNativeEnv(source={}){
  if(source.TEAMHUB_TEST_EXPANSION_NATIVE!=="1")return null;
  const env={PATH:source.PATH??"",TEAMHUB_TEST_PERSONAL_CONFIRMATION:"1"};
  for(const [key,mode] of Object.entries(nativePaths)){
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

function run(base,candidate) {
  const pinned=assertLocalCandidate({cwd:root,base,candidate});
  const tests=readdirSync(new URL("../tests/",import.meta.url))
    .filter(name=>/^[a-z\d][\w.-]+\.test\.mjs$/.test(name)).sort()
    .map(name=>"tests/"+name);
  if(!tests.length)throw new Error("No checked-in Node test files were found.");
  const env={PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR};
  for(const key of fixturePaths) if(process.env[key])env[key]=process.env[key];
  const nativeEnv=localExpansionNativeEnv(process.env);
  const evidence={...pinned,kind:"local_synthetic_only",suites:{},
    isolated_staging:"not_verified",
    release_gates:{
      hosted_auth_rls_storage:"not_verified",
      employee_sale_writer_matching_schema_and_behavior:"not_verified",
      tenant_attendance_calendar_hosted:"not_verified",
      existing_overnight_shifts_at_cutover:"not_verified",
      tenant_attendance_manager_notifications:"not_enabled",
      production_rollout:"not_attempted",
    },
    merge_or_release_ready:false};

  for(const [key,args] of checks){
    console.error("\nLocal candidate check: "+key);
    const execution=spawnSync(process.execPath,key==="node"?[...args,...tests]:args,{
      cwd:root,env,stdio:["ignore",2,2],timeout:key==="staff"?600000:120000,killSignal:"SIGKILL",
    });
    evidence.suites[key]=execution.status===0?"pass":"fail";
  }
  if(nativeEnv){
    console.error("\nLocal candidate check: native disposable Auth + PostgREST");
    const execution=spawnSync(process.execPath,["scripts/check-operational-postgres-isolated.mjs"],{
      cwd:root,env:nativeEnv,stdio:["ignore",2,2],timeout:180000,killSignal:"SIGKILL",
    });
    evidence.suites.native_auth_postgrest=execution.status===0?"pass":"fail";
  }else evidence.suites.native_auth_postgrest="not_requested";
  evidence.attendance_calendar_evidence={
    browser_employee_manager_and_history:evidence.suites.staff==="pass"?"pass":"not_confirmed",
    native_employee_edge:evidence.suites.native_auth_postgrest,
    scope:"local_fixtures_only",
  };
  assertLocalCandidate({cwd:root,base,candidate});
  console.log(JSON.stringify(evidence,null,2));
  if(Object.values(evidence.suites).includes("fail"))process.exitCode=1;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    const [base,candidate]=process.argv.slice(2);
    if(process.argv.length!==4)throw new Error("Usage: node scripts/check-expansion-candidate-local.mjs BASE_SHA CANDIDATE_SHA");
    run(base,candidate);
  }catch(error){console.error(error.message);process.exitCode=1;}
}
