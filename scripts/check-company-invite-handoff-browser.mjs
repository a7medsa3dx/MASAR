/** Invite handoff UI in Chromium with mocked company context and no live calls. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
const origin="http://invite-fixture.invalid";
const body=`<!doctype html><html lang="en"><body><main class="container"><section id="loginSection"></section></main>
<script type="module">
import {consumeCompanyInviteLink,installCompanyInviteLink} from "/platform/company-invite-link.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const userId=id(1),companyId=id(10),mode=new URL(location.href).searchParams.get("mode");
const role=mode==="unsupported"?"team_leader":"member";
const company={id:companyId,name:"South Fixture",role};
window.calls={accept:0,refresh:0,select:0};
const provider={enabled:true,getSnapshot:()=>({authStatus:"authenticated",userId}),
  async reloadCompanyChoices(){window.calls.refresh++;return {userId,company:{companies:[company]}};},
  async selectCompany(target){
    if(target!==companyId)throw Error("Unexpected workspace");
    window.calls.select++;
    if(mode==="recover"&&window.calls.select===1)throw Error("Fixture transport failure");
    return {authStatus:"authenticated",userId,gate:{allowed:true,decision:"open_dashboard",companyId,role},
      company:{active:{actor:{user_id:userId,company_id:companyId,role},company}}};
  },
};
installCompanyInviteLink({windowRef:window,provider,enabled:true,invite:consumeCompanyInviteLink(window),supabase:{
 auth:{async getSession(){return {data:{session:{user:{id:userId},access_token:"synthetic-access"}}};}},
 functions:{async invoke(name,options){
   if(name!=="company-invitations"||options.body.action!=="accept"||!options.body.token)throw Error("Unexpected operation");
   window.calls.accept++;
   return {data:{success:true,membership:{company_id:companyId,role,team_id:null,status:"accepted"}}};
 }},
}});
</script></body></html>`;
try {
  const page=await browser.newPage();page.setDefaultTimeout(4000);
  await page.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==="/invite")return route.fulfill({contentType:"text/html",body});
    if(!/^\/platform\/[a-z-]+\.mjs$/.test(url.pathname))return route.abort();
    await route.fulfill({contentType:"text/javascript",body:await readFile(new URL(".."+url.pathname,import.meta.url),"utf8")});
  });
  for(const mode of ["unsupported","recover"]){
    const token="ab".repeat(32);
    await page.goto(origin+"/invite?token="+token+"&mode="+mode);
    const panel=page.locator("[data-company-invite-link]");
    await panel.getByRole("button",{name:"Accept invitation"}).click();
    await panel.getByRole("button",{name:"Open the company"}).click();
    await panel.getByRole("button",{name:"Refresh my companies"}).waitFor();
    assert.doesNotMatch(page.url(),new RegExp(token));
    assert.doesNotMatch(await panel.textContent(),new RegExp(token));
    assert.deepEqual(await page.evaluate(()=>window.calls),{accept:1,refresh:1,select:1});
    if(mode==="recover"){
      await panel.getByRole("button",{name:"Refresh my companies"}).click();
      await panel.getByRole("button",{name:"Open the company"}).click();
      await panel.waitFor({state:"detached"});
      assert.deepEqual(await page.evaluate(()=>window.calls),{accept:1,refresh:2,select:2});
    }
  }
  console.log("Chromium invitation handoff: unsupported dashboard stays visible, opening recovers without accepting twice.");
} finally { await browser.close(); }
