import test from "node:test";
import assert from "node:assert/strict";
import {createProfilePrivacyClient} from "../platform/profile-privacy-client.mjs";
import {mountProfilePrivacyView} from "../platform/profile-privacy-view.mjs";
const original={discoverable:false,headline:null,profile_visibility:"private",connection_policy:"nobody"};
class El {
  constructor(tagName){this.tagName=tagName;this.children=[];this.handlers={};this.textContent="";this.value="";}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(){}
  addEventListener(type,fn){this.handlers[type]=fn;}
  async fire(type){return this.handlers[type]?.({preventDefault(){}});}
}
const documentRef={createElement:t=>new El(t)};
function fixture(invoke){
  const root=new El("div");
  const requests=[];
  const supabase={functions:{async invoke(name,{body}){
    requests.push([name,body]);
    return invoke ? invoke(body) : {data:{success:true,privacy:body.action==="read"?original:body}};
  }}};
  const view=mountProfilePrivacyView({root,documentRef,supabase,locale:"en"});
  const details=root.children[0],[,status,retry,form]=details.children,fields=form.children[0];
  return {root,requests,view,details,status,retry,form,fields,supabase};
}
test("the privacy panel loads only when opened and saves only on explicit submit",async()=>{
  const h=fixture();
  assert.deepEqual(h.requests,[]);assert.equal(h.form.hidden,true);
  h.details.open=true;await h.details.fire("toggle");
  assert.deepEqual(h.requests,[["profile-privacy-settings",{action:"read"}]]);
  assert.equal(h.form.hidden,false);
  const [search,headline,visibility,policy]=h.fields.children.map(l=>l.children[0]);
  assert.equal(visibility.value,"private");assert.equal(search.checked,false);
  headline.value="  Engineer  ";visibility.value="connections";policy.value="company_only";
  await h.form.fire("submit");
  assert.deepEqual(h.requests[1],["profile-privacy-settings",{discoverable:false,headline:"Engineer",
    profile_visibility:"connections",connection_policy:"company_only"}]);
  assert.equal(h.status.textContent,"Privacy settings saved.");
});
test("a failed read exposes no defaults, explicit retry works, and logout clears in-flight content",async()=>{
  let resolveRequest,first=true;
  const h=fixture(()=>first ? (first=false,{error:new Error("Unavailable")}) : new Promise(r=>{resolveRequest=r;}));
  h.details.open=true;await h.details.fire("toggle");
  assert.equal(h.form.hidden,true);assert.equal(h.retry.hidden,false);
  const pending=h.retry.fire("click");
  h.view.destroy();resolveRequest({data:{success:true,privacy:original}});await pending;
  assert.deepEqual(h.root.children,[]);assert.equal(h.form.hidden,true);
});
test("client strips unsupported keys and rejects malformed values and responses",async()=>{
  const requests=[];
  const client=createProfilePrivacyClient({supabase:{functions:{async invoke(_,{body}){
    requests.push(body);return {data:{success:true,privacy:{...original,internal:true}}};
  }}}});
  assert.deepEqual(await client.save({...original,user_id:"not-sent"}),original);
  assert.deepEqual(requests,[original]);
  await assert.rejects(async()=>client.save({...original,profile_visibility:"other"}),/Invalid/);
  await assert.rejects(createProfilePrivacyClient({supabase:{functions:{async invoke(){
    return {data:{success:true,privacy:{...original,discoverable:1}}};
  }}}}).load(),/Invalid/);
});

test("the legacy account's privacy client pins requests to its authenticated session",async()=>{
  let session={user:{id:"first"},access_token:"synthetic-fixture"};
  const calls=[];
  const supabase={auth:{async getSession(){return {data:{session}};}},functions:{async invoke(_,options){
    calls.push(options);return {data:{success:true,privacy:original}};
  }}};
  const client=createProfilePrivacyClient({supabase,sessionUserId:"first"});
  await client.load();
  assert.deepEqual(calls,[{body:{action:"read"},headers:{Authorization:"Bearer synthetic-fixture"}}]);
  session={...session,user:{id:"second"}};
  await assert.rejects(client.save(original),/session changed/);
  assert.equal(calls.length,1);
});
