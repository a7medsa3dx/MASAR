/** Chromium exercise of real discovery and profile UI against in-browser synthetic Auth/API. */
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const html=`<!DOCTYPE html><html lang="en"><body><script type="module">
import {installLegacyGlobalSocialBridge} from "/platform/legacy-global-social-bridge.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
let session={access_token:"synthetic-only",user:{id:id(1)}},listen=()=>{};
window.getAppLocale=()=>"en";window.badgeCalls=[];window.blockNext=false;
window.signOut=()=>{session=null;listen("SIGNED_OUT",null);};
const db={auth:{async getSession(){return {data:{session}};},onAuthStateChange(fn){listen=fn;return {data:{subscription:{unsubscribe(){}}}};}},
functions:{async invoke(name,opts){
  if(name==="connection-inbox")return {data:{success:true,view:opts.body.view,items:[]}};
  if(name==="global-user-discovery")return {data:{success:true,users:[
    {userId:id(2),username:"first",displayName:"First Fixture"},
    {userId:id(3),username:"second",displayName:"Second Fixture"}]}};
  if(name==="company-employee-ratings"){
    if(opts.headers.Authorization!=="Bearer synthetic-only")throw new Error("Wrong token");
    window.badgeCalls.push(opts.body);
    if(window.blockNext){window.blockNext=false;await new Promise(r=>{window.releaseBadge=r;});}
    return {data:{score:opts.body.profile_id===id(2)?4:null}};
  }
  throw new Error("Unexpected request "+name);
}}};
const settings=location.search==="?off"?{}:{publicRatingBadgeEnabled:true};
installLegacyGlobalSocialBridge({db,enabled:true,windowRef:window,documentRef:document,...settings});
</script></body></html>`;
const server=createServer(async(req,res)=>{
  if(req.url==="/"||req.url==="/?off")return res.writeHead(200,{"Content-Type":"text/html"}).end(html);
  if(!/^\/platform\/[a-z-]+\.mjs$/.test(req.url))return res.writeHead(404).end();
  try{const data=await readFile(new URL(".."+req.url,import.meta.url));res.writeHead(200,{"Content-Type":"text/javascript"}).end(data);}
  catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
  const page=await browser.newPage();
  await page.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const badge=page.locator("[data-public-profile-rating-badge]");
  const search=async path=>{
    await page.goto(origin+path);
    await page.locator("#teamhub-global-social > summary").click();
    await page.getByRole("searchbox").fill("Fixture");
    await page.getByText("First Fixture",{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.badgeCalls),[]);
  };
  const first=()=>page.locator("li").filter({hasText:"First Fixture"}).getByRole("button",{name:"Open profile"}).click();
  const second=()=>page.locator("li").filter({hasText:"Second Fixture"}).getByRole("button",{name:"Open profile"}).click();
  const panel=page.locator("#teamhub-global-profile-preview");
  await search("/?off");await first();
  await panel.getByRole("heading",{name:"First Fixture"}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.badgeCalls),[]);

  await search("/");await first();await badge.waitFor();
  assert.equal(await badge.textContent(),"Shared rating: 4 / 5");
  assert.deepEqual(await page.evaluate(()=>window.badgeCalls),[
    {action:"get_public_badge",profile_id:"00000000-0000-4000-8000-000000000002"},
  ]);
  await panel.getByRole("button",{name:"Close profile"}).click();
  await badge.waitFor({state:"detached"});
  await page.evaluate(()=>{window.blockNext=true;});
  await first();await page.waitForFunction(()=>typeof window.releaseBadge==="function");
  await second();await panel.getByRole("heading",{name:"Second Fixture"}).waitFor();
  await page.evaluate(()=>{window.releaseBadge();delete window.releaseBadge;});
  await page.waitForFunction(()=>window.badgeCalls.length===3);
  assert.equal(await badge.count(),0);
  await first();await badge.waitFor();
  await page.locator("#teamhub-global-social > summary").click();
  await badge.waitFor({state:"detached"});
  await page.locator("#teamhub-global-social > summary").click();
  await first();await badge.waitFor();
  await page.evaluate(()=>window.signOut());
  await badge.waitFor({state:"detached"});
  console.log("Chromium public score: no prefetch, exact preview, default off, hide null, late switch, close and sign-out passed.");
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
