/** Verify Settings > Work teams in Chromium; requests only to in-memory fixtures. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const start=source.indexOf("async function stCompanyTeams()");
const entry=source.slice(start,source.indexOf("\nfunction stCustom(",start));
const origin="http://team-staff-fixture.invalid";
const body=`<!doctype html><div id="stBody"></div><script type="module">
const $=id=>document.getElementById(id),q=(s,root)=>root.querySelector(s);
const esc=s=>{const e=document.createElement("span");e.textContent=s;return e.innerHTML;};
const Owner={sTab:"teams"}, A={activeNav:"settings"}, getAppLocale=()=>"en", companyCustomMode=()=>true;
const uid=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const north=uid(10),south=uid(20),actor=uid(1);
let scope,snap;
window.callCount=0;window.held=false;window.fail=false;window.writes=[];window.writeMode="ok";
const teams={[north]:[uid(11),uid(12)],[south]:[uid(21)]};
const users={[uid(11)]:Array.from({length:26},(_,i)=>uid(i+100)),[uid(12)]:[uid(126)],[uid(21)]:[uid(200)]};
const db={
  auth:{async getSession(){return {data:{session:{user:{id:actor},access_token:"fixture"}}};}},
  from(table){
    const f={};
    return {select(){return this;},eq(k,v){f[k]=v;return this;},order(){return this;},async range(from,to){
      if(f.company_id!==scope)throw Error("Wrong company.");
      if(table==="company_team_overview")return {data:teams[scope].map((id,i)=>({company_id:scope,id,name:(scope===north?"North ":"South ")+(i+1),description:null,member_count:i===0?26:1,has_leader:true}))};
      if(table!=="company_team_memberships"||!teams[scope].includes(f.team_id)||f.status!=="active"||f.team_role!=="member")
        throw Error("Wrong assignment contract.");
      window.callCount++;
      const result=users[f.team_id].slice(from,to+1).map(user_id=>({company_id:f.company_id,team_id:f.team_id,user_id}));
      if(window.held)await new Promise(resolve=>window.release=resolve);
      return window.fail?{error:Error("Fixture unavailable")}:{data:result};
    }};
  },
  functions:{async invoke(which,{headers,body}){
    if(headers.Authorization!=="Bearer fixture"||body.company_id!==scope)throw Error("Wrong workspace contract.");
    if(which==="company-team-manage"){
      if(!["assign_member","remove_member"].includes(body.action)||body.team_role!=="member"||!teams[scope].includes(body.team_id)||
         (body.action==="assign_member"&&body.user_id!==uid(999)))throw Error("Wrong staff assignment contract.");
      window.writes.push(body);
      const target=users[body.team_id];
      if(body.action==="remove_member"){
        const found=target.indexOf(body.user_id);
        if(found<0)return {error:{context:new Response(JSON.stringify({code:"ASSIGNMENT_CHANGED"}),{status:409})}};
        if(window.writeMode==="lost")return {error:Error("Fixture response lost")};
        target.splice(found,1);
        if(window.writeMode==="hold")await new Promise(resolve=>window.releaseWrite=resolve);
        return {data:{success:true,assignment:{id:uid(991),company_id:body.company_id,team_id:body.team_id,
          team_role:"member",status:"left",user_id:body.user_id}}};
      }
      if(target.includes(body.user_id))
        return {error:{context:new Response(JSON.stringify({code:"ALREADY_ASSIGNED"}),{status:409})}};
      target.push(body.user_id);
      if(window.writeMode==="hold")await new Promise(resolve=>window.releaseWrite=resolve);
      if(window.writeMode==="lost")return {error:Error("Fixture response lost")};
      return {data:{success:true,assignment:{id:uid(990),company_id:body.company_id,team_id:body.team_id,
        team_role:"member",company_role:"member",status:"active",user_id:body.user_id}}};
    }
    if(which!=="company-member-admin-directory")throw Error("Wrong directory contract.");
    const directory=[...new Set(teams[scope].flatMap(team=>users[team]))].filter(id=>id!==uid(999)).map((id,i)=>({id,active:true,full_name:(scope===north?"North staff ":"South staff ")+(i+1),employee_code:"hidden-personnel-code"}));
    directory.push({id:uid(999),active:true,full_name:"Unassigned employee",employee_code:"F999"});
    directory.push({id:uid(998),active:false,full_name:"Suspended employee",employee_code:"F998"});
    return {data:{success:true,company_id:scope,employees:directory}};
  }}
};
window.teamHubCompanyContextProvider={enabled:true,getSnapshot:()=>snap};
window.TEAMHUB_COMPANY_TEAM_STAFF_ENABLED=location.search!=="?off";
window.TEAMHUB_COMPANY_TEAM_STAFF_ASSIGN_ENABLED=location.search==="?assign";
window.TEAMHUB_COMPANY_TEAM_STAFF_REMOVE_ENABLED=location.search==="?remove";
${entry}
window.choose=label=>{
  scope=label==="North"?north:south;
  snap={authStatus:"authenticated",userId:actor,gate:{allowed:true,decision:"open_dashboard",companyId:scope,role:"owner"},
    company:{active:{ok:true,company:{id:scope,name:label},actor:{user_id:actor,company_id:scope,role:"owner"}}}};
  void stCompanyTeams();
};
window.choose("North");
</script>`;
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
try{
  const page=await browser.newPage();page.setDefaultTimeout(5500);
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==="/")return route.fulfill({contentType:"text/html",body});
    if(!/^\/platform\/[a-z-]+\.mjs$/.test(url.pathname))return route.abort();
    return route.fulfill({contentType:"text/javascript",body:await readFile(new URL(".."+url.pathname,import.meta.url),"utf8")});
  });
  const cards=page.locator("#companyTeamOverview article");
  await page.goto(origin+"/?off");
  await cards.first().waitFor();
  assert.equal(await cards.locator("summary").count(),0);
  await page.goto(origin);
  const first=cards.filter({has:page.getByRole("heading",{name:"North 1",exact:true})});
  const second=cards.filter({has:page.getByRole("heading",{name:"North 2",exact:true})});
  await first.waitFor();
  assert.equal(await page.evaluate(()=>window.callCount),0);
  await first.locator("summary").click();
  assert.equal(await first.getByText("Assign a staff member",{exact:true}).count(),0);
  assert.equal(await first.getByRole("button",{name:/Remove assignment/}).count(),0);
  await first.getByText("North staff 25",{exact:true}).waitFor();
  assert.equal(await first.getByRole("listitem").count(),25);
  assert.doesNotMatch(await first.textContent(),/Unassigned employee|hidden-personnel-code|North staff 26/);
  await first.getByRole("button",{name:"Next staff"}).click();
  await first.getByText("North staff 26",{exact:true}).waitFor();
  assert.equal(await first.getByRole("listitem").count(),1);
  await page.evaluate(()=>{window.fail=true;});
  await first.getByRole("button",{name:"Previous staff"}).click();
  await first.getByText("Could not load team staff.").waitFor();
  await page.evaluate(()=>{window.fail=false;});
  await first.getByRole("button",{name:"Try again"}).click();
  await first.getByText("North staff 25",{exact:true}).waitFor();
  await first.locator("summary").click();
  await first.locator("li").first().waitFor({state:"detached"});
  await page.evaluate(()=>{window.held=true;});
  await second.locator("summary").click();
  await page.waitForFunction(()=>typeof window.release==="function");
  await page.evaluate(()=>{window.choose("South");window.held=false;window.release();});
  const south=cards.filter({has:page.getByRole("heading",{name:"South 1",exact:true})});
  await south.locator("summary").click();
  await south.getByText("South staff 1",{exact:true}).waitFor();
  assert.doesNotMatch(await page.locator("#companyTeamOverview").textContent(),/North staff/);
  await page.goto(origin+"/?assign");
  const openEditor=async card=>{
    await card.locator("summary").filter({hasText:"Active staff names"}).click();
    await card.getByText("Assign a staff member",{exact:true}).click();
    const select=card.getByLabel("Employee",{exact:true});
    await select.locator("option").filter({hasText:"Unassigned employee"}).waitFor({state:"attached"});
    assert.equal(await select.locator("option").filter({hasText:"Suspended employee"}).count(),0);
    await select.selectOption({label:"Unassigned employee · F999"});
    return {select,save:card.getByRole("button",{name:"Assign to team",exact:true})};
  };
  let editor=await openEditor(second);
  await editor.save.click();
  await second.getByText("Staff member assigned.",{exact:true}).waitFor();
  await second.locator("li").filter({hasText:/^Unassigned employee$/}).waitFor();
  await editor.select.selectOption({label:"Unassigned employee · F999"});
  await editor.save.click();
  await second.getByText("This staff member is already assigned.",{exact:true}).waitFor();
  assert.equal((await page.evaluate(()=>window.writes))[0].team_id,"00000000-0000-4000-8000-000000000012");
  editor=await openEditor(first);
  await page.evaluate(()=>window.writeMode="lost");
  await editor.save.click();
  await first.getByText(/Assignment was not confirmed/).waitFor();
  assert.ok(await editor.save.isDisabled());
  await first.getByText("Assign a staff member",{exact:true}).click();
  await first.getByText("Assign a staff member",{exact:true}).click();
  assert.ok(await editor.save.isDisabled());
  await page.evaluate(()=>{window.choose("South");window.writeMode="hold";});
  editor=await openEditor(south);
  await editor.save.click();
  await page.waitForFunction(()=>typeof window.releaseWrite==="function");
  await page.evaluate(()=>{window.choose("North");window.releaseWrite();});
  await first.waitFor();
  assert.equal(await page.getByText("Staff member assigned.",{exact:true}).count(),0);
  assert.equal((await page.evaluate(()=>window.writes)).length,4);
  await page.goto(origin+"/?remove");
  await second.locator("summary").filter({hasText:"Active staff names"}).click();
  const remove=second.getByRole("button",{name:/^Remove assignment for North staff 27/});
  page.once("dialog",async dialog=>{assert.match(dialog.message(),/North · North 2 · North staff 27/);await dialog.dismiss();});
  await remove.click();
  assert.equal((await page.evaluate(()=>window.writes)).length,0);
  page.once("dialog",d=>d.accept());
  await remove.click();
  await second.getByText("Staff assignment removed.",{exact:true}).waitFor();
  await second.locator("li").filter({hasText:/^North staff 27$/}).waitFor({state:"detached"});
  assert.deepEqual((await page.evaluate(()=>window.writes))[0],{action:"remove_member",
    company_id:"00000000-0000-4000-8000-000000000010",team_id:"00000000-0000-4000-8000-000000000012",
    user_id:"00000000-0000-4000-8000-000000000126",team_role:"member"});
  await first.locator("summary").filter({hasText:"Active staff names"}).click();
  const uncertain=first.getByRole("button",{name:/^Remove assignment for North staff 1 ·/});
  await page.evaluate(()=>window.writeMode="lost");
  page.once("dialog",d=>d.accept());await uncertain.click();
  await first.getByText(/Removal was not confirmed/).waitFor();
  await uncertain.waitFor();assert.ok(await uncertain.isDisabled());
  const late=first.getByRole("button",{name:/^Remove assignment for North staff 2 ·/});
  await page.evaluate(()=>window.writeMode="hold");
  page.once("dialog",d=>d.accept());await late.click();
  await page.waitForFunction(()=>typeof window.releaseWrite==="function");
  await page.evaluate(()=>{window.choose("South");window.releaseWrite();});
  await south.waitFor();
  assert.equal(await page.getByText("Staff assignment removed.",{exact:true}).count(),0);
  assert.equal((await page.evaluate(()=>window.writes)).length,3);
  console.log("Chromium Settings team roster: default off; lazy names, exact team/company, 25+ members, retry, close and workspace switch cleanup; scoped staff assignment, duplicate, uncertain write, late receipt dropped; staff removal confirmed for exact company/team/person, uncertain and switched-workspace writes isolated.");
}finally{await browser.close();}
