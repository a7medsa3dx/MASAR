import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadCompanyReportAlerts} from "../platform/company-report-alerts-client.mjs";

const companyId="11111111-1111-4111-8111-111111111111",userId="22222222-2222-4222-8222-222222222222";
function fixtures() {
  const snapshot={userId,company:{active:{id:companyId}},gate:{companyId,role:"owner",allowed:true,decision:"open_dashboard"}};
  const result={count:4,data:[{company_id:companyId,kind:"new_report"}]};
  const calls=[];
  const options={contextProvider:{enabled:true,getSnapshot:()=>snapshot},supabase:{from(table){
    assert.equal(table,"company_report_alerts");
    const q={then:resolve=>resolve(result),limit:async n=>{assert.equal(n,120);return result;}};
    for(const fn of ["select","eq","in","order"]) q[fn]=(...args)=>(calls.push([fn,...args]),q);
    return q;
  }}};
  return {snapshot,result,calls,options};
}

test("read-only list and exact unread badge use scoped feed",async()=>{
  const {options,calls}=fixtures();
  assert.equal((await loadCompanyReportAlerts(options)).alerts.length,1);
  assert.doesNotMatch(calls[0][1],/message|ref_id|\*/);
  assert.deepEqual(calls[1],["eq","company_id",companyId]);
  calls.length=0;
  assert.equal((await loadCompanyReportAlerts({...options,countOnly:true})).count,4);
  assert.deepEqual(calls.slice(0,3),[["select","id",{count:"exact",head:true}],
    ["eq","company_id",companyId],["eq","is_read",false]]);
});
test("non-manager roles and stale companies cannot get report notifications",async()=>{
  const {options,snapshot,calls,result}=fixtures();
  snapshot.gate.role="member";
  await assert.rejects(loadCompanyReportAlerts(options),/owner or admin/);
  assert.equal(calls.length,0);
  snapshot.gate.role="admin";
  result.data[0].company_id="other";
  await assert.rejects(loadCompanyReportAlerts(options),/Invalid company report alert response/);
  const pending=loadCompanyReportAlerts({...options,countOnly:true});
  snapshot.company.active={id:"other"};
  assert.equal(await pending,null);
});
test("company bell and alerts do not use legacy notification writes",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const block=html.slice(html.indexOf("let companyBellLoad = 0"),html.indexOf("let ownerReportsLoadId = 0;"));
  for (const name of ["refreshBell","renderAlerts"]) {
    const code=block.split("Owner."+name+" = async function () {")[1];
    assert.match(code,/if \(inCompanyAlertMode\(provider\)\) \{[\s\S]+loadCompanyReportAlerts[\s\S]+?return;\s+}\s+[^]*?db\.from\('manager_alerts'\)/);
  }
  assert.match(block,/setOwnerAlertBadges\(0\);[\s\S]*sec\.replaceChildren\(\)/);
});
