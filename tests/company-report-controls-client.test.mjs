import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
import {loadCompanyReportControls} from "../platform/company-report-controls-client.mjs";

const companyId="11111111-1111-4111-8111-111111111111",userId="22222222-2222-4222-8222-222222222222";
const date="2026-12-11",row={company_id:companyId,report_date:date,employee_id:"member",deadline_at:"2026-12-12T16:00:00Z"};
function setup() {
  const snapshot={userId,company:{active:{id:companyId}},gate:{companyId,role:"owner",allowed:true,decision:"open_dashboard"}};
  const calls=[], fixtures={daily_report_deferrals:[row],daily_report_exemptions:[row,{...row,employee_id:"outside"}]};
  const options={date,contextProvider:{enabled:true,getSnapshot:()=>snapshot},
    loadEmployeeChoices:async ({activeOnly})=>{assert.equal(activeOnly,false);return [{id:"member",full_name:"Company staff"}];},
    supabase:{from(table){
      const c={table,args:[]}; calls.push(c);
      const q={};
      for(const name of ["select","eq","order"]) q[name]=(...args)=>(c.args.push([name,...args]),q);
      q.range=async(start,end)=>({data:fixtures[table].slice(start,end+1)});
      return q;
    }}};
  return {snapshot,calls,options,fixtures};
}
test("reads exemptions and deadline separately for selected company/day and roster",async()=>{
  const {options,calls}=setup();
  const r=await loadCompanyReportControls(options);
  assert.equal(r.deferrals[0].deadlineAt,row.deadline_at);
  assert.equal(r.exemptions.length,1);
  assert.equal(r.exemptions[0].employeeName,"Company staff");
  assert.deepEqual(calls.map(c=>c.table),["daily_report_deferrals","daily_report_exemptions"]);
  for(const c of calls) assert.deepEqual(c.args.filter(a=>a[0]==="eq"),[["eq","company_id",companyId],["eq","report_date",date]]);
});
test("denies other roles before reads, rejects unexpected scope, and drops stale lookups",async()=>{
  const {snapshot,options,fixtures,calls}=setup();
  snapshot.gate.role="manager";
  await assert.rejects(loadCompanyReportControls(options),/owner or admin/);
  assert.equal(calls.length,0);
  snapshot.gate.role="owner";
  fixtures.daily_report_deferrals=[{...row,company_id:"unexpected"}];
  await assert.rejects(loadCompanyReportControls(options),/Invalid company report controls result/);
  const pending=loadCompanyReportControls(options);
  snapshot.company.active={id:"different"};
  assert.equal(await pending,null);
});
test("company report controls entry is read-only and ignores old dates",async()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const start=html.indexOf("let companyReportControlsView = 0;");
  const end=html.indexOf("  await loadEmployees();",html.indexOf("Owner.renderDailyReportControls = async function",start));
  const code=html.slice(start,end)+"\n};";
  const input={value:date,isConnected:true}, result={innerHTML:"",textContent:""};
  const sec={innerHTML:""}, calls=[];
  const els={dailyReportControlsSection:sec,companyControlDay:input,companyControlResults:result};
  const snapshot={company:{active:{id:companyId}}};
  const mock=args=>new Promise(resolve=>calls.push({args,resolve}));
  const ctx={window:{addEventListener(){},teamHubCompanyContextProvider:{enabled:true,getSnapshot:()=>snapshot}},
    Owner:{},$:id=>els[id],db:{from(){throw Error("Unscoped read");}},cairoToday:()=>date,
    getAppLocale:()=>"en",esc:String,pageHead:(title)=>title,console:{warn(){}},
    loadCompanyAdminEmployeeChoices(){},mock};
  vm.runInNewContext(code.replace('import("./platform/company-report-controls-client.mjs")','Promise.resolve({loadCompanyReportControls:mock})'),ctx);
  const old=ctx.Owner.renderDailyReportControls();
  await new Promise(setImmediate);
  input.value="2026-12-10";
  const recent=input.onchange();
  await new Promise(setImmediate);
  const r=employeeName=>({deferrals:[{employeeName}],exemptions:[],isCurrent:()=>true});
  calls[1].resolve(r("New date"));await recent;
  calls[0].resolve(r("Old date"));await old;
  assert.match(result.innerHTML,/New date/);
  assert.doesNotMatch(result.innerHTML,/Old date/);
  assert.doesNotMatch(sec.innerHTML,/drcSave|data-delete/);
});

test("cancellation projection is opt-in and ambiguous roster names are not actionable",async()=>{
  const {options,calls,fixtures}=setup();
  const revision="33333333-3333-4333-8333-333333333333";
  fixtures.daily_report_exemptions=[{...row,control_revision:revision}];
  const off=await loadCompanyReportControls(options);
  assert.equal(off.exemptions[0].revision,undefined);
  assert.ok(calls.every(c=>!c.args[0][1].includes("control_revision")));
  const on=await loadCompanyReportControls({...options,includeRevision:true});
  assert.equal(on.exemptions[0].revision,revision);
  assert.equal(on.exemptions[0].employeeId,"member");
  assert.equal(on.exemptions[0].identifiable,true);
  assert.ok(calls.slice(2).every(c=>c.args[0][1].includes("control_revision")));
  const ambiguous=await loadCompanyReportControls({...options,includeRevision:true,loadEmployeeChoices:async()=>[
    {id:"member",full_name:"Company staff"},{id:"other",full_name:" company STAFF "},
  ]});
  assert.equal(ambiguous.exemptions[0].identifiable,false);
});
