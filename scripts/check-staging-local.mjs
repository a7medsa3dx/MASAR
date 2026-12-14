import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const cwd=fileURLToPath(new URL("../",import.meta.url));
const checks=[
  {name:"Preview configuration and production guard",args:["--test","tests/build-staging-preview.test.mjs"]},
  {name:"Chromium preview isolation",args:["scripts/check-staging-preview-browser.mjs"]},
  {name:"Two-company employee login, attendance, leave and reports",args:["scripts/check-company-employee-reports-browser.mjs"]},
];
let failed=false;
for(const {name,args} of checks){
  console.log("\n"+name);
  const env={
    PATH:process.env.PATH,
    TEAMHUB_PLAYWRIGHT_MODULE:process.env.TEAMHUB_PLAYWRIGHT_MODULE,
    TEAMHUB_BROWSER_SUPABASE_SDK:process.env.TEAMHUB_BROWSER_SUPABASE_SDK,
    TEAMHUB_CHROMIUM:process.env.TEAMHUB_CHROMIUM,
    TEAMHUB_TEST_EMPLOYEE_LEAVE_REQUESTS:"1",
  };
  const result=spawnSync(process.execPath,args,{cwd,env,stdio:"inherit",timeout:120000,killSignal:"SIGKILL"});
  if(result.status!==0){
    failed=true;
    console.error(name+" failed ("+(result.error?.code??result.signal??result.status)+")");
  }
}
if(failed)process.exitCode=1;
