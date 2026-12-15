import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {pathToFileURL} from "node:url";
const html=`<!DOCTYPE html><html lang="en"><body><section id="employeeDashboardSection">
<div class="emp-tab on" data-tab="today"></div></section><script type="module">
import {installCompanyEmployeeAttendanceHistory} from "/platform/company-employee-attendance-history.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [user,north,south]=[id(1),id(2),id(3)];
let company=north,active;
window.APP={profile:{id:user}};window.calls=[];window.mode="ok";window.hold=false;window.calendarHold=false;window.calendarFail=false;
const sync=()=>{
 active={actor:{role:"member",user_id:user,company_id:company},company:{id:company,name:company===north?"Fixture North":"Fixture South"}};
 window.dispatchEvent(new Event("teamhub:company-context-change"));
};
window.chooseSouth=()=>{company=south;sync();};sync();
const provider={enabled:true,getSnapshot:()=>({authStatus:"authenticated",userId:user,company:{active},
 gate:{allowed:true,decision:"open_dashboard",role:"member",companyId:company}})};
const supabase={auth:{getSession:async()=>({data:{session:{user:{id:user},access_token:"fixture-signed-token"}}})},
 functions:{async invoke(name,{body,headers}){
   if(name!=="employee-attendance"||body.action!=="history_calendar"||body.company_id!==company||
      headers.Authorization!=="Bearer fixture-signed-token")throw Error("Unexpected calendar call");
   const pinned=company;
   if(window.calendarHold){window.calendarHold=false;await new Promise(r=>window.releaseCalendar=r);}
   if(window.calendarFail)return {error:new Error("Fixture unconfirmed calendar")};
   return {data:{success:true,company_id:pinned,work_date:pinned===north?"2031-01-01":"2030-12-31",
     time_zone:pinned===north?"Pacific/Kiritimati":"America/Los_Angeles"}};
 }},from(table){
 if(table!=="attendance")throw Error("Unexpected table");
 const conditions={};
 const q={select(columns){if(/latitude|longitude|location/.test(columns))throw Error("Private field");return q;},order(){return q;}};
 for(const key of ["eq","gte","lte","lt"])q[key]=(field,val)=>(conditions[key+field]=val,q);
 q.limit=async n=>{
  const fixed=conditions.eqcompany_id; if(fixed!==company||conditions.eqemployee_id!==user)throw Error("Invalid fixture scope");
  window.calls.push(conditions);
  if(window.hold){window.hold=false;await new Promise(r=>window.release=r);}
  const month=conditions.gtework_date.slice(0,7);
  return {data:Array.from({length:fixed===north?12:1},(_,i)=>{
   const day=month+"-"+String(12-i).padStart(2,"0");
   return {company_id:window.mode==="wrong"?north:fixed,employee_id:user,work_date:day,
    attendance_type:fixed===south?"offsite":"onsite",check_in:day+(fixed===north?"T08:00:00Z":"T07:15:00Z")};
  }).filter(r=>r.work_date<=conditions.ltework_date&&(!conditions.ltwork_date||r.work_date<conditions.ltwork_date)).slice(0,n)};
 };return q;
}};
window.TEAMHUB_COMPANY_EMPLOYEE_ATTENDANCE_HISTORY_ENABLED=location.search!=="?off";
window.TEAMHUB_COMPANY_ATTENDANCE_WORK_DATE_ENABLED=location.search==="?calendar";
installCompanyEmployeeAttendanceHistory({provider,supabase});
</script></body></html>`;
const server=createServer(async(req,res)=>{
 if(["/","/?off","/?calendar"].includes(req.url))return res.writeHead(200,{"Content-Type":"text/html"}).end(html);
 if(!/^\/platform\/[a-z-]+\.mjs$/.test(req.url))return res.writeHead(404).end();
 res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(new URL(".."+req.url,import.meta.url)));
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
 const p=await browser.newPage({timezoneId:"America/Los_Angeles"});p.setDefaultTimeout(6500);
 await p.clock.setFixedTime(new Date("2026-12-11T22:30:00Z"));
 await p.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const panel=p.locator("[data-company-employee-attendance-history]");
 const open=()=>panel.locator("summary").click(), older=panel.getByRole("button",{name:"Older days",exact:true});
 await p.goto(origin+"/?off");assert.equal(await panel.count(),0);
 await p.goto(origin);assert.equal(await p.evaluate(()=>calls.length),0);
 await open();await panel.getByText("2026-12-12 · In 10:00",{exact:true}).waitFor();
 assert.equal(await panel.locator("li").count(),10);
 await older.click();await panel.getByText("2026-12-02 · In 10:00",{exact:true}).waitFor();
 assert.equal(await panel.locator("li").count(),2);
 await panel.getByRole("button",{name:"Newer days"}).click();
 await panel.getByText("2026-12-12 · In 10:00",{exact:true}).waitFor();
 await panel.getByLabel("Attendance month").fill("2026-11");
 assert.equal(await panel.locator("li").count(),0);
 await p.evaluate(()=>{window.hold=true;});
 await panel.getByRole("button",{name:"Load history"}).click();
 await p.waitForFunction(()=>typeof window.release==="function");
 await p.evaluate(()=>{window.chooseSouth();window.release();});
 await p.waitForFunction(()=>!document.querySelector("[data-company-employee-attendance-history]").open);
 await open();await panel.getByText("2026-12-12 · Offsite · In 09:15",{exact:true}).waitFor();
 assert.doesNotMatch(await panel.textContent(),/In 10:00|Fixture North|2026-11/);
 await p.evaluate(()=>{window.mode="wrong";});
 await panel.getByRole("button",{name:"Load history"}).click();
 await panel.getByText(/Could not load attendance/).waitFor();
 assert.equal(await panel.locator("li").count(),0);
 await p.goto(origin+"/?calendar");
 const month=panel.getByLabel("Attendance month");
 assert.equal(await month.inputValue(),"");
 await open();
 await panel.getByText("2031-01-01 · In 22:00",{exact:true}).waitFor();
 await panel.getByText("Displayed time zone: Pacific/Kiritimati",{exact:true}).waitFor();
 assert.equal(await month.inputValue(),"2031-01");
 assert.ok(await p.evaluate(()=>calls.every(row=>row.ltework_date==="2031-01-01")));
 const count=await p.evaluate(()=>calls.length);
 await p.evaluate(()=>{window.calendarHold=true;});
 await panel.getByRole("button",{name:"Load history"}).click();
 await p.waitForFunction(()=>typeof window.releaseCalendar==="function");
 await p.evaluate(()=>{window.chooseSouth();window.releaseCalendar();});
 await p.waitForFunction(()=>!document.querySelector("[data-company-employee-attendance-history]").open);
 assert.equal(await p.evaluate(()=>calls.length),count); // Stale calendar never starts a history query.
 assert.equal(await month.inputValue(),"");
 await open();
 await panel.getByText("2030-12-12 · Offsite · In 23:15",{exact:true}).waitFor();
 await panel.getByText("Displayed time zone: America/Los_Angeles",{exact:true}).waitFor();
 assert.equal(await month.inputValue(),"2030-12");
 assert.ok(await p.evaluate(()=>calls.at(-1).ltework_date==="2030-12-31"));
 const beforeFailure=await p.evaluate(()=>calls.length);
 await p.evaluate(()=>{window.calendarFail=true;});
 await panel.getByRole("button",{name:"Load history"}).click();
 await panel.getByText(/Could not load attendance/).waitFor();
 assert.equal(await p.evaluate(()=>calls.length),beforeFailure); // No Cairo fallback.
 console.log("Employee attendance history calendar: distinct month-end dates, labeled zones, stale and unavailable calendar denied.");
 console.log("Employee attendance history: default off, month and Cairo time, two pages, exact account/company, role-scoped query and stale or mismatched responses discarded.");
}finally{await browser?.close();await new Promise(r=>server.close(r));}
