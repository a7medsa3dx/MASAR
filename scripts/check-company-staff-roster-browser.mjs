/** Real DOM with synthetic local-only tenant/account responses. */
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const html=`<!DOCTYPE html><html lang="en"><body><section id="dashboardSection"></section><script type="module">
import {installCompanyStaffRoster} from "/platform/company-staff-roster-view.mjs";
const uid=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const actor=uid(1),north=uid(10),south=uid(20);
let role="owner",userId=actor,companyId=north,snapshot;
const company=()=>companyId===north?"Fixture North":"Fixture South";
function set(){
  snapshot={authStatus:userId?"authenticated":"unauthenticated",userId,
    gate:{allowed:true,decision:"open_dashboard",companyId,role},
    company:{active:{actor:{user_id:userId,company_id:companyId,role},company:{id:companyId,name:company()}}}};
  window.dispatchEvent(new Event("teamhub:company-context-change"));
}
window.choose=name=>{companyId=name==="South"?south:north;set();};
window.member=()=>{role="member";set();};
window.signOut=()=>{userId=null;set();};
window.calls=[];window.hold=false;window.patch=null;window.conflict=false;window.createUnknown=false;window.readFails=false;
const firstRevision="2026-12-11T10:00:00.123456+00:00",secondRevision="2026-12-11T10:01:00Z";
set();
const supabase={
  auth:{async getSession(){return {data:{session:userId?{user:{id:userId},access_token:"roster-fixture"}:null}};}},
  functions:{async invoke(name,options){
    if(!["company-member-admin-directory","admin-update-company-member","admin-create-employee","company-invitations"].includes(name)||options.headers.Authorization!=="Bearer roster-fixture"||
       options.body.company_id!==companyId)throw Error("Wrong company or session");
    const scope=companyId,label=company();
    window.calls.push({name,scope});
    if(name==="company-invitations"){
      const b=options.body;
      if(b.action!=="create_staff_link"||b.actor_user_id!==actor||b.app_origin!==location.origin||
          b.role!=="member"||b.team_id!==null)throw Error("Invalid fixture invitation request");
      if(window.hold){window.hold=false;await new Promise(resolve=>window.release=resolve);}
      if(window.inviteUnknown)return {error:new Error("Fixture response lost")};
      return {data:{success:true,actor_user_id:actor,invitation:{id:uid(102),company_id:scope,
        email:b.email,invited_role:"member",team_id:null,status:"pending",expires_at:new Date(Date.now()+60000).toISOString()},
        invite_url:location.origin+"/invite?token="+"a".repeat(64)}};
    }
    if(name==="admin-create-employee"){
      const {company_id,username,employee_code,full_name,password}=options.body;
      if(password!=="FixtureCreate123"||company_id!==companyId)throw Error("Wrong fixture credentials or company");
      if(window.hold){window.hold=false;await new Promise(resolve=>window.release=resolve);}
      window.created={company_id,username,employee_code,full_name};
      if(window.createUnknown)return {error:new Error("Fixture response lost")};
      return {data:{success:true,company_id,employee_code,username,employee_id:uid(99)}};
    }
    if(name==="admin-update-company-member"){
      const body=options.body;
      if(body.expected_revision!==(window.patch?secondRevision:firstRevision)||body.employee_id!==uid(scope===north?31:32))
        throw Error("Wrong employee revision");
      if(window.conflict)return {error:{context:new Response(JSON.stringify({code:"MEMBERSHIP_CHANGED"}),{status:409})}};
      window.patch=body;
      return {data:{success:true,employee:{company_id:scope,user_id:body.employee_id,display_name:body.display_name,
        job_title:body.job_title,status:body.active?"active":"suspended",updated_at:secondRevision}}};
    }
    if(window.hold){window.hold=false;await new Promise(resolve=>window.release=resolve);}
    if(window.readFails)return {error:new Error("Fixture directory unavailable")};
    return {data:{success:true,company_id:scope,employees:[{id:uid(scope===north?31:32),
      full_name:window.patch?.display_name??label+" staff",active:window.patch?.active??scope===north,
      revision:window.patch?secondRevision:firstRevision,job_title:"Support",email:"not-shown@example.invalid"}]}};
  }}
};
if(location.search!=="?off")window.TEAMHUB_COMPANY_STAFF_ROSTER_ENABLED=true;
if(location.search==="?edit")window.TEAMHUB_COMPANY_STAFF_EDITOR_ENABLED=true;
if(location.search==="?create")window.TEAMHUB_COMPANY_STAFF_CREATE_ENABLED=true;
if(location.search==="?invite"){window.TEAMHUB_COMPANY_STAFF_INVITATION_ENABLED=true;window.TEAMHUB_COMPANY_INVITE_LINKS_ENABLED=true;}
const provider={enabled:true,getSnapshot:()=>snapshot};
installCompanyStaffRoster({windowRef:window,provider,supabase});
</script></body></html>`;
const server=createServer(async(req,res)=>{
  if(req.url==="/"||req.url==="/?off"||req.url==="/?edit"||req.url==="/?create"||req.url==="/?invite")return res.writeHead(200,{"Content-Type":"text/html"}).end(html);
  if(!/^\/platform\/[a-z-]+\.mjs$/.test(req.url))return res.writeHead(404).end();
  try{const data=await readFile(new URL(".."+req.url,import.meta.url));res.writeHead(200,{"Content-Type":"text/javascript"}).end(data);}
  catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
  const p=await browser.newPage();p.setDefaultTimeout(7000);
  await p.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const panel=p.locator("[data-company-staff-roster]"),open=()=>panel.locator(":scope > summary").click();
  await p.goto(origin+"/?off");assert.equal(await panel.count(),0);
  await p.goto(origin+"/");assert.equal(await p.evaluate(()=>window.calls.length),0);
  await p.evaluate(()=>{window.hold=true;});await open();
  await p.waitForFunction(()=>typeof window.release==="function");
  await p.evaluate(()=>{window.choose("South");window.release();});
  await p.waitForFunction(()=>!document.querySelector("[data-company-staff-roster]").open);
  assert.doesNotMatch(await panel.textContent(),/Fixture North staff/);
  await open();
  await panel.getByText("Fixture South staff · Support · Suspended in workspace").waitFor();
  assert.doesNotMatch(await panel.textContent(),/not-shown/);
  assert.equal(await panel.locator("[data-company-staff-create]").count(),0);
  assert.equal(await panel.getByRole("button",{name:/^Edit /}).count(),0);
  await p.evaluate(()=>window.member());await panel.waitFor({state:"hidden"});
  assert.doesNotMatch(await panel.textContent(),/Fixture South staff/);
  await p.goto(origin+"/");await open();await panel.getByText("Fixture North staff · Support · Active").waitFor();
  await p.evaluate(()=>window.signOut());await panel.waitFor({state:"hidden"});
  assert.doesNotMatch(await panel.textContent(),/Fixture North staff/);
  await p.goto(origin+"/?edit");await open();
  await panel.getByRole("button",{name:"Edit Fixture North staff"}).click();
  await panel.getByLabel("Active in this workspace").uncheck();
  p.once("dialog",d=>d.dismiss());
  await panel.getByRole("button",{name:"Save changes"}).click();
  assert.equal(await p.evaluate(()=>window.calls.filter(c=>c.name==="admin-update-company-member").length),0);
  p.once("dialog",async d=>{assert.match(d.message(),/Fixture North · Fixture North staff/);await d.accept();});
  await panel.getByRole("button",{name:"Save changes"}).click();
  await panel.getByText("Fixture North staff · Support · Suspended in workspace").waitFor();
  assert.deepEqual(await p.evaluate(()=>window.patch),{company_id:"00000000-0000-4000-8000-000000000010",
    employee_id:"00000000-0000-4000-8000-000000000031",display_name:"Fixture North staff",job_title:"Support",
    active:false,expected_revision:"2026-12-11T10:00:00.123456+00:00"});
  await panel.getByRole("button",{name:"Edit Fixture North staff"}).click();
  await panel.getByLabel("Active in this workspace").check();
  await p.evaluate(()=>{window.conflict=true;});
  p.once("dialog",d=>d.accept());
  await panel.getByRole("button",{name:"Save changes"}).click();
  await panel.getByRole("status").getByText(/Staff record changed/).waitFor();
  assert.equal(await panel.getByRole("button",{name:/^Edit /}).count(),0);
  await p.goto(origin+"/?create");await open();
  const create=panel.locator("[data-company-staff-create]");
  await create.locator("summary").click();
  async function enterNew(){
    await create.getByLabel("Employee name").fill("Fixture New Hire");
    await create.getByLabel("Username").fill("fixture.new");
    await create.getByLabel("Employee code").fill("EMP919");
    await create.getByLabel("Initial password").fill("FixtureCreate123");
  }
  const createAction=create.getByRole("button",{name:"Review and create account"});
  await enterNew();p.once("dialog",d=>d.dismiss());await createAction.click();
  assert.equal(await create.getByLabel("Initial password").inputValue(),"");
  assert.equal(await p.evaluate(()=>window.calls.filter(c=>c.name==="admin-create-employee").length),0);
  await enterNew();
  p.once("dialog",async d=>{
    assert.match(d.message(),/Fixture North · Fixture New Hire · fixture.new · EMP919/);
    assert.doesNotMatch(d.message(),/FixtureCreate123/);await d.accept();
  });
  await createAction.click();await panel.getByRole("status").filter({hasText:"Employee account created."}).waitFor();
  assert.deepEqual(await p.evaluate(()=>window.created),{
    company_id:"00000000-0000-4000-8000-000000000010",username:"fixture.new",employee_code:"EMP919",full_name:"Fixture New Hire",
  });
  // A collapsed account form must not mask a completed write.
  await create.locator("summary").click();await enterNew();
  await p.evaluate(()=>{window.hold=true;delete window.release;});p.once("dialog",d=>d.accept());await createAction.click();
  await p.waitForFunction(()=>typeof window.release==="function");
  await create.locator("summary").click();
  await p.evaluate(()=>window.release());
  await panel.getByRole("status").filter({hasText:"Employee account created."}).waitFor();
  assert.equal(await p.evaluate(()=>window.calls.filter(c=>c.name==="admin-create-employee").length),2);

  // With an uncertain response, closing/reopening or a failed refresh does not unlock a repeat.
  await create.locator("summary").click();await enterNew();
  await p.evaluate(()=>{window.createUnknown=true;window.hold=true;delete window.release;});
  p.once("dialog",d=>d.accept());await createAction.click();
  await p.waitForFunction(()=>typeof window.release==="function");
  await create.locator("summary").click();
  await p.evaluate(()=>window.release());
  await panel.getByRole("status").filter({hasText:"Account creation was not confirmed."}).first().waitFor();
  await create.locator("summary").click();
  assert.equal(await createAction.isDisabled(),true);
  await p.evaluate(()=>{window.readFails=true;});
  await panel.getByRole("button",{name:"Refresh roster"}).click();
  await panel.getByRole("status").getByText(/Could not load/).waitFor();
  await create.locator("summary").click();
  assert.equal(await createAction.isDisabled(),true);
  await p.evaluate(()=>{window.readFails=false;window.createUnknown=false;});
  await panel.getByRole("button",{name:"Refresh roster"}).click();
  await panel.getByText("Fixture North staff · Support · Active").waitFor();
  await create.locator("summary").click();await enterNew();
  assert.equal(await createAction.isDisabled(),false);
  await p.evaluate(()=>{window.hold=true;delete window.release;});p.once("dialog",d=>d.accept());await createAction.click();
  await p.waitForFunction(()=>typeof window.release==="function");
  await p.evaluate(()=>{window.choose("South");window.release();});
  await p.waitForFunction(()=>!document.querySelector("[data-company-staff-roster]").open);
  assert.equal(await create.getByLabel("Initial password").inputValue(),"");
  assert.doesNotMatch(await panel.textContent(),/Employee account created/);
  const invite=panel.locator("[data-company-staff-invitation]");
  assert.equal(await invite.count(),0);
  await p.goto(origin+"/?invite");await open();
  const openInvite=()=>invite.locator("summary").click();
  const inviteEmail=invite.getByLabel("Employee email");
  const submitInvite=invite.getByRole("button",{name:"Review and create link"});
  const output=invite.getByLabel("Invitation link");
  const countInvites=()=>p.evaluate(()=>window.calls.filter(c=>c.name==="company-invitations").length);
  await openInvite();
  await inviteEmail.fill("member@example.invalid");
  p.once("dialog",d=>d.dismiss());await submitInvite.click();
  assert.equal(await countInvites(),0);
  p.once("dialog",async d=>{assert.match(d.message(),/Fixture North\nmember@example.invalid/);await d.accept();});
  await submitInvite.click();await invite.getByText("Link ready to copy. No message was sent.").waitFor();
  assert.equal(await output.inputValue(),origin+"/invite?token="+"a".repeat(64));
  await p.evaluate(()=>window.choose("South"));await output.waitFor({state:"hidden"});
  assert.equal(await output.inputValue(),"");
  await open();await openInvite();
  await inviteEmail.fill("lost@example.invalid");
  await p.evaluate(()=>{window.inviteUnknown=true;});
  p.once("dialog",d=>d.accept());await submitInvite.click();
  await invite.getByText(/Link creation was not confirmed/).waitFor();
  await openInvite();await openInvite();await inviteEmail.fill("lost@example.invalid");await submitInvite.click();
  await invite.getByText(/Link creation was not confirmed/).waitFor();
  assert.equal(await countInvites(),2);
  await inviteEmail.fill("pending@example.invalid");
  await p.evaluate(()=>{window.inviteUnknown=false;window.hold=true;delete window.release;});
  p.once("dialog",d=>d.accept());await submitInvite.click();
  await p.waitForFunction(()=>typeof window.release==="function");
  await p.evaluate(()=>{window.member();window.release();});
  await panel.waitFor({state:"hidden"});
  assert.equal(await output.inputValue(),"");
  console.log("Chromium invitation link: confirm and cancel, company switch clears result, uncertain response not repeated, role loss discards late result.");
  console.log("Chromium staff roster: default off, two workspaces, late response fenced, minimal fields, role/sign-out cleanup, explicit confirmation, pinned save, conflict recovery and scoped account creation, closed-form outcomes, and retry gated on roster refresh.");
}finally{
  await browser?.close();await new Promise(resolve=>server.close(resolve));
}
