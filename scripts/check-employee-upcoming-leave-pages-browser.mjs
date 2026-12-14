/** Chromium of the employee Today leave card, with synthetic two-company responses only. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
const origin="http://upcoming-leave-fixture.invalid";
const body=`<!doctype html><html lang="en"><body><section id="employeeDashboardSection">
<div class="emp-tab on" data-tab="today"><div id="employeeLeavesList"></div></div></section>
<script type="module">
import {installEmployeeCompanyUpcomingLeaves} from "/platform/employee-company-upcoming-leaves.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const employee=id(1),north=id(10),south=id(20);
const state={authStatus:"authenticated",userId:employee};
window.APP={profile:{id:employee}};
window.calls=[];window.hold=false;window.fail=false;
window.choose=key=>{
  const companyId=key==="South"?south:north;
  state.gate={companyId,role:"member",allowed:true,decision:"open_dashboard"};
  state.company={active:{company:{id:companyId},actor:{company_id:companyId,user_id:employee,role:"member"}}};
  dispatchEvent(new Event("teamhub:company-context-change"));
};
choose("North");
const dates=Array.from({length:27},(_,i)=>"2099-01-"+String(i+1).padStart(2,"0"));
installEmployeeCompanyUpcomingLeaves({windowRef:window,provider:{enabled:true,getSnapshot:()=>state},supabase:{
  auth:{async getSession(){return {data:{session:{user:{id:employee},access_token:"fixture"}}};}},
  from(table){
    const f={};let day,after=null;
    if(table!=="employee_days_off")throw Error("Unexpected table");
    return {select(){return this;},eq(k,v){f[k]=v;return this;},order(){return this;},
      gte(_k,v){day=v;return this;},gt(_k,v){after=v;return this;},
      async limit(n){
        if(f.employee_id!==employee||f.company_id!==state.gate.companyId||!day||n!==26)throw Error("Unexpected query scope");
        window.calls.push({scope:f.company_id,day,after});
        if(after&&window.fail)return {error:Error("Fixture unavailable")};
        if(after&&window.hold)await new Promise(resolve=>window.release=resolve);
        const source=f.company_id===north?dates:["2099-02-01"];
        return {data:source.filter(value=>value>=day&&(!after||value>after)).slice(0,n).map(value=>({...f,leave_date:value,leave_type:"annual_leave"}))};
      }
    };
  },
}});
</script></body></html>`;
try{
  const page=await browser.newPage();page.setDefaultTimeout(6000);
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==="/")return route.fulfill({contentType:"text/html",body});
    if(!/^\/platform\/[a-z-]+\.mjs$/.test(url.pathname))return route.abort();
    await route.fulfill({contentType:"text/javascript",body:await readFile(new URL(".."+url.pathname,import.meta.url),"utf8")});
  });
  await page.goto(origin);
  const panel=page.locator("#employeeLeavesList"),next=panel.getByRole("button",{name:"Next",exact:true}),
    previous=panel.getByRole("button",{name:"Previous",exact:true});
  await next.waitFor();
  assert.equal(await panel.getByRole("listitem").count(),25);
  assert.doesNotMatch(await panel.textContent(),/2099-01-26/);
  await page.evaluate(()=>window.fail=true);
  await next.click();
  const retry=panel.getByRole("button",{name:"Try again"});
  await retry.waitFor();
  await page.evaluate(()=>window.fail=false);
  await retry.click();
  await panel.getByText(/2099-01-27/).waitFor();
  assert.equal(await panel.getByRole("listitem").count(),2);
  assert.doesNotMatch(await panel.textContent(),/2099-01-25/);
  await previous.click();await next.waitFor();
  await page.evaluate(()=>window.hold=true);
  await next.click();
  await page.waitForFunction(()=>typeof window.release==="function");
  await page.evaluate(()=>{window.choose("South");window.release();});
  await panel.getByText(/2099-02-01/).waitFor();
  assert.doesNotMatch(await panel.textContent(),/2099-01/);
  assert.equal(await previous.count(),0);
  assert.equal(await next.count(),0);
  assert.ok(await page.evaluate(()=>window.calls.filter(x=>x.after).every(x=>x.after==="2099-01-25")));
  console.log("Chromium upcoming leave: 25+ dates, no page duplicates, retry, previous, late reply dropped on company switch.");
} finally { await browser.close(); }
