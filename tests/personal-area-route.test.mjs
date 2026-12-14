import test from "node:test";
import assert from "node:assert/strict";
import {resolvePersonalAreaRoute} from "../platform/personal-area-route.mjs";
import {resolveCompanyDashboardGate} from "../platform/company-dashboard-gate.mjs";

const userId="10000000-0000-4000-8000-000000000010";
const companyId="20000000-0000-4000-8000-000000000020";
const verifiedIdentity={userId,accountStatus:"active",emailVerified:true,anonymous:false};
const config={enabled:true,verifiedIdentity};

test("personal profile can use the same identity before and after company membership, without granting company access",()=>{
  const noMembership={authStatus:"authenticated",userId,company:{status:"error",reason:"no_active_membership"}};
  assert.deepEqual(resolvePersonalAreaRoute({...config,auth:noMembership}),{decision:"personal_profile",userId});
  assert.equal(resolveCompanyDashboardGate(noMembership).allowed,false);
  const invited={authStatus:"authenticated",userId,company:{status:"ready",active:{ok:true,
    actor:{user_id:userId,company_id:companyId,role:"member"},company:{id:companyId}
  }}};
  assert.equal(resolveCompanyDashboardGate(invited).allowed,true);
  assert.deepEqual(resolvePersonalAreaRoute({...config,auth:invited}),{decision:"personal_profile",userId});
});

test("standalone route is off by default and rejects unverifiable or different identities",()=>{
  const auth={authStatus:"authenticated",userId};
  assert.deepEqual(resolvePersonalAreaRoute({auth,verifiedIdentity}),{decision:"disabled"});
  assert.deepEqual(resolvePersonalAreaRoute({...config,auth:{authStatus:"unauthenticated"}}),{decision:"sign_in"});
  assert.deepEqual(resolvePersonalAreaRoute({...config,auth:{authStatus:"error",userId}}),{decision:"blocked"});
  for(const identity of [null,{...verifiedIdentity,userId:companyId},{...verifiedIdentity,accountStatus:"suspended"},
    {...verifiedIdentity,emailVerified:false},{...verifiedIdentity,anonymous:true}]){
    assert.deepEqual(resolvePersonalAreaRoute({auth,verifiedIdentity:identity,enabled:true}),{decision:"blocked"});
  }
});
