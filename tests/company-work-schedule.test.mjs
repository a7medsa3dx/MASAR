import {test} from "node:test";
import assert from "node:assert/strict";
import {readCompanyWorkSchedule} from "../platform/company-work-schedule.mjs";

const userId="00000000-0000-4000-8000-000000000001",companyId="00000000-0000-4000-8000-000000000002";
const fixture=(role="owner",settings={})=>({
  userId, authStatus:"authenticated", gate:{allowed:true,decision:"open_dashboard",role,companyId},
  company:{active:{actor:{user_id:userId,company_id:companyId,role},
    company:{id:companyId,name:"Scoped company"},company_settings:settings}}
});
const provider=snapshot=>({enabled:true,getSnapshot:()=>snapshot});
test("verified manager schedule projects only the selected company defaults, including zero minutes",()=>{
  const data=fixture("admin",{work_start:"10:00:00",work_end:"24:00:00",timezone:"Africa/Cairo",
    grace_minutes:0,break_minutes:60,address:"not projected",daily_report_deduction_amount:100});
  assert.deepEqual(readCompanyWorkSchedule(provider(data),userId),{
    company:"Scoped company",start:"10:00",end:"24:00",zone:"Africa/Cairo",grace:0,rest:60,
  });
});
test("missing or invalid settings have no invented fallback values",()=>{
  const data=fixture("owner",{work_start:"33:00:00",work_end:"24:00:01",timezone:"fake/zone",
    grace_minutes:"15",break_minutes:1441});
  assert.deepEqual(readCompanyWorkSchedule(provider(data),userId),{
    company:"Scoped company",start:null,end:null,zone:null,grace:null,rest:null,
  });
});
test("employee, mismatched user, stale/mismatched company and signed-out access never get a schedule",()=>{
  const data=fixture();
  assert.throws(()=>readCompanyWorkSchedule(provider(fixture("member")),userId));
  assert.equal(readCompanyWorkSchedule(provider(data),companyId),null);
  data.company.active.actor.company_id=userId;
  assert.equal(readCompanyWorkSchedule(provider(data),userId),null);
  const signedOut=fixture();signedOut.authStatus="unauthenticated";
  assert.equal(readCompanyWorkSchedule(provider(signedOut),userId),null);
});
