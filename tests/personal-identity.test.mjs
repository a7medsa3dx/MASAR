import test from "node:test";
import assert from "node:assert/strict";
import {buildPersonalIdentityHandler} from "../supabase/functions/personal-identity/handler.mjs";
import {loadVerifiedPersonalIdentity} from "../platform/personal-identity-client.mjs";
import {resolvePersonalAreaRoute} from "../platform/personal-area-route.mjs";

const id="00000000-0000-4000-8000-000000000001";
const other="00000000-0000-4000-8000-000000000002";
const origin="https://teamhub-preview.example";
const authUser={id,email:"fixture@example.invalid",email_confirmed_at:"2026-12-12T00:00:00Z",is_anonymous:false};
const identity={userId:id,accountStatus:"active",emailVerified:true,anonymous:false};
const safeReply={success:true,identity};
function server({enabled=true,user=authUser,profile={id,active:true,account_status:"active"},claims,
  authError,profileError}={}){
  const reads=[],authCalls=[];
  const handler=buildPersonalIdentityHandler({enabled:()=>enabled,allowedOrigins:[origin],
    getAuthClient:()=>({auth:{
      async getUser(token){authCalls.push(token);return {data:{user},error:authError};},
      async getClaims(token){authCalls.push(token);return {data:{claims}};},
    }}),
    getAccountClient:()=>({from(table){reads.push(table);return {
      select(fields){reads.push(fields);return this;},
      eq(key,value){reads.push([key,value]);return this;},
      async maybeSingle(){return {data:profile,error:profileError};},
    };}}),
  });
  const call=(body="{}",options={})=>{
    const {site=origin,method="POST",bearer="Bearer fixture",omitBody=false}=options;
    return handler(new Request("http://127.0.0.1/personal-identity",{method,
      headers:{Origin:site,Authorization:bearer},body:omitBody?undefined:body}));
  };
  return {call,reads,authCalls};
}

test("valid personal identity does not read memberships, company data, or return a person's email",async()=>{
  // Even with no company membership provider or membership fixtures present,
  // the same Auth identity remains the sole subject of the personal route.
  const s=server({user:{...authUser,user_metadata:{id:other,role:"owner",company_id:"tenant"}}});
  const response=await s.call();
  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  assert.equal(response.headers.get("access-control-allow-origin"),origin);
  assert.deepEqual(await response.json(),safeReply);
  assert.deepEqual(s.authCalls,["fixture"]);
  assert.deepEqual(s.reads,["profiles","id, active, account_status",["id",id]]);
});

test("feature gate, origin, method and empty bounded request are enforced before any backend calls",async()=>{
  const off=server({enabled:false});assert.equal((await off.call()).status,403);assert.deepEqual(off.authCalls,[]);
  const s=server();
  assert.equal((await s.call("{}",{site:"https://other.example"})).status,403);
  assert.equal((await s.call("",{method:"GET",omitBody:true})).status,405);
  assert.equal((await s.call("",{method:"OPTIONS",omitBody:true})).status,204);
  assert.equal((await s.call("{}",{bearer:""})).status,401);
  assert.equal((await s.call("x".repeat(513))).status,413);
  for(const input of ["{", "null","[]",JSON.stringify({user_id:other}),JSON.stringify({company_id:other})])
    assert.equal((await s.call(input)).status,400);
  assert.deepEqual(s.authCalls,[]);
  assert.deepEqual(s.reads,[]);
});

test("invalid, anonymous, unverified and insufficient-MFA sessions do not reach the profile read",async()=>{
  for(const [settings,code] of [
    [{authError:new Error("fixture expired")},401],
    [{user:{...authUser,is_anonymous:true}},401],
    [{user:{...authUser,is_anonymous:undefined}},401],
    [{user:{...authUser,email_confirmed_at:null}},403],
    [{user:{...authUser,factors:[{status:"verified"}]},claims:{aal:"aal1",sub:id}},403],
    [{user:{...authUser,factors:[{status:"verified"}]},claims:{aal:"aal2",sub:other}},403],
  ]){
    const s=server(settings);
    assert.equal((await s.call()).status,code);
    assert.deepEqual(s.reads,[]);
  }
  const verified=server({user:{...authUser,factors:[{status:"verified"}]},claims:{aal:"aal2",sub:id}});
  assert.equal((await verified.call()).status,200);
});

