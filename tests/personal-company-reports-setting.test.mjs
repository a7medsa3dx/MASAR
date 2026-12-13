import assert from "node:assert/strict";
import test from "node:test";
import {projectReportsSetting} from "../platform/personal-company-reports-setting.mjs";

const company="00000000-0000-4000-8000-000000000002";
const base={company_id:company,module_key:"reports"};
test("Reports setting projection distinguishes off and missing and preserves the exact UTC revision",()=>{
  const changed_at="2026-12-01T00:00:00.123456+00:00";
  assert.deepEqual(projectReportsSetting({...base,enabled:false,changed_at},company),{enabled:false,at:changed_at});
  assert.deepEqual(projectReportsSetting({...base,enabled:null,changed_at:null},company),{enabled:null,at:null});
  for(const row of [{...base,company_id:"other",enabled:false,changed_at},
    {...base,module_key:"sales",enabled:false,changed_at},{...base,enabled:null,changed_at},
    {...base,enabled:true,changed_at:null},{...base,enabled:false,changed_at:"2026-02-31T00:00:00Z"},
    {...base,enabled:false,changed_at:"2026-12-01T02:00:00+02:00"}])
    assert.equal(projectReportsSetting(row,company),null);
});
