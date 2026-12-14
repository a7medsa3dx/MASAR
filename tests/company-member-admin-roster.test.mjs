import test from "node:test";
import assert from "node:assert/strict";
import { buildCompanyMemberAdminRoster } from "../platform/company-member-admin-roster.mjs";
const actor={userId:"admin-1",companyId:"co-1",accountStatus:"active",membershipStatus:"active",role:"owner"};
const company={id:"co-1",status:"active"};
const profilesById={
 "u-active":{id:"u-active",active:true,account_status:"active",full_name:"Active",username:"active"},
 "u-paused":{id:"u-paused",active:true,account_status:"active",full_name:"Paused",username:"paused"},
 "u-global":{id:"u-global",active:false,account_status:"suspended",full_name:"Global suspended"}
};
test("admin roster includes suspended memberships without requiring directory consent",()=>{
 const result=buildCompanyMemberAdminRoster({actor,company,profilesById,memberships:[
  {user_id:"u-active",company_id:"co-1",role:"member",status:"active",employee_directory_consent:false,employee_code:"A1",updated_at:"2026-12-11T10:00:00.123456+00:00",display_name:"Active",job_title:"Sales"},
  {user_id:"u-paused",company_id:"co-1",role:"member",status:"suspended",employee_directory_consent:false,employee_code:"A2",display_name:"Paused"},
  {user_id:"u-global",company_id:"co-1",role:"member",status:"active"}
 ]});
 assert.equal(result.ok,true); assert.deepEqual(result.employees.map(x=>[x.id,x.active]),[["u-active",true],["u-paused",false]]);
 assert.equal(result.employees[1].employee_code,"A2"); assert.equal(result.employees[0].job_title,"Sales");
 assert.equal(result.employees[0].revision,"2026-12-11T10:00:00.123456+00:00");
 assert.equal(result.employees[1].revision,null);
});
test("fails closed for non-admin roles and mismatched companies",()=>{
 assert.equal(buildCompanyMemberAdminRoster({actor:{...actor,role:"manager"},company,profilesById,memberships:[]}).ok,false);
 assert.equal(buildCompanyMemberAdminRoster({actor,company:{...company,id:"co-2"},profilesById,memberships:[]}).ok,false);
});
test("ignores cross-company, privileged, invalid-status and duplicate rows",()=>{
 const row={user_id:"u-active",company_id:"co-1",role:"member",status:"active"};
 const result=buildCompanyMemberAdminRoster({actor,company,profilesById,memberships:[row,{...row,company_id:"co-2"},{...row,role:"admin"},{...row,status:"left"},row]});
 assert.equal(result.employees.length,1);
});