test("global suspension, missing and mismatched profiles, and lookup errors never grant personal access",async()=>{
  for(const profile of [null,{id:other,active:true,account_status:"active"},
    {id,active:true,account_status:"suspended"},{id,active:false,account_status:"active"}]){
    assert.equal((await server({profile}).call()).status,403);
  }
  const response=await server({profileError:new Error("private error details")}).call();
  assert.equal(response.status,503);
  assert.deepEqual(await response.json(),{code:"PERSONAL_IDENTITY_UNCONFIRMED"});
});

function client({reply=safeReply,defer}={}){
  let session={user:{id},access_token:"fixture"},current=true;
  const calls=[];
  const options={enabled:true,userId:id,isCurrent:()=>current,supabase:{
    auth:{async getSession(){return {data:{session}};}},
    functions:{async invoke(name,body){calls.push([name,body]);if(defer)await defer;return {data:reply};}},
  }};
  return {options,calls,swap(value){session=value;},end(){current=false;}};
}

test("client uses its current session only and result fits the isolated personal navigation contract",async()=>{
  const c=client();
  assert.equal(await loadVerifiedPersonalIdentity({...c.options,enabled:false}),null);
  assert.deepEqual(c.calls,[]);
  const verified=await loadVerifiedPersonalIdentity(c.options);
  assert.deepEqual(verified,identity);
  assert.deepEqual(c.calls,[["personal-identity",{body:{},headers:{Authorization:"Bearer fixture"}}]]);
  const auth={authStatus:"authenticated",userId:id};
  assert.deepEqual(resolvePersonalAreaRoute({auth,verifiedIdentity:verified,enabled:true}),{decision:"personal_profile",userId:id});
  assert.deepEqual(resolvePersonalAreaRoute({auth,verifiedIdentity:verified}),{decision:"disabled"});
});

test("client ignores stale sessions and does not accept additional or mismatched identity fields",async()=>{
  const gate=Promise.withResolvers(),c=client({defer:gate.promise});
  const pending=loadVerifiedPersonalIdentity(c.options);
  await new Promise(resolve=>setImmediate(resolve));
  c.swap({user:{id},access_token:"new-fixture"});
  gate.resolve();
  assert.equal(await pending,null);
  c.end();
  assert.equal(await loadVerifiedPersonalIdentity(c.options),null);
  for (const row of [{...identity,userId:other},{...identity,companyId:other},{...identity,anonymous:true}]){
    assert.equal(await loadVerifiedPersonalIdentity(client({reply:{success:true,identity:row}}).options),null);
  }
});

test("verified signup provisions only the matching marked Auth identity",async()=>{
  let profile=null,calls=[],allow=false;
  const user={...authUser,user_metadata:{teamhub_personal_signup:true,username:"Original_Name",company_id:other,role:"owner"}};
  const handler=buildPersonalIdentityHandler({enabled:()=>true,provisionEnabled:()=>allow,
    getAuthClient:()=>({auth:{getUser:async()=>({data:{user}})}}),
    getAccountClient:()=>({
      from(table){assert.equal(table,"profiles");return {
        select(){return this;},eq(key,value){assert.deepEqual([key,value],["id",id]);return this;},
        async maybeSingle(){return {data:profile};},
      };},
      async rpc(name,args){
        calls.push({name,args});
        if(args.p_username==="original_name")return {error:{code:"23505"}};
        profile={id,active:true,account_status:"active"};
        return {};
      },
    }),
  });
  const invoke=(body)=>handler(new Request("http://127.0.0.1/personal-identity",{
    method:"POST",headers:{Authorization:"Bearer fixture"},body:JSON.stringify(body),
  }));
  assert.equal((await invoke({action:"provision"})).status,403);
  assert.deepEqual(calls,[]);
  allow=true;
  const conflict=await invoke({action:"provision"});
  assert.equal(conflict.status,409);
  assert.deepEqual(await conflict.json(),{code:"PERSONAL_USERNAME_UNAVAILABLE"});
  assert.equal((await invoke({action:"provision",userId:other})).status,400);
  const recovered=await invoke({action:"provision",username:"Personal_CV"});
  assert.equal(recovered.status,200);
  assert.deepEqual(await recovered.json(),safeReply);
  assert.deepEqual(calls.at(-1),{name:"provision_verified_personal_identity",
    args:{p_user_id:id,p_username:"personal_cv"}});
  assert.equal((await invoke({action:"provision",username:"ignore_this"})).status,200);
  assert.equal(calls.length,2);
});
