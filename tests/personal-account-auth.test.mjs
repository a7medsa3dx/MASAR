import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptPersonalCompanyInvite, confirmPersonalAccount, consumePersonalAccountLink,
  createPersonalAccountClient, parsePersonalCompanyInvite, registerPersonalAccount,
} from "../platform/personal-account-auth.mjs";
import {provisionVerifiedPersonalIdentity} from "../platform/personal-identity-client.mjs";

const origin="http://127.0.0.1:45123";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const userId=id(1),companyId=id(2),otherUser=id(3), token="a".repeat(64);
const signed=(user=userId)=>({user:{id:user},access_token:"fixture-"+user});
const authSession=session=>({data:{session}});

test("personal SDK uses the isolated PKCE namespace without consuming URL credentials",()=>{
  const calls=[];
  createPersonalAccountClient((...args)=>calls.push(args),origin,"synthetic-key");
  assert.deepEqual(calls,[[origin,"synthetic-key",{auth:{
    flowType:"pkce",storageKey:"teamhub-personal-auth-127.0.0.1:45123",persistSession:true,
    autoRefreshToken:true,detectSessionInUrl:false,
  }}]]);
});

test("registration uses the confirmed-email callback and does not retain automatic signup sessions",async()=>{
  const calls=[];
  let active=null,auto=false;
  const supabase={auth:{
    getSession:async()=>authSession(active),
    signUp:async request=>{calls.push(request);active=auto?signed():null;return authSession(active);},
    signOut:async options=>{calls.push(options);active=null;return {};},
  }};
  const payload={supabase,email:" Fixture@EXAMPLE.INVALID ",username:"Fixture.CV",password:"Fixture-secret1",
    emailRedirectTo:origin+"/personal/confirm"};
  assert.equal(await registerPersonalAccount(payload),"check_email");
  assert.deepEqual(calls[0],{email:"fixture@example.invalid",password:"Fixture-secret1",options:{
    data:{teamhub_personal_signup:true,username:"fixture.cv"},
    emailRedirectTo:origin+"/personal/confirm",
  }});
  assert.equal(await registerPersonalAccount({...payload,username:"!"}),"invalid");
  for (const password of ["Ab1short".slice(0,7),"lowercase1","UppercaseOnly","12345678"]) {
    assert.equal(await registerPersonalAccount({...payload,password}),"invalid");
  }
  assert.equal(calls.length,1);
  auto=true;
  assert.equal(await registerPersonalAccount(payload),"failed");
  assert.deepEqual(calls[2],{scope:"local"});
  assert.equal(active,null);
});

test("callback accepts one PKCE code, scrubs it, and never overwrites an existing session",async()=>{
  const calls=[];
  function read(path){
    return consumePersonalAccountLink({location:{href:origin+path},history:{replaceState(_state,_title,url){calls.push(url);}}});
  }
  assert.deepEqual(read("/personal/confirm?code=fixture-code"),{code:"fixture-code",invalidConfirmation:false});
  for(const path of ["/personal/confirm?code=one&code=two","/personal/confirm?code=one#access_token=raw",
    "/personal/confirm?code=one&error=access_denied"]){
    assert.deepEqual(read(path),{code:null,invalidConfirmation:true});
  }
  assert.deepEqual(read("/personal?code=fixture-code"),{code:null,invalidConfirmation:false});
  assert.deepEqual(calls,Array(5).fill("/personal"));
  let active=signed(otherUser),exchanged=0;
  const supabase={auth:{
    getSession:async()=>authSession(active),
    exchangeCodeForSession:async()=>{exchanged++;return authSession(signed());},
  }};
  assert.equal(await confirmPersonalAccount({supabase,code:"fixture-code"}),null);
  assert.equal(exchanged,0);
  active=null;
  assert.equal(await confirmPersonalAccount({supabase,code:"fixture-code"}),userId);
  assert.equal(exchanged,1);
});

test("recovering a username remains bound to the active verified session",async()=>{
  const calls=[];
  let collision=true;
  const supabase={auth:{getSession:async()=>authSession(signed())},functions:{
    invoke:async(name,options)=>{
      calls.push([name,options]);
      if(collision)return {error:{context:Response.json({code:"PERSONAL_USERNAME_UNAVAILABLE"},{status:409})}};
      return {data:{success:true,identity:{userId,accountStatus:"active",emailVerified:true,anonymous:false}}};
    },
  }};
  const options={supabase,userId,isCurrent:()=>true,enabled:true};
  assert.deepEqual(await provisionVerifiedPersonalIdentity(options),{usernameUnavailable:true});
  collision=false;
  assert.equal((await provisionVerifiedPersonalIdentity({...options,username:"  Other_Name "})).identity.userId,userId);
  assert.deepEqual(calls,[["personal-identity",{body:{action:"provision"},headers:{Authorization:"Bearer "+signed().access_token}}],
    ["personal-identity",{body:{action:"provision",username:"other_name"},headers:{Authorization:"Bearer "+signed().access_token}}]]);
});

test("company invitation accepts only same-origin URLs and the current personal account",async()=>{
  const url=origin+"/invite?token="+token;
  assert.equal(parsePersonalCompanyInvite(url,origin),token);
  for(const link of [url+"&token="+token,url+"#token=extra",url.replace(origin,"https://other.invalid"),url.replace("/invite","/personal")]){
    assert.equal(parsePersonalCompanyInvite(link,origin),null);
  }
  const calls=[];
  let account=userId,switchAfter=false;
  const supabase={auth:{getSession:async()=>authSession(signed(account))},functions:{
    invoke:async(name,options)=>{
      calls.push([name,options]);
      if(switchAfter)account=otherUser;
      return {data:{success:true,membership:{company_id:companyId,role:"member",status:"accepted",team_id:null}}};
    },
  }};
  const options={supabase,userId,token,isCurrent:()=>true};
  assert.deepEqual(await acceptPersonalCompanyInvite(options),{companyId,role:"member"});
  assert.deepEqual(calls,[["company-invitations",{
    headers:{Authorization:"Bearer "+signed().access_token},body:{action:"accept",token},
  }]]);
  switchAfter=true;
  assert.equal(await acceptPersonalCompanyInvite(options),null);
  assert.equal(await acceptPersonalCompanyInvite(options),null);
  assert.equal(calls.length,2);
});
