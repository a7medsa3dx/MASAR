// Exact production markup/functions with synthetic local company context.
// This deliberately does not exercise hosted navigation, publishing or signing.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const html=await readFile(new URL("../index.html",import.meta.url),"utf8");
function between(start,end){
  const a=html.indexOf(start),b=html.indexOf(end,a+start.length);
  assert.ok(a>=0&&b>a,start);
  return html.slice(a,b);
}
const form=between('<form id="employmentTermsForm"','</form>')+"</form>";
const scripts=[
  between("let employmentTermsFormScope = null;","// تحميل حالة رد الموظف"),
  between("async function saveEmploymentTermsDraft()","async function publishEmploymentTerms()"),
  between("function previewEmploymentTerms()","let employeeContractTermsRecord"),
].join("\n");
const mock=String.raw`
const $=id=>document.getElementById(id);
const user="00000000-0000-4000-8000-000000000001", employee="00000000-0000-4000-8000-000000000002";
const legacy="00000000-0000-4000-8000-000000000003",neutral="00000000-0000-4000-8000-000000000004";
let current;
const calls=[];
window.teamHubCompanyContextBootstrapEnabled=true;
window.teamHubCompanyContextProvider={enabled:true,getSnapshot:()=>current};
function choose(id,slug,allowed=true){
  current={authStatus:"authenticated",userId:user,gate:{allowed,decision:allowed?"open_dashboard":"deny",companyId:id,role:"owner"},
    company:{active:{company:{id,slug},actor:{user_id:user,company_id:id,role:"owner"}}}};
  window.dispatchEvent(new Event("teamhub:company-context-change"));
  $("termsEmployeeSelect").value=employee;
  $("employmentTermsFormContainer").style.display="block";
  $("termsEmployeeName").textContent="Fixture Employee";
}
let held=null, releasePending;
const db={from(){throw Error("Unexpected legacy table fallback");},functions:{async invoke(name,{body}){
  calls.push(body);
  const company=body.company_id;
  if(held&&company===legacy){held=null;await new Promise(r=>{releasePending=r;});}
  const terms={id:employee,company_id:company,employee_id:employee,version_number:2,status:"draft",
    monthly_salary:1234,break_minutes:null,job_title:company===legacy?"Legacy synthetic role":"Neutral synthetic role",
    tier1_min_target_percent:null,tier1_total_sales_rate:null,created_at:"2026-12-12T11:00:00Z"};
  return {data:{success:true,company_id:company,terms:body.action==="save_draft"?terms:[terms],responses:[],acknowledgements:[]}};
}}};
window.fixture={choose,legacy,neutral,employee,calls,hold:()=>{held=true;},release:()=>releasePending?.()};
`;
const body=`<!doctype html><meta charset="utf-8"><style>.hidden{display:none}</style>
<select id="termsEmployeeSelect"><option value=""><option value="00000000-0000-4000-8000-000000000002">Fixture employee</select>
<div id="termsEmployeeName"></div><div id="termsEmployeeCode"></div><div id="termsEmployeeJob"></div>
<div id="employmentTermsFormContainer">${form}</div><div id="employmentTermsHistory"></div>
<div id="employmentTermsPreviewModal" class="hidden"><div id="employmentTermsPreviewContent"></div></div>
<script>${mock}\n${scripts}\nwindow.fixture.load = loadEmployeeTerms; window.fixture.history=loadEmploymentTermsHistory;
  $("saveEmploymentTermsButton").onclick=saveEmploymentTermsDraft;</script>`;
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,"http://127.0.0.1").pathname;
    if(path==="/"){res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"}).end(body);return;}
    if(!/^\/platform\/company-employment-terms-(?:client|presentation)\.mjs$/.test(path)){res.writeHead(404).end();return;}
    res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(new URL(".."+path,import.meta.url)));
  }catch{res.writeHead(500).end();}
});
await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox"]});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.setDefaultTimeout(6000);await page.route("**/*",r=>r.request().url().startsWith(origin+"/")?r.continue():r.abort());
  await page.goto(origin);
  const mode=async(which,slug)=>{
    await page.evaluate(async([which,slug])=>{
      fixture.choose(fixture[which],slug);await fixture.load(fixture.employee);await fixture.history(fixture.employee);
    },[which,slug]);
  };
  const finance=page.locator("#employmentLegacyFinanceFields"),tier=page.locator("#termsTier1Min");
  const preview=page.locator("#employmentTermsPreviewContent"),history=page.locator("#employmentTermsHistory");
  await mode("legacy","el-lithy-group");
  assert.equal(await finance.isVisible(),true);
  assert.equal(await tier.inputValue(),"70");
  await page.locator("#previewEmploymentTermsButton").click();
  assert.match(await preview.textContent(),/Triple Zero/);assert.match(await history.textContent(),/Triple Zero/);
  await mode("neutral","fixture-neutral");
  assert.equal(await finance.isHidden(),true);
  assert.equal(await tier.inputValue(),"");
  assert.equal(await page.locator("#termsBreakMinutes").inputValue(),"");
  await page.locator("#previewEmploymentTermsButton").click();
  assert.doesNotMatch(await preview.textContent(),/Triple Zero|نظام العمولات/);
  assert.doesNotMatch(await history.textContent(),/Triple Zero|نظام العمولات/);
  await page.locator("#saveEmploymentTermsButton").click();
  await page.getByText(/تم حفظ المسودة بنجاح/).waitFor();
  const saved=await page.evaluate(()=>fixture.calls.find(c=>c.action==="save_draft"));
  assert.equal(saved.company_id,"00000000-0000-4000-8000-000000000004");
  assert.equal(saved.break_minutes,null);assert.ok(!Object.keys(saved).some(k=>/^tier/.test(k)));
  await page.evaluate(()=>{
    fixture.choose(fixture.legacy,"el-lithy-group");fixture.hold();
    window.oldRead=fixture.load(fixture.employee);
  });
  await page.waitForFunction(()=>fixture.calls.filter(c=>c.company_id===fixture.legacy).length===3);
  await mode("neutral","fixture-neutral");
  await page.evaluate(async()=>{fixture.release();await window.oldRead;});
  assert.equal(await finance.isHidden(),true);
  assert.equal(await tier.inputValue(),"");
  await page.evaluate(async()=>{fixture.choose(fixture.neutral,null,false);await fixture.load(fixture.employee);});
  assert.equal(await finance.isHidden(),true);
  assert.equal(await page.locator("#previewEmploymentTermsButton").isDisabled(),true);
  console.log("Employment finance Chromium integration: existing form, history, preview and save payload; legacy only, no neutral defaults, late scope denied.");
}finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
