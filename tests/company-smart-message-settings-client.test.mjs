import test from "node:test";
import assert from "node:assert/strict";
import {createCompanySmartMessageSettingsClient} from "../platform/company-smart-message-settings-client.mjs";
import {buildCompanySmartMessageSettings} from "../supabase/functions/company-smart-message-settings/handler.mjs";

const uid = n => `12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const [manager,company,other,employee,row] = [1,2,3,4,5].map(uid);
const snapshot = (companyId=company,role="owner") => ({userId:manager,gate:{allowed:true,decision:"open_dashboard",role,companyId}});
const settings = {title:"أحسنت",body:"شكرًا على مجهودك",enabled:true,accent_color:"#1c7890",sound_enabled:false,
  visual_style:"success",animation:"fade",message_size:"large",sound_type:"soft"};
const scope = {company_id:company,employee_id:employee,event_key:"check_in"};
const stamp = "2026-12-13T09:00:00.123456+00:00";
const read = {...scope,id:row,updated_at:stamp,settings};
const deferred = () => {let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};

function harness() {
  let selection = {employeeId:employee,eventKey:"check_in",inRoster:true}, state = snapshot(), enabled = true;
  let session = async () => ({data:{session:{user:{id:manager},access_token:"synthetic-manager-session"}}});
  let response = async () => ({data:read});
  const calls = [], provider = {enabled:true,getSnapshot:()=>state};
  const client = createCompanySmartMessageSettingsClient({getProvider:()=>provider,getSelection:()=>selection,enabled:()=>enabled,
    supabase:{auth:{getSession:()=>session()},functions:{async invoke(name,input){calls.push({name,...input});return response(input);}}}});
  return {client,calls,setState:value=>{state=value;},setSelection:value=>{selection=value;},setEnabled:value=>{enabled=value;},
    setResponse:fn=>{response=fn;},setSession:fn=>{session=fn;}};
}

test("uses the exact Edge contract and preserves microseconds when saving an explicitly reviewed record",async()=>{
  const h=harness(), {client,calls}=h;
  let expected = null;
  const origin = "https://example.test";
  const handler=buildCompanySmartMessageSettings({origin,enabled:()=>true,
    getAuth:()=>({getUser:async token=>({data:{user:{id:manager,is_anonymous:false,email_confirmed_at:"2026-12-01T01:00:00Z"}}})}),
    getService:()=>({async rpc(name,params){
      assert.equal(params.p_actor,manager);
      if(name.startsWith("read_")) return {data:read};
      expected=params.p_expected_updated_at;
      return {data:{...scope,id:row,updated_at:"2026-12-13T09:00:00.123457+00:00",changed:true}};
    }})
  });
  h.setResponse(async input=>{
    const reply=await handler(new Request(origin,{method:"POST",body:JSON.stringify(input.body),
      headers:{Origin:origin,...input.headers}}));
    return reply.ok ? {data:await reply.json()} : {error:{context:reply}};
  });
  assert.equal((await client.save(settings,true)).state,"review-required");
  assert.equal((await client.read()).updatedAt,stamp);
  assert.equal(client.canSave(),true);
  assert.equal((await client.save(settings,false)).state,"invalid");
  assert.equal((await client.save(settings,true)).state,"saved");
  assert.equal(expected,stamp);
  assert.equal((await client.save(settings,true)).state,"review-required");
  assert.deepEqual(calls.map(x=>[x.name,x.body.action,x.headers.Authorization]),[
    ["company-smart-message-settings","read","Bearer synthetic-manager-session"],
    ["company-smart-message-settings","save","Bearer synthetic-manager-session"]
  ]);
});

test("blocked context, unlisted employees and mismatched Auth never invoke Edge",async()=>{
  const h=harness();
  h.setEnabled(false);
  assert.equal((await h.client.read()).state,"unavailable");
  h.setEnabled(true);
  h.setState(snapshot(company,"member"));
  assert.equal((await h.client.read()).state,"unavailable");
  h.setState(snapshot());
  h.setSelection({employeeId:employee,eventKey:"check_in",inRoster:false});
  assert.equal((await h.client.read()).state,"unavailable");
  h.setSelection({employeeId:employee,eventKey:"check_in",inRoster:true});
  h.setSession(async()=>({data:{session:{user:{id:uid(8)},access_token:"different-session"}}}));
  assert.equal((await h.client.read()).state,"unavailable");
  assert.equal(h.calls.length,0);
});

test("late first company read cannot replace second company or reappear after switching back",async()=>{
  const h=harness(), first=deferred(), sent=deferred();
  h.setResponse(async ({body})=>{
    if(body.company_id===company){sent.resolve();return first.promise;}
    return {data:{...scope,company_id:other,id:null,updated_at:null,settings:null}};
  });
  const pending=h.client.read();
  await sent.promise;
  h.setState(snapshot(other));h.client.invalidate();
  assert.equal((await h.client.read()).settings,null);
  h.setState(snapshot());h.client.invalidate();
  first.resolve({data:read});
  assert.equal((await pending).state,"stale");
  assert.equal(h.client.canSave(),false);
});

test("selection or session replacement before sending and while saving fences replies",async()=>{
  const h=harness(), pendingSession=deferred(), pendingSave=deferred(), saveSent=deferred();
  h.setSession(()=>pendingSession.promise);
  const old=h.client.read();
  h.client.invalidate();
  pendingSession.resolve({data:{session:{user:{id:manager},access_token:"session"}}});
  assert.equal((await old).state,"stale");
  assert.equal(h.calls.length,0);
  assert.equal((await h.client.read()).state,"reviewed");
  h.setResponse(()=>{saveSent.resolve();return pendingSave.promise;});
  const save=h.client.save(settings,true);
  await saveSent.promise;
  assert.equal((await h.client.save(settings,true)).state,"busy");
  assert.equal((await h.client.read()).state,"busy");
  h.setSelection({employeeId:employee,eventKey:"check_out",inRoster:true});
  pendingSave.resolve({data:{...scope,id:row,updated_at:stamp,changed:false}});
  assert.equal((await save).state,"stale");
  assert.equal(h.client.canSave(),false);
});

test("revision conflicts, wrong-scope receipts and unconfirmed writes require a fresh read",async()=>{
  const h=harness();
  assert.equal((await h.client.read()).state,"reviewed");
  h.setResponse(async()=>({error:{context:{status:409}}}));
  assert.equal((await h.client.save(settings,true)).state,"review-required");
  assert.equal(h.client.canSave(),false);
  h.setResponse(async()=>({data:{...read,company_id:other}}));
  assert.equal((await h.client.read()).state,"unconfirmed");
  h.setResponse(async()=>({data:read}));
  assert.equal((await h.client.read()).state,"reviewed");
  h.setResponse(async()=>({data:{...scope,id:uid(7),updated_at:stamp,changed:false}}));
  assert.equal((await h.client.save(settings,true)).state,"unconfirmed");
  assert.equal(h.client.canSave(),false);
  h.setResponse(async()=>({data:read}));
  assert.equal((await h.client.read()).state,"reviewed");
  h.setResponse(async()=>{throw new Error("response lost");});
  assert.equal((await h.client.save(settings,true)).state,"unconfirmed");
  assert.equal((await h.client.save(settings,true)).state,"review-required");
});

test("authorized absence permits a first save; unchanged receipt needs the same instant",async()=>{
  const h=harness();
  h.setResponse(async()=>({data:{...scope,id:null,updated_at:null,settings:null}}));
  assert.equal((await h.client.read()).state,"reviewed");
  h.setResponse(async({body})=>{
    assert.equal(body.expected_updated_at,null);
    return {data:{...scope,id:row,updated_at:stamp,changed:true}};
  });
  assert.equal((await h.client.save(settings,true)).state,"saved");
  h.setResponse(async()=>({data:read}));
  assert.equal((await h.client.read()).state,"reviewed");
  h.setResponse(async()=>({data:{...scope,id:row,updated_at:stamp.replace("+00:00","Z"),changed:false}}));
  assert.equal((await h.client.save(settings,true)).state,"saved");
});
