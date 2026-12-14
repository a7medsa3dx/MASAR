/** Production Settings entry point with fake companies and an intercepted, local-only transport. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const start=source.indexOf("async function stCompanyTeams()");
const entry=source.slice(start,source.indexOf("\nfunction stCustom(",start));
const origin="http://team-settings-fixture.invalid";
const html=`<!doctype html><div id="stBody"></div><script type="module">
const $=id=>document.getElementById(id),q=(s,root)=>root.querySelector(s);
const esc=s=>{const e=document.createElement("span");e.textContent=s;return e.innerHTML;};
const getAppLocale=()=>"en", companyCustomMode=()=>true;
const Owner={sTab:"teams"}, A={activeNav:"settings"};
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const actor=id(1), north=id(10), south=id(20), rows=[];
let scope, snap;
Object.assign(window,{writes:[], readFails:false, response:"ok"});
const db={
  auth:{async getSession(){return {data:{session:{user:{id:actor},access_token:"fixture-only"}}};}},
  from(table){
    let company;
    if(table!=="company_team_overview")throw Error("Wrong table");
    return {select(){return this;},eq(key,val){if(key!=="company_id"||val!==scope)throw Error("Wrong scope");company=val;return this;},
      order(){return this;},async range(){return window.readFails?{error:Error("Fixture unavailable")}:{data:rows.filter(row=>row.company_id===company)};}};
  },
  functions:{async invoke(name,{body,headers}){
    if(name!=="company-team-manage"||body.action!=="create_team"||body.company_id!==scope||
       headers.Authorization!=="Bearer fixture-only")throw Error("Wrong contract");
    window.writes.push(body);
    if(window.response==="duplicate")return {error:{context:new Response(JSON.stringify({code:"TEAM_NAME_TAKEN"}),{status:409})}};
    const team={id:id(30+window.writes.length), company_id:scope,name:body.name,description:body.description,status:"active"};
    rows.push({...team,member_count:0,has_leader:false});
    if(window.response==="hold")await new Promise(resolve=>window.release=resolve);
    if(window.response==="lost")return {error:Error("Connection interrupted")};
    return {data:{success:true,team}};
  }}
};
window.teamHubCompanyContextProvider={enabled:true,getSnapshot:()=>snap};
window.TEAMHUB_COMPANY_TEAM_CREATE_ENABLED=location.search!=="?off";
${entry}
window.choose=(label,role="owner")=>{
  scope=label==="North"?north:south;
  snap={authStatus:"authenticated",userId:actor,gate:{allowed:true,decision:"open_dashboard",companyId:scope,role},
    company:{active:{company:{id:scope,name:label},actor:{user_id:actor,company_id:scope,role}}}};
  if(role==="member")$("stBody").replaceChildren();else void stCompanyTeams();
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
    if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:html});
    if(!/^\/platform\/[a-z-]+\.mjs$/.test(url.pathname))return route.abort();
    return route.fulfill({contentType:"text/javascript",body:await readFile(new URL(".."+url.pathname,import.meta.url),"utf8")});
  });
  const add=page.getByRole("button",{name:"Create team",exact:true}),name=page.getByLabel("Team name", {exact:true});
  const writes=()=>page.evaluate(()=>window.writes);
  await page.goto(origin+"/?off");
  await page.getByText("No active teams on this page.").waitFor();
  assert.equal(await name.count(),0);
  await page.goto(origin);
  await name.fill("  Support team  ");
  await page.getByLabel("Description (optional)").fill("  Customer help  ");
  await add.click();
  await page.getByRole("status").getByText("Team created.").waitFor();
  await page.getByRole("heading",{name:"Support team"}).waitFor();
  assert.deepEqual(await writes(),[{action:"create_team",company_id:"00000000-0000-4000-8000-000000000010",name:"Support team",description:"Customer help"}]);
  await page.evaluate(()=>{window.response="duplicate";});
  await name.fill("Support team");await add.click();
  await page.getByRole("status").getByText("That team name already exists.").waitFor();
  assert.ok(await add.isEnabled());
  await page.evaluate(()=>{window.response="lost";window.readFails=true;});
  await name.fill("Field team");await add.click();
  await page.getByRole("status").getByText(/Team creation was not confirmed/).waitFor();
  assert.ok(await add.isDisabled());
  await page.getByText("Company teams could not load.").waitFor();
  await page.evaluate(()=>{window.readFails=false;});
  await page.getByRole("button",{name:"Try again",exact:true}).click();
  await page.getByRole("heading",{name:"Field team"}).waitFor();
  assert.ok(await add.isDisabled());
  assert.equal((await writes()).length,3);
  await page.evaluate(()=>{window.choose("South","admin");window.response="hold";window.readFails=false;});
  await name.fill("South support");await add.click();
  await page.waitForFunction(()=>typeof window.release==="function");
  assert.ok(await add.isDisabled());
  await page.evaluate(()=>{window.choose("North");window.release();});
  await page.getByRole("heading",{name:"Support team"}).waitFor();
  assert.equal(await page.getByText("South support").count(),0);
  assert.equal(await page.getByText("Team created.",{exact:true}).count(),0);
  await page.evaluate(()=>window.choose("North","member"));
  assert.equal(await name.count(),0);
  assert.equal((await writes()).length,4);
  console.log("Chromium Settings teams: default off, owner/admin creation, exact company, duplicate, uncertain response and late confirmation fenced.");
}finally{await browser.close();}
