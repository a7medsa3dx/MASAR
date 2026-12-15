import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const html=`<!DOCTYPE html><html lang="en"><body><section id="dashboardSection"></section><script type="module">
import {installCompanyManagerAttendance} from "/platform/company-manager-attendance-view.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"),owner=id(1),north=id(10),south=id(20);
let company=north,role="owner",active,authUser=owner,zoneOverride,token="fixture-auth";
const companyZone=()=>zoneOverride??(company===north?"Pacific/Kiritimati":"America/Los_Angeles");
window.calls=[];window.hold=false;window.mismatch=false;window.rosterDenied=false;
window.reviewCalls=[];window.holdReview=false;window.denyReview=false;
window.replaceFixtureToken=()=>{token="fixture-replacement";};
const label=()=>company===north?"Fixture North":"Fixture South";
const publish=()=>{active={actor:{role,user_id:authUser,company_id:company},company:{id:company,name:label(),slug:company===north?"north":"south"},company_settings:{timezone:companyZone()}};
  window.dispatchEvent(new Event("teamhub:company-context-change"));};
window.chooseSouth=()=>{company=south;publish();};
window.setInvalidZone=()=>{zoneOverride="Mars/Olympus";publish();};
window.employee=()=>{role="member";publish();};
publish();
const provider={enabled:true,getSnapshot:()=>({authStatus:authUser?"authenticated":"unauthenticated",userId:authUser,
 company:{active},gate:{allowed:true,decision:"open_dashboard",role,companyId:company}})};
const supabase={auth:{async getSession(){return {data:{session:authUser?{user:{id:authUser},access_token:token}:null}};}},
 functions:{async invoke(name,{body,headers}){
   if(name==="company-manager-open-shift-review"){
     const pinned=body.company_id;
     if(pinned!==company||Object.keys(body).length!==1||headers?.Authorization!=="Bearer "+token||!["owner","admin"].includes(role))
       throw Error("Unexpected shift review scope");
     window.reviewCalls.push({company:pinned,token});
     if(window.holdReview){window.holdReview=false;await new Promise(done=>{window.releaseReview=done;});}
     if(window.denyReview)return {error:Error("Review denied")};
     return {data:{company_id:pinned,work_date:pinned===north?"2026-12-13":"2026-12-12",
       earlier_open:pinned===north?500:2,earlier_capped:pinned===north,unresolved_open:pinned===north?3:0,
       unresolved_capped:false,employee_id:"fixture-extra-must-not-render"}};
   }
   if(name!=="company-member-admin-directory"||body.company_id!==company)throw Error("Unexpected roster");
   if(window.rosterDenied)return {error:Error("Roster access denied")};
   return {data:{success:true,company_id:company,employees:[
     {id:company===north?id(11):id(21),full_name:label()+" Staff",active:true},
     ...(company===north?[{id:id(12),full_name:"Fixture North Past Worker",active:false},
       {id:id(13),full_name:"Fixture North Suspended Without Record",active:false},
       {id:id(14),full_name:"=Fixture, Staff",active:true}]:[]),
   ]}};
 }},
 from(table){
   if(!["attendance","employee_days_off"].includes(table))throw Error("Unexpected report table");
   const where={};
   const query={select:()=>query,eq:(key,value)=>(where[key]=value,query),order:()=>query,async range(){
     const pinned=where.company_id,field=table==="attendance"?"work_date":"leave_date",day=where[field];
     if(pinned!==company||!day)throw Error("Bad report filters");
     window.calls.push({pinned,field,day});
     if(table==="attendance"&&window.hold){window.hold=false;await new Promise(resolve=>{window.release=resolve;});}
     const payload={company_id:window.mismatch?north:pinned,employee_id:pinned===north?id(11):id(21),[field]:day};
     return {data:table==="attendance"?pinned===north?[{...payload,check_in:day+"T08:00:00Z",late_minutes:7},
        {...payload,employee_id:id(12),check_in:day+"T07:00:00Z",check_out:day+"T14:00:00Z"}]:[]:
        pinned===south?[payload]:[]};
   }};
   return query;
 }};
if(location.search!=="?off")window.TEAMHUB_COMPANY_MANAGER_ATTENDANCE_ENABLED=true;
window.TEAMHUB_COMPANY_ATTENDANCE_EXPORT_ENABLED=["?export","?calendar"].includes(location.search);
window.TEAMHUB_COMPANY_MANAGER_ATTENDANCE_CALENDAR_ENABLED=["?calendar","?review"].includes(location.search);
window.TEAMHUB_COMPANY_MANAGER_OPEN_SHIFT_REVIEW_ENABLED=["?review","?review-no-calendar"].includes(location.search);
installCompanyManagerAttendance({provider,supabase});
</script></body></html>`;
const server=createServer(async(req,res)=>{
  if(["/","/?off","/?export","/?calendar","/?review","/?review-no-calendar"].includes(req.url))return res.writeHead(200,{"Content-Type":"text/html"}).end(html);
  if(!/^\/platform\/[a-z-]+\.mjs$/.test(req.url))return res.writeHead(404).end();
  try{res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(new URL(".."+req.url,import.meta.url)));}
  catch{res.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
 const p=await browser.newPage();p.setDefaultTimeout(8000);
 await p.clock.setFixedTime(new Date("2026-12-12T11:00:00Z"));
 await p.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const panel=p.locator("[data-company-manager-attendance]"),open=()=>panel.locator("summary").click();
 await p.goto(origin+"/?off");assert.equal(await panel.count(),0);
 await p.goto(origin+"/");assert.equal(await p.evaluate(()=>window.calls.length),0);
 await open();await panel.getByText(/Fixture North Staff · Present.*7 min late/).waitFor();
 await panel.getByText(/Fixture North Past Worker · Checked out.*Currently suspended in workspace/).waitFor();
 assert.doesNotMatch(await panel.textContent(),/Suspended Without Record/);
 const csvButton=panel.getByRole("button",{name:"Download attendance CSV"});
 assert.equal(await csvButton.count(),0);
 await p.goto(origin+"/?export");
 await open();await panel.getByText(/Fixture North Staff · Present/).waitFor();
 await csvButton.waitFor();
 const readCount=await p.evaluate(()=>calls.length);
 const file=p.waitForEvent("download");
 await csvButton.click();const exported=await file;
 assert.match(exported.suggestedFilename(),/^attendance-\d{4}-\d{2}-\d{2}\.csv$/);
 const raw=await readFile(await exported.path(),"utf8");
 assert.match(raw,/^\uFEFF"Workspace","Date","Employee","Status","In \(Cairo\)"/);
 assert.match(raw,/"Fixture North Staff","Present","[^"]*10:00","","7","No"/);
 assert.match(raw,/"Fixture North Past Worker","Checked out"/);
 assert.match(raw,/"'=Fixture, Staff","No record"/);
 assert.doesNotMatch(raw,/Fixture South|Suspended Without Record/);
 assert.equal(await p.evaluate(()=>calls.length),readCount+2);
 let count=0;p.on("download",()=>count++);
 await p.evaluate(()=>{window.rosterDenied=true;});
 await csvButton.click();
 await panel.getByText("Could not verify attendance for export.",{exact:true}).waitFor();
 assert.equal(count,0);
 await p.evaluate(()=>{window.rosterDenied=false;window.hold=true;});
 await csvButton.click();
 await p.waitForFunction(()=>typeof window.release==="function");
 await p.evaluate(()=>{window.chooseSouth();window.release();window.release=undefined;});
 await p.waitForFunction(()=>!document.querySelector("[data-company-manager-attendance]").open);
 assert.equal(count,0);
 await p.goto(origin+"/");
 await open();await panel.getByText(/Fixture North Staff · Present/).waitFor();
 await panel.getByLabel("Attendance date").fill("2026-01-05");
 assert.doesNotMatch(await panel.textContent(),/Fixture North Staff/);
 await p.evaluate(()=>{window.hold=true;});
 await panel.getByRole("button",{name:"Load report"}).click();
 await p.waitForFunction(()=>typeof window.release==="function");
 await p.evaluate(()=>{window.chooseSouth();window.release();});
 await p.waitForFunction(()=>!document.querySelector("[data-company-manager-attendance]").open);
 assert.doesNotMatch(await panel.textContent(),/Fixture North (Staff|Past Worker)/);
 await open();await panel.getByText("Fixture South Staff · Approved leave",{exact:true}).waitFor();
 await p.evaluate(()=>{window.mismatch=true;});
 await panel.getByRole("button",{name:"Load report"}).click();
 await panel.getByRole("status").getByText(/Could not load/).waitFor();
 assert.doesNotMatch(await panel.textContent(),/Fixture South Staff/);
 await p.evaluate(()=>window.employee());await panel.waitFor({state:"hidden"});
 assert.ok(await p.evaluate(()=>calls.some(row=>row.day==="2026-01-05")));
 await p.goto(origin+"/?calendar");
 const calendarDay=panel.getByLabel("Attendance date");
 assert.equal(await calendarDay.inputValue(),"2026-12-13"); // UTC+14, next day at fixed 11:00 UTC.
 await open();
 await panel.getByText(/Fixture North Staff · Present · In 22:00/).waitFor();
 assert.ok(await p.evaluate(()=>calls.every(row=>row.day==="2026-12-13")));
 const zonedDownload=p.waitForEvent("download");await csvButton.click();
 const zonedCsv=await zonedDownload;
 assert.equal(zonedCsv.suggestedFilename(),"attendance-2026-12-13.csv");
 const zonedRaw=await readFile(await zonedCsv.path(),"utf8");
 assert.match(zonedRaw,/In \(Pacific\/Kiritimati\)/);
 assert.match(zonedRaw,/Fixture North Staff","Present","2026-12-13 22:00"/);
 await p.evaluate(()=>{window.hold=true;});await panel.getByRole("button",{name:"Load report"}).click();
 await p.waitForFunction(()=>typeof window.release==="function");
 await p.evaluate(()=>{window.chooseSouth();window.release();});
 await p.waitForFunction(()=>!document.querySelector("[data-company-manager-attendance]").open);
 assert.equal(await calendarDay.inputValue(),"2026-12-12"); // UTC-8.
 assert.doesNotMatch(await panel.textContent(),/Fixture North Staff/);
 await open();
 await panel.getByText("Fixture South Staff · Approved leave",{exact:true}).waitFor();
 assert.ok(await p.evaluate(()=>calls.filter(row=>row.pinned.endsWith("020")).every(row=>row.day==="2026-12-12")));
 await p.evaluate(()=>window.setInvalidZone());
 await p.waitForFunction(()=>!document.querySelector("[data-company-manager-attendance]").open);
 assert.equal(await calendarDay.inputValue(),"");
 const beforeInvalid=await p.evaluate(()=>calls.length);
 await open();await panel.getByText("Choose a valid attendance date.",{exact:true}).waitFor();
 assert.equal(await p.evaluate(()=>calls.length),beforeInvalid);
 await calendarDay.fill("2026-12-10");await panel.getByRole("button",{name:"Load report"}).click();
 await panel.getByText("Fixture South Staff · Approved leave",{exact:true}).waitFor();
 assert.ok(await p.evaluate(()=>calls.slice(-2).every(row=>row.day==="2026-12-10")));
 const review=panel.locator("[data-company-manager-open-shift-review]");
 assert.equal(await review.count(),0);
 await p.goto(origin+"/?review-no-calendar");await open();
 assert.equal(await review.count(),0);assert.equal(await p.evaluate(()=>reviewCalls.length),0);
 await p.goto(origin+"/?review");await open();
 await review.getByText("Open from earlier dates: More than 500",{exact:true}).waitFor();
 await review.getByText("Unresolved dates: 3",{exact:true}).waitFor();
 await review.getByText(/Current work date: 2026-12-13/).waitFor();
 assert.doesNotMatch(await review.textContent(),/fixture-extra-must-not-render|Fixture North Staff/);
 await p.setViewportSize({width:360,height:800});
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await calendarDay.fill("2026-01-05");
 await review.getByText(/Current work date: 2026-12-13/).waitFor();
 assert.equal(await p.evaluate(()=>reviewCalls.length),1);
 const refreshReview=review.getByRole("button",{name:"Refresh current counts"});
 await p.evaluate(()=>{window.holdReview=true;});
 await refreshReview.click();
 await p.waitForFunction(()=>typeof window.releaseReview==="function");
 await p.evaluate(()=>window.chooseSouth());
 await p.waitForFunction(()=>!document.querySelector("[data-company-manager-attendance]").open);
 await open();
 await review.getByText("Open from earlier dates: 2",{exact:true}).waitFor();
 await p.evaluate(()=>{window.releaseReview();window.releaseReview=undefined;});
 await review.getByText(/Current work date: 2026-12-12/).waitFor();
 assert.doesNotMatch(await review.textContent(),/More than 500|Unresolved dates: 3/);
 await p.evaluate(()=>{window.denyReview=true;});
 await refreshReview.click();
 await review.getByText("Open-shift counts are unavailable.",{exact:true}).waitFor();
 assert.equal(await review.locator("li").count(),0);
 await p.evaluate(()=>{window.denyReview=false;window.holdReview=true;});
 await refreshReview.click();
 await p.waitForFunction(()=>typeof window.releaseReview==="function");
 await p.evaluate(()=>{window.replaceFixtureToken();window.releaseReview();});
 await review.getByText("Open-shift counts are unavailable.",{exact:true}).waitFor();
 assert.equal(await review.locator("li").count(),0);
 await p.evaluate(()=>window.employee());
 await panel.waitFor({state:"hidden"});await review.waitFor({state:"hidden"});
 console.log("Manager attendance open-shift review card: separate current date, capped and unresolved counts, two verified workspaces, expired reply and revoked access cleared.");
 console.log("Manager company calendar: two exact local days, zoned attendance and CSV, stale switch rejected, invalid timezone requires a manual day.");
 console.log("Chromium manager attendance: default off, date filter, two companies, suspended staff history retained, stale and mismatched rows rejected, role change closed; opt-in CSV checks fresh permissions and is canceled on workspace switch.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
