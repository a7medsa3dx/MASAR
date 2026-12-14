import test from "node:test";
import assert from "node:assert/strict";
import {toLegacyCompanyEmployee,toLegacyCompanyEmployees} from "../platform/company-member-admin-roster-adapter.mjs";
test("maps tenant membership fields into the existing operational employee shape",()=>{const result=toLegacyCompanyEmployee({id:"user-1",full_name:"Ahmed",employee_code:"A-10",job_title:"Sales",avatar_url:"https://example.test/a.png",active:false});assert.deepEqual(result,{id:"user-1",full_name:"Ahmed",employee_code:"A-10",job_title:"Sales",avatar_url:"https://example.test/a.png",active:false});assert.equal(Object.isFrozen(result),true);});
test("maps every roster row and preserves suspended membership state",()=>{const result=toLegacyCompanyEmployees([{id:"u1",active:true},{id:"u2",active:false}]);assert.deepEqual(result.map(x=>x.active),[true,false]);assert.equal(Object.isFrozen(result),true);});
test("rejects malformed rows instead of silently falling back to global profiles",()=>{assert.throws(()=>toLegacyCompanyEmployee({id:"u1",active:"false"}),/Invalid company employee roster row/);assert.throws(()=>toLegacyCompanyEmployees({}),/must be an array/);});
