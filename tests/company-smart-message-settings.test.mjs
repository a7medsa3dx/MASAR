import {test} from "node:test";
import assert from "node:assert/strict";
import {buildCompanySmartMessageSettings} from "../supabase/functions/company-smart-message-settings/handler.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [actor,company,employee,saved]=[1,2,3,4].map(id);
const origin="https://teamhub-staging-fixture.pages.dev";
const updated_at="2026-12-13T08:00:00.123456Z";
const scope={company_id:company,employee_id:employee,event_key:"check_in"};
const settings={title:"Example",body:"Example message",enabled:true,visual_style:"success",animation:"fade",
  message_size:"large",accent_color:"#119988",sound_enabled:false,sound_type:"soft"};
const read={action:"read",...scope};
const write={action:"save",...scope,expected_updated_at:updated_at,settings,confirmed:true};
function fixture({enabled=true,user={},claims={},result={data:{...scope,id:null,updated_at:null,settings:null}},responseError=false}={}){
  const calls=[];
  const reply=buildCompanySmartMessageSettings({
    origin,enabled:()=>enabled,
    getAuth:()=>({
      getUser:async token=>{calls.push(["user",token]);return {data:{user:{id:actor,is_anonymous:false,email_confirmed_at:"2026-12-01T00:00:00Z",...user}}};},
      getClaims:async token=>{calls.push(["claims",token]);return {data:{claims:{sub:actor,aal:"aal2",...claims}}};},
    }),
    getService:()=>({rpc:async(name,params)=>{calls.push([name,params]);if(responseError)throw Error("fake adapter");return result;}}),
  });
  const request=(body,headers={})=>reply(new Request("http://127.0.0.1/settings",{method:"POST",
    headers:{Origin:origin,Authorization:"Bearer fixture-token",...headers},body:JSON.stringify(body)}));
  return {calls,request};
}
test("disabled/wrong preview, unknown fields and stale request format fail before auth and storage",async()=>{
  const disabled=fixture({enabled:false});
  assert.equal((await disabled.request(read)).status,403);
  assert.deepEqual(disabled.calls,[]);
  const f=fixture();
  assert.equal((await f.request(read,{Origin:"https://other.invalid"})).status,403);
  assert.equal((await f.request({...read,actor_id:id(9)})).status,400);
  assert.equal((await f.request({...write,confirmed:false})).status,400);
  assert.equal((await f.request({...write,expected_updated_at:"2026-02-31T00:00:00Z"})).status,400);
  assert.equal((await f.request({...write,settings:{...settings,body:"x".repeat(9000)}})).status,413);
  assert.deepEqual(f.calls,[]);
});
test("verified actor and exact company, employee and occasion are used for both read and reviewed save",async()=>{
  const f=fixture({result:{data:{...scope,id:saved,updated_at,settings,private_extra:"do not forward"}}});
  const r=await f.request({...read,company_id:company.toUpperCase()});
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{...scope,id:saved,updated_at,settings});
  assert.equal(r.headers.get("Cache-Control"),"private, no-store");
  const params={p_actor:actor,p_company:company,p_employee:employee,p_event:"check_in"};
  assert.deepEqual(f.calls,[["user","fixture-token"],["read_reviewed_company_smart_message",params]]);
  const s=fixture({result:{data:{...scope,id:saved,updated_at,changed:true,settings}}});
  const savedResponse=await s.request(write);
  assert.deepEqual(await savedResponse.json(),{...scope,id:saved,updated_at,changed:true});
  assert.deepEqual(s.calls[1],["save_reviewed_company_smart_message",{...params,p_expected_updated_at:updated_at,p_settings:settings}]);
  const empty=await fixture().request(read);
  assert.deepEqual(await empty.json(),{...scope,id:null,updated_at:null,settings:null});
});
test("anonymous, unverified, MFA and scoped denials cannot confirm a read",async()=>{
  assert.equal((await fixture({user:{is_anonymous:true}}).request(read)).status,401);
  assert.equal((await fixture({user:{email_confirmed_at:null}}).request(read)).status,401);
  const m=fixture({user:{factors:[{status:"verified"}]},claims:{aal:"aal1"}});
  assert.equal((await m.request(read)).status,403);
  assert.equal(m.calls.length,2);
  assert.equal((await fixture({result:{error:{code:"42501"}}}).request(read)).status,403);
  assert.equal((await fixture({result:{error:{code:"PT409"}}}).request(write)).status,409);
  assert.equal((await fixture({result:{data:{...scope,company_id:id(9),id:saved,updated_at,settings}}}).request(read)).status,503);
  assert.equal((await fixture({result:{data:{...scope,id:null,updated_at,settings:null}}}).request(read)).status,503);
  assert.equal((await fixture({responseError:true}).request(write)).status,503);
});
