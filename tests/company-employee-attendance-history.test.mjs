import test from "node:test";
import assert from "node:assert/strict";
import {loadCompanyEmployeeAttendanceHistory} from "../platform/company-employee-attendance-history.mjs";

const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [employee,company,other]=[id(1),id(2),id(3)];
function fixture(rows=[]){
 const active={company:{id:company},actor:{role:"member",user_id:employee,company_id:company}};
 const snap={authStatus:"authenticated",userId:employee,company:{active},gate:{allowed:true,companyId:company,role:"member",decision:"open_dashboard"}};
 const calls=[];
 const query={};
 for(const key of ["select","eq","gte","lte","lt","order"])query[key]=(...args)=>(calls.push([key,...args]),query);
 query.limit=async n=>{calls.push(["limit",n]);return {data:rows};};
 const input={month:"2026-12",today:"2026-12-12",employeeId:employee,provider:{enabled:true,getSnapshot:()=>snap},
  supabase:{from(table){calls.push(["from",table]);return query;}}};
 return {input,calls,snap,query};
}
const row=(d,detail={})=>({company_id:company,employee_id:employee,work_date:d,check_in:d+"T08:00:00Z",...detail});
test("loads own company and Cairo month with bounded older page cursor",async()=>{
 const {input,calls}=fixture(Array.from({length:11},(_,i)=>row("2026-12-"+String(12-i).padStart(2,"0"),{latitude:12})));
 const r=await loadCompanyEmployeeAttendanceHistory(input);
 assert.equal(r.rows.length,10);assert.equal(r.next,"2026-12-03");
 assert.equal("latitude" in r.rows[0],false);
 assert.deepEqual(calls.slice(2),[["eq","company_id",company],["eq","employee_id",employee],
  ["gte","work_date","2026-12-01"],["lte","work_date","2026-12-12"],["order","work_date",{ascending:false}],["limit",11]]);
 assert.doesNotMatch(calls[1][1],/latitude|longitude|location|note/);
 const next=fixture([row("2026-02-28")]);
 await loadCompanyEmployeeAttendanceHistory({...next.input,month:"2026-02",before:"2026-02-28"}).then(()=>assert.fail("inclusive cursor"),()=>{});
 assert.ok(next.calls.some(c=>c[0]==="lt"&&c[2]==="2026-02-28"));
});
test("fails closed on mismatched rows, duplicate days and wrong roles",async()=>{
 for(const rows of [[row("2026-12-01",{company_id:other})],[row("2026-12-01",{employee_id:other})],
  [row("2026-12-01"),row("2026-12-01")],[row("2026-12-13")],[row("2026-12-01",{check_in:"2026-12-01T08:00:00"})]]){
  await assert.rejects(loadCompanyEmployeeAttendanceHistory(fixture(rows).input),/does not match/);
 }
 const f=fixture();
 f.snap.gate.role="admin";
 await assert.rejects(loadCompanyEmployeeAttendanceHistory(f.input),/signed-in employee/);
 assert.equal(f.calls.length,0);
 const stale=fixture([row("2026-12-01")]);
 const pending=loadCompanyEmployeeAttendanceHistory(stale.input);
 stale.snap.company.active={...stale.snap.company.active};
 assert.equal(await pending,null);
});
