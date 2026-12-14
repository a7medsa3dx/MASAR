import assert from "node:assert/strict";
import test from "node:test";
import {captureUpcomingLeaveScope,loadCompanyUpcomingLeaves} from "../platform/employee-company-upcoming-leaves.mjs";

const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"),company=id(1),employee=id(2),other=id(3),day="2026-12-11";
const row={company_id:company,employee_id:employee,leave_date:"2026-12-12",leave_type:"annual_leave",reason:"private"};
function fixture(rows=[row]){
  let active={actor:{user_id:employee,company_id:company},company:{id:company}},sessionId=employee;
  const provider={enabled:true,getSnapshot:()=>({authStatus:"authenticated",userId:employee,company:{active},
    gate:{role:"member",allowed:true,decision:"open_dashboard",companyId:company}})};
  const calls=[];
  const query={};
  for(const fn of ["select","eq","gte","gt","order"])query[fn]=(...args)=>{calls.push([fn,...args]);return query;};
  query.limit=async n=>{calls.push(["limit",n]);return {data:await rows};};
  const supabase={auth:{async getSession(){return {data:{session:{user:{id:sessionId},access_token:"fixture"}}};}},
    from(name){calls.push(["from",name]);return query;}};
  return {supabase,scope:captureUpcomingLeaveScope(provider,employee),day,calls,
    switchCompany(){active={...active};},switchAccount(){sessionId=other;}};
}
test("upcoming leave is read with exact verified employee, workspace and date; only date and type are projected",async()=>{
  const f=fixture();
  assert.deepEqual(await loadCompanyUpcomingLeaves(f),{items:[{date:"2026-12-12",type:"annual_leave"}],hasMore:false});
  assert.deepEqual(f.calls,[
    ["from","employee_days_off"],["select","company_id,employee_id,leave_date,leave_type"],
    ["eq","company_id",company],["eq","employee_id",employee],["gte","leave_date",day],
    ["order","leave_date",{ascending:true}],["limit",26],
  ]);
});
test("unexpected workspace, account, past dates or duplicate records never populate the leave card",async()=>{
  for(const patch of [{company_id:other},{employee_id:other},{leave_date:"2026-12-10"},{leave_date:"2026-02-30"}]){
    await assert.rejects(loadCompanyUpcomingLeaves(fixture([{...row,...patch}])),/does not match/);
  }
  await assert.rejects(loadCompanyUpcomingLeaves(fixture([row,row])),/does not match/);
  const f=fixture();f.switchAccount();
  await assert.rejects(loadCompanyUpcomingLeaves(f),/Verify employee leave session/);
  assert.equal(f.calls.length,0);
});
test("a changed workspace drops a late response and never falls back to a global read",async()=>{
  let release;
  const f=fixture(new Promise(resolve=>{release=resolve;}));
  const pending=loadCompanyUpcomingLeaves(f);
  await new Promise(resolve=>setImmediate(resolve));
  f.switchCompany();release([row]);
  assert.equal(await pending,null);
  assert.equal(f.calls.filter(row=>row[0]==="from").length,1);
});

test("requesting more leave days excludes the previous page boundary and still verifies scope",async()=>{
  const f=fixture([{...row,leave_date:"2026-12-14"}]);
  assert.deepEqual(await loadCompanyUpcomingLeaves({...f,after:"2026-12-13"}),
    {items:[{date:"2026-12-14",type:"annual_leave"}],hasMore:false});
  assert.ok(f.calls.some(call=>call.join(":")==="gt:leave_date:2026-12-13"));
  const repeated=fixture();
  await assert.rejects(loadCompanyUpcomingLeaves({...repeated,after:"2026-12-12"}),/does not match/);
  const invalid=fixture();
  await assert.rejects(loadCompanyUpcomingLeaves({...invalid,after:"2026-12-10"}),/Invalid leave date/);
  assert.equal(invalid.calls.length,0);
});
