import assert from "node:assert/strict";
import test from "node:test";
import {loadCompanyHomeSales} from "../platform/company-home-sales-client.mjs";

const companyId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const monthStart = "2026-12-01";
const row = {company_id:companyId,month_start:monthStart,achievement_percentage:null};
function fixtures() {
  const calls = [];
  const snapshot = {userId,company:{active:{id:companyId}},
    gate:{companyId, role:"owner", decision:"open_dashboard", allowed:true}};
  const contextProvider = {enabled:true,getSnapshot:() => snapshot};
  let responses = [{data:row},{data:[row]}];
  const options = {
    monthStart,contextProvider,supabase:{from(table) {
      const call = {table,eq:[],order:[]};
      calls.push(call);
      const q = {
        select: fields => (call.fields = fields,q),
        eq: (...args) => (call.eq.push(args),q),
        order: (...args) => (call.order.push(args),q),
        maybeSingle: async () => responses[0],
        limit: async size => (call.limit = size,responses[1])
      };
      return q;
    }}
  };
  return {calls,options,snapshot,respond: values => {responses = values;}};
}
test("both reads pin company and month, use narrow projections and bound ranked employees",async () => {
  const {calls,options} = fixtures();
  const r = await loadCompanyHomeSales(options);
  assert.equal(r.summary.achievement_percentage,null);
  assert.deepEqual(calls.map(c => c.table),["monthly_company_sales_performance","monthly_employee_sales_performance"]);
  calls.forEach(c => {
    assert.deepEqual(c.eq,[["company_id",companyId],["month_start",monthStart]]);
    assert.doesNotMatch(c.fields,/\*|commission/);
  });
  assert.deepEqual(calls[1].order,[["total_sales",{ascending:false}],["employee_id"]]);
  assert.equal(calls[1].limit,8);
});
test("invalid months and non-admin roles fail before reads, and stale results are dropped",async () => {
  const {calls,options,snapshot} = fixtures();
  await assert.rejects(loadCompanyHomeSales({...options, monthStart:"2026-13-01"}),/Invalid sales month/);
  snapshot.gate.role = "manager";
  await assert.rejects(loadCompanyHomeSales(options),/owner or admin/);
  assert.equal(calls.length,0);
  snapshot.gate.role = "admin";
  const pending = loadCompanyHomeSales(options);
  snapshot.company.active = {id:"other"};
  assert.equal(await pending,null);
});
test("missing month summary is distinct from zero and returned rows must match scope",async () => {
  const {options,respond} = fixtures();
  respond([{data:null},{data:[]}]);
  assert.equal((await loadCompanyHomeSales(options)).summary,null);
  respond([{data:row},{data:[{...row,month_start:"2026-11-01"}]}]);
  await assert.rejects(loadCompanyHomeSales(options),/Invalid company sales response/);
});
