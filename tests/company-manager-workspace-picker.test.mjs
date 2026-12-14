import assert from "node:assert/strict";
import test from "node:test";
import {installManagerWorkspacePicker,projectManagerWorkspaceChoices} from "../platform/company-manager-workspace-picker.mjs";

const user="fixture-admin";
const north={id:"north",name:"North",role:"admin"};
const south={id:"south",name:"South",role:"owner"};
const employeeOnly={id:"employee",name:"Employee workspace",role:"member"};
const leadOnly={id:"lead",name:"Lead workspace",role:"team_leader"};

function state(){
  return {authStatus:"authenticated",userId:user,gate:{allowed:true,decision:"open_dashboard",companyId:north.id,role:north.role},
    company:{active:{actor:{user_id:user,company_id:north.id,role:north.role},company:north},
      companies:[north,south,employeeOnly,leadOnly]}};
}
test("manager picker separates the verified current workspace from owner/admin alternatives",()=>{
  assert.deepEqual(projectManagerWorkspaceChoices(state(),user),{active:north,choices:[south]});
});
test("manager picker has no projection during recheck, on revocation, or on identity mismatch",()=>{
  const current=state();
  for(const gate of [{decision:"wait",allowed:false},{decision:"blocked",allowed:false},{...current.gate,role:"member"}]){
    assert.equal(projectManagerWorkspaceChoices({...current,gate},user),null);
  }
  assert.equal(projectManagerWorkspaceChoices(current,"different-user"),null);
  assert.equal(projectManagerWorkspaceChoices({...current,authStatus:"unauthenticated"},user),null);
  const forged=state();forged.company.active.company=south;
  assert.equal(projectManagerWorkspaceChoices(forged,user),null);
});
test("manager picker does not touch DOM or provider unless explicitly enabled",()=>{
  const windowRef={get document(){throw Error("must not touch DOM");}};
  assert.equal(installManagerWorkspacePicker({windowRef,provider:{enabled:true}}),null);
  assert.equal(installManagerWorkspacePicker({windowRef,provider:{enabled:false},enabled:true}),null);
});
