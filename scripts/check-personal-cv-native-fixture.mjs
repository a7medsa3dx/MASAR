import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createHmac,randomBytes} from "node:crypto";
import {once} from "node:events";
import {readFile} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";
import {buildPersonalIdentityHandler} from "../supabase/functions/personal-identity/handler.mjs";
import {buildPersonalCvHandler} from "../supabase/functions/personal-cv/handler.mjs";

import {preparePersonalInvitation,checkPersonalInvitation} from "./check-personal-invitation-native-fixture.mjs";

import {prepareCompanyInterest,checkCompanyInterest} from "./check-company-interest-native-fixture.mjs";

import {prepareCompanyCommissionHttp,checkCompanyCommissionHttp} from "./check-company-commission-http-fixture.mjs";

import {prepareSalePreflightHttp,checkSalePreflightHttp} from "./check-company-sale-preflight-http-fixture.mjs";

import {prepareCompanyTargetReviewHttp,checkCompanyTargetReviewHttp} from "./check-company-target-review-http-fixture.mjs";

const draft=name=>readFile(new URL("../supabase/drafts/20261212_"+name+".sql.draft",import.meta.url),"utf8");
const json64=value=>Buffer.from(JSON.stringify(value)).toString("base64url");

export async function checkPersonalCvNative({db,dbPort,database,authOrigin,appOrigin,postgrestBinary,loopbackPort,createClient,session,sdkModule,fixtureOwner,authJwtSecret}){
  assert.equal(database,"teamhub_auth_confirmation");
  const password=randomBytes(24).toString("hex"),secret=authJwtSecret;
  await db.query(`create schema private;
    create table public.profiles(id uuid primary key references auth.users(id),username text unique not null,
      full_name text,auth_email text unique,role text not null,employee_code text not null,
      active boolean,account_status text,discoverable boolean,profile_visibility text,connection_policy text);
    create table public.company_memberships(company_id uuid not null,user_id uuid not null references public.profiles(id),
       role text,status text,joined_at timestamptz,primary key(company_id,user_id));
    create table public.user_blocks(blocker_id uuid,blocked_id uuid);
    alter table public.profiles enable row level security;
    create policy fixture_service_identity_read on public.profiles for select to service_role using(true);
    grant select(id,active,account_status) on public.profiles to service_role;
    create role fixture_cv_gateway noinherit login password '${password}';
    grant anon,authenticated,service_role to fixture_cv_gateway;`);
  await db.query(await draft("personal_signup_provision"));
  await db.query(await draft("personal_cv"));
  await preparePersonalInvitation(db);
  await prepareCompanyInterest(db);
  await prepareCompanyCommissionHttp(db);
  await prepareCompanyTargetReviewHttp(db);
  await prepareSalePreflightHttp(db);
  const port=await loopbackPort(),origin="http://127.0.0.1:"+port;
  const server=spawn(postgrestBinary,[],{env:{
    PGRST_DB_URI:"postgresql://fixture_cv_gateway:"+password+"@127.0.0.1:"+dbPort+"/"+database,
    PGRST_DB_SCHEMAS:"public",PGRST_DB_ANON_ROLE:"anon",PGRST_DB_CONFIG:"false",PGRST_JWT_SECRET:secret,
    PGRST_SERVER_HOST:"127.0.0.1",PGRST_SERVER_PORT:String(port),PGRST_OPENAPI_MODE:"disabled",
  },stdio:["ignore","ignore","pipe"]});
  let failure=null;server.on("error",error=>{failure=error;});server.stderr.resume();
  const encoded=json64({alg:"HS256",typ:"JWT"})+"."+json64({role:"service_role",exp:Math.floor(Date.now()/1000)+120});
  const serviceToken=encoded+"."+createHmac("sha256",secret).update(encoded).digest("base64url");
  const routedFetch=(input,init)=>{
    const u=new URL(input);
    if(u.origin!==origin||!u.pathname.startsWith("/rest/v1/"))throw Error("Non-fixture account service");
    return fetch(origin+u.pathname.slice(8)+u.search,{...init,redirect:"error",signal:AbortSignal.timeout(2500)});
  };
  const client=createClient(origin,serviceToken,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:routedFetch},
  });
  const createUserClient=actor=>createClient(origin,"fixture-anon-not-a-real-key",{
    accessToken:async()=>actor.access_token,global:{fetch:routedFetch},
  });
  const options={allowedOrigins:[appOrigin],enabled:()=>true,
    getAuthClient:()=>({auth:{getUser:async token=>{
      const r=await fetch(authOrigin+"/user",{headers:{Authorization:"Bearer "+token},
        redirect:"error",signal:AbortSignal.timeout(2500)});
      const data=await r.json();return r.ok?{data:{user:data}}:{error:data};
    }}}),getAccountClient:()=>client};
  const identity=buildPersonalIdentityHandler({...options,provisionEnabled:()=>true});
  const cv=buildPersonalCvHandler(options);
  const call=async(handler,body)=>{
    const r=await handler(new Request(appOrigin+"/fixture/profile",{method:"POST",
      headers:{Origin:appOrigin,Authorization:"Bearer "+session.access_token},
      body:JSON.stringify(body)}));
    return [r.status,await r.json()];
  };
  try{
    let ready=false;
    for(let i=0;i<40;i++){
      if(failure||server.exitCode!==null)break;
      try{
        const {error}=await client.from("profiles").select("id,active,account_status").eq("id",session.user.id).maybeSingle();
        if(!error){ready=true;break;}
      }catch{ /* still starting */ }
      await delay(150);
    }
    assert.equal(ready,true,"Isolated profile REST service did not start");
    assert.equal((await call(identity,{}))[0],403);
    const verify=await call(identity,{action:"provision"});
    assert.deepEqual(verify,[200,{success:true,identity:{userId:session.user.id,accountStatus:"active",emailVerified:true,anonymous:false}}]);
    assert.deepEqual(await call(identity,{action:"provision"}),verify);
    assert.deepEqual(await call(cv,{action:"get"}),[200,{success:true,profile:{fields:{},public_fields:[],has_image:false,image_public:false}}]);
    const fields={title:"Fixture coordinator",bio:"Private test bio",skills:"Operations"};
    const save={action:"save",fields,public_fields:[],image_public:false};
    const expected=[200,{success:true,profile:{fields,public_fields:[],has_image:false,image_public:false}}];
    assert.deepEqual(await call(cv,save),expected);
    assert.deepEqual(await call(cv,{action:"get"}),expected);
    assert.deepEqual(await call(cv,{action:"public",profile_id:session.user.id}),[200,{success:true,profile:null}]);
    assert.deepEqual((await db.query("select username,role,employee_code,discoverable from public.profiles")).rows,
      [{username:"fixture-personal",role:null,employee_code:null,discoverable:false}]);
    assert.deepEqual((await db.query("select fields,image_jpeg is null as no_photo from private.personal_cvs")).rows,[{fields,no_photo:true}]);
    assert.equal((await db.query("select count(*)::int n from public.company_memberships")).rows[0].n,0);
    const companies=await checkCompanyInterest({db,session,fixtureOwner,appOrigin,options,client,cv,call,fields});
    await checkCompanyCommissionHttp({db,session,createUserClient,...companies});
    await checkCompanyTargetReviewHttp({db,session,appOrigin,options,createUserClient,...companies});
    const membership=await checkPersonalInvitation({db,session,sdkModule,authOrigin,origin,serviceToken});
    await checkSalePreflightHttp({db,session,appOrigin,options,client,createUserClient,...membership});
    assert.deepEqual(await call(cv,{action:"get"}),expected);
    assert.deepEqual(await call(cv,{action:"public",profile_id:session.user.id}),[200,{success:true,profile:null}]);
    assert.deepEqual(await call(identity,{}),verify);
    assert.deepEqual((await db.query("select username,role,employee_code,discoverable from public.profiles where id=$1",
      [session.user.id])).rows,[{username:"fixture-personal",role:null,employee_code:null,discoverable:false}]);
    if(process.env.TEAMHUB_TEST_JPEG_JS_MODULE){
      const {checkPersonalCvPhoto}=await import("./check-personal-cv-photo-native-fixture.mjs");
      await checkPersonalCvPhoto({db,session,options,call,fields,jpegPath:process.env.TEAMHUB_TEST_JPEG_JS_MODULE});
    }
    console.log("First company membership keeps the original personal identity and private text CV; the second company remains invisible.");
    console.log("Real verified signup provisions one independent identity and saves a private text CV through PostgREST before joining a company.");
  }finally{
    if(server.exitCode===null&&server.signalCode===null&&!failure){const done=once(server,"exit");server.kill();await done;}
  }
}
