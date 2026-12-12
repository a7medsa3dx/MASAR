import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {randomBytes} from "node:crypto";
import {once} from "node:events";
import {dirname,join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";

export async function withDisposableGoTrue({binary,connected,loopbackPort,dbPort,dbPassword,secret,scratchDir,mail},use){
  const database=mail?"teamhub_auth_confirmation":"teamhub_auth_http";
  const version=spawnSync(binary,["version"],{encoding:"utf8",timeout:5000,env:{}});
  if(version.status!==0||version.stdout.trim()!=="v2.185.0")throw Error("Use the verified Supabase Auth v2.185.0 fixture binary.");
  await connected("postgres",async db=>{
    await db.query("create database "+database);
    await db.query("do $$ begin if not exists(select 1 from pg_roles where rolname='postgres') then create role postgres nologin; end if; end $$");
    await db.query("alter database "+database+" set search_path to auth, public");
  });
  await connected(database,db=>db.query("create schema auth"));
  const port=await loopbackPort();
  const origin="http://127.0.0.1:"+port;
  const env={
    GOTRUE_API_HOST:"127.0.0.1",GOTRUE_API_PORT:String(port),API_EXTERNAL_URL:origin,
    GOTRUE_SITE_URL:mail?.appOrigin??origin,GOTRUE_DB_DRIVER:"postgres",
    GOTRUE_DB_DATABASE_URL:"postgresql://fixture_operator:"+dbPassword+"@127.0.0.1:"+dbPort+"/"+database+"?sslmode=disable",
    GOTRUE_DB_MIGRATIONS_PATH:join(dirname(binary),"migrations"),
    GOTRUE_JWT_SECRET:secret,GOTRUE_JWT_EXP:"120",GOTRUE_JWT_DEFAULT_GROUP_NAME:"authenticated",
    GOTRUE_EXTERNAL_EMAIL_ENABLED:"true",GOTRUE_MAILER_AUTOCONFIRM:mail?"false":"true",
    ...(mail?{GOTRUE_SMTP_HOST:"127.0.0.1",GOTRUE_SMTP_PORT:String(mail.port),
      GOTRUE_SMTP_ADMIN_EMAIL:"confirmation@fixture.example.com",GOTRUE_SMTP_SENDER_NAME:"Local fixture",
      GOTRUE_URI_ALLOW_LIST:mail.appOrigin+"/personal/confirm",
      GOTRUE_PASSWORD_MIN_LENGTH:"8",GOTRUE_PASSWORD_REQUIRED_CHARACTERS:"ABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789"}:{}),
  };
  const migration=spawnSync(binary,["migrate"],{cwd:scratchDir,env,encoding:"utf8",timeout:20000});
  if(migration.status!==0)throw Error("Disposable Auth migration failed: "+migration.stderr.slice(-1600));
  const auth=spawn(binary,["serve"],{cwd:scratchDir,env,stdio:["ignore","pipe","pipe"]});
  let failure=null,output="";
  auth.on("error",error=>{failure=error;});
  for(const stream of [auth.stdout,auth.stderr])stream.setEncoding("utf8").on("data",line=>{output=(output+line).slice(-1500);});
  const request=(path,{body,bearer}={})=>fetch(origin+path,{
    method:body?"POST":"GET",redirect:"error",signal:AbortSignal.timeout(2500),
    headers:{"Content-Type":"application/json",...(bearer?{Authorization:"Bearer "+bearer}:{})},
    body:body?JSON.stringify(body):undefined,
  });
  try{
    let ready=false;
    for(let i=0;i<40;i++){
      if(failure||auth.exitCode!==null)break;
      try{if((await request("/health")).ok){ready=true;break;}}catch{ /* still starting */ }
      await delay(200);
    }
    if(!ready)throw Error("Supabase Auth fixture did not start: "+(failure?.code??auth.exitCode??"timeout")+" "+output);
    return await use({authOrigin:origin,request,database});
  }finally{
    if(auth.exitCode===null&&auth.signalCode===null&&!failure){
      const done=once(auth,"exit");auth.kill();await done;
    }
  }
}

export function withFixtureEmployeeSessions(options,use){
  return withDisposableGoTrue(options,async({authOrigin,request})=>{
    const sessions=[];
    for(const area of ["north","south","north-owner","south-owner"]){
      const email=area+"@fixture.example.com",password="Aa0!"+randomBytes(16).toString("hex");
      const signup=await request("/signup",{body:{email,password}});
      assert.ok(signup.ok,"Synthetic signup status "+signup.status);
      const rejected=await request("/token?grant_type=password",{body:{email,password:password+"wrong"}});
      assert.ok([400,401].includes(rejected.status));
      const login=await request("/token?grant_type=password",{body:{email,password}});
      assert.equal(login.status,200);
      const {access_token,user}=await login.json();
      assert.match(user.id,/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
      assert.equal(user.email,email);
      assert.equal(typeof access_token,"string");
      const identity=await request("/user",{bearer:access_token});
      assert.equal(identity.status,200);
      assert.equal((await identity.json()).id,user.id);
      sessions.push({userId:user.id,token:access_token});
    }
    assert.equal(new Set(sessions.map(session=>session.userId)).size,sessions.length);
    return await use({sessions,authOrigin});
  });
}
