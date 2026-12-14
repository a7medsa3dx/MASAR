import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {installCompanyStaffRoster,projectStaffRoster} from "../platform/company-staff-roster-view.mjs";
const id="00000000-0000-4000-8000-000000000001";
test("staff roster shows minimal company fields and retains suspended memberships",()=>{
  assert.deepEqual(projectStaffRoster([{id,full_name:" Fixture ",employee_code:"003",job_title:" Support ",active:false,username:"Not exposed"}]),
    [{id,revision:null,name:"Fixture",code:"003",job:"Support",active:false}]);
});
test("malformed or duplicated identities reject the entire roster",()=>{
  assert.throws(()=>projectStaffRoster([{id,active:true},{id,active:false}]),/Invalid staff/);
  assert.throws(()=>projectStaffRoster([{id,active:"true"}]),/Invalid staff/);
});
test("staff panel mounts through actual tenant bootstrap but is disabled unless explicitly opted in",()=>{
  const provider={enabled:true,getSnapshot(){throw Error("closed by default");}};
  assert.equal(installCompanyStaffRoster({windowRef:{},provider}),null);
  const bootstrap=readFileSync(new URL("../platform/legacy-company-context-bootstrap.mjs",import.meta.url),"utf8");
  assert.match(bootstrap,/if \(provider\.enabled\) windowRef\.teamHubCompanyStaffRoster = installCompanyStaffRoster\(\{\s*windowRef,provider,supabase,sectionId:"companyStaffSection"\s*\}\)/);
});
