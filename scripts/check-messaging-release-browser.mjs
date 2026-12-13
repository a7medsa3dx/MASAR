/** Isolated browser coverage for the existing global and company messaging boundaries. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const start=source.indexOf("// مركز الرسائل: زر واحد"),end=source.indexOf("// فتح إدارة الرسائل الذكية",start);
assert.ok(start>=0&&end>start);
const origin="http://messaging.fixture.invalid";
const html=`<!doctype html><html lang="en"><body>
<button id="mgrMessagesBtn">Legacy chat</button><div id="elChatPanel"></div>
<script type="module">
const $=id=>document.getElementById(id);
let tenant=location.search!=="?legacy",listener;
const tenantShellEnabled=()=>tenant;
window.setTenantMode=value=>{tenant=value;dispatchEvent(new Event("teamhub:company-context-change"));};
window.chatOpens=0;window.chatCloses=0;
window.getAppLocale=()=>"en";
window.ELChat={
 open(){window.chatOpens++;$("elChatPanel").classList.add("open");},
 close(){window.chatCloses++;$("elChatPanel").classList.remove("open");}
};
${source.slice(start,end)}
const {installLegacyGlobalSocialBridge}=await import("/platform/legacy-global-social-bridge.mjs");
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const actor=id(1),recipient=id(2),connection=id(3),stamp="2026-12-13T10:00:00.123456Z";
let hasAccepted=false,messages=[{id:id(11),sender_id:recipient,body:"From the global connection",created_at:stamp}];
window.calls=[];window.fixtureSignOut=()=>listener?.("SIGNED_OUT",null);
const database={auth:{async getSession(){return {data:{session:{user:{id:actor}}}};},
 onAuthStateChange(fn){listener=fn;return {data:{subscription:{unsubscribe(){}}}};}},
 functions:{async invoke(name,{body}){
  window.calls.push({name,body});
  if(name==="connection-inbox")return {data:{success:true,view:body.view,
    items:(hasAccepted?body.view==="accepted":body.view==="incoming")?[{
      id:connection,status:hasAccepted?"accepted":"pending",
      person:{id:recipient,username:"fixture_connection",full_name:"Synthetic contact"}
    }]:[]}};
  if(name==="connection-request"&&body.action==="accept"&&body.connection_id===connection){
    hasAccepted=true;return {data:{success:true,connection:{id:connection,requester_id:recipient,recipient_id:actor,status:"accepted"}}};
  }
  if(name==="connection-conversation"&&hasAccepted&&body.connection_id===connection){
    if(window.holdRead)await new Promise(resolve=>{window.releaseConversation=resolve;});
    return {data:{success:true,messages:messages.slice(),has_more:false}};
  }
  if(name==="connection-message"&&hasAccepted&&body.connection_id===connection){
    const msg={id:id(12),sender_id:actor,body:body.message,created_at:stamp.replace("123456","123457")};
    messages.push(msg);return {data:{success:true,message:msg}};
  }
  throw Error("Unexpected synthetic global route");
 }}};
installLegacyGlobalSocialBridge({db:database,enabled:location.search==="?global",
 messagingEnabled:location.search==="?global"});
</script></body></html>`;
const browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox","--disable-dev-shm-usage"]});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[];
 page.on("pageerror",e=>errors.push(e.message));
 page.setDefaultTimeout(6000);
 await page.route("**/*",async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin)return route.abort();
   if(url.pathname==="/")return route.fulfill({contentType:"text/html",body:html});
   if(!/^\/platform\/[a-z-]+\.mjs$/.test(url.pathname))return route.abort();
   await route.fulfill({contentType:"text/javascript",body:await readFile(new URL(".."+url.pathname,import.meta.url),"utf8")});
 });
 const button=page.locator("#mgrMessagesBtn");
 await page.goto(origin+"/?legacy");
 await page.waitForFunction(()=>window.chatOpens===0);
 await button.click();assert.equal(await page.evaluate(()=>chatOpens),1);
 await page.evaluate(()=>setTenantMode(true));
 assert.equal(await button.isHidden(),true);
 assert.equal(await page.evaluate(()=>chatCloses),1);
 await button.evaluate(el=>el.click());
 assert.equal(await page.evaluate(()=>chatOpens),1);
 assert.equal(await page.locator("#teamhub-global-social").count(),0);
 await page.goto(origin+"/?global");
 assert.equal(await button.isHidden(),true);
 const shell=page.locator("#teamhub-global-social");
 await shell.locator("summary").click();
 const inbox=page.locator("#teamhub-global-inbox"),conversation=page.locator("#teamhub-global-conversation");
 await inbox.getByText("Synthetic contact").waitFor();
 assert.equal(await inbox.getByRole("button",{name:"Message",exact:true}).count(),0);
 await inbox.getByRole("button",{name:"Accept",exact:true}).click();
 await inbox.getByText("No incoming requests.",{exact:true}).waitFor();
 await inbox.getByRole("button",{name:"Connected",exact:true}).click();
 await inbox.getByRole("button",{name:"Message",exact:true}).click();
 await conversation.getByText("From the global connection",{exact:true}).waitFor();
 await conversation.getByRole("textbox").fill("Reply from the isolated browser");
 await conversation.getByRole("button",{name:"Send",exact:true}).click();
 await conversation.getByText("Reply from the isolated browser",{exact:true}).waitFor();
 const sent=await page.evaluate(()=>calls.filter(e=>e.name==="connection-message"));
 assert.equal(sent.length,1);
 assert.deepEqual(Object.keys(sent[0].body).sort(),["connection_id","message"]);
 await page.evaluate(()=>{window.holdRead=true;});
 await conversation.getByRole("button",{name:"Refresh messages"}).click();
 await page.waitForFunction(()=>Boolean(window.releaseConversation));
 await page.evaluate(()=>{fixtureSignOut();releaseConversation();});
 assert.equal(await shell.count(),0);
 assert.equal(await button.isHidden(),true);
 assert.equal(await page.evaluate(()=>chatOpens),0);
 assert.deepEqual(errors,[]);
 console.log("Chromium messaging: existing global acceptance, conversation and one synthetic reply, session change clears results; tenant manager never opens legacy employee chat.");
}finally{await browser.close();}
