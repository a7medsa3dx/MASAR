import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyInterestSubmit} from "../supabase/functions/company-interest-submit/handler.mjs";
import {buildCompanyInterestInbox} from "../supabase/functions/company-interest-inbox/handler.mjs";
import {buildCompanyPublicPageEditor} from "../supabase/functions/company-public-page-editor/handler.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,person,other,receipt]=[1,2,3,4,5].map(id);
const origin="https://staging-fixture.pages.dev";
const body={slug:"north",message:"Fixture",reviewed_cv:{skills:"Reviewed exact skills"}};
const invoke=(handler,value)=>handler(new Request("https://fixture.invalid",{
  method:"POST",headers:{origin,authorization:"Bearer synthetic-fixture"},body:JSON.stringify(value),
}));

test("CV consent is opt-in, allowlisted and only routed when nonempty",async()=>{
  let calls=[];
  const deps={origin,enabled:()=>true,getAuth:()=>({async getUser(){return {data:{user:{
    id:person,is_anonymous:false,email_confirmed_at:"2026-01-01T00:00:00Z",
  }}};}}),getService:()=>({async rpc(name,args){
    calls.push([name,args]);return {data:{request_id:receipt,slug:args.p_slug,shared_cv:{bio:"never echo"}}};
  }})};
  assert.equal((await invoke(buildCompanyInterestSubmit(deps),body)).status,403);
  const enabled=buildCompanyInterestSubmit({...deps,cvEnabled:()=>true});
  for(const reviewed_cv of [null,[],{photo:"image"},{skills:" "},{skills:[1]},{education:"A".repeat(2401)}]){
    assert.equal((await invoke(enabled,{...body,reviewed_cv})).status,400);
  }
  assert.equal(calls.length,0);
  const result=await invoke(enabled,body);
  assert.deepEqual(await result.json(),{request_id:receipt,slug:"north"});
  assert.deepEqual(calls[0],["submit_company_interest_with_cv",{p_actor:person,p_slug:"north",p_message:"Fixture",p_reviewed_cv:body.reviewed_cv}]);
  await invoke(enabled,{...body,reviewed_cv:{}});
  assert.deepEqual(calls[1],["submit_company_interest_message",{p_actor:person,p_slug:"north",p_message:"Fixture"}]);
});

test("editor, sender and inbox preview preflights allow the existing Supabase SDK headers",async()=>{
  for(const factory of [buildCompanyInterestSubmit,buildCompanyInterestInbox,buildCompanyPublicPageEditor]){
    const handler=factory({origin,enabled:()=>true});
    const result=await handler(new Request("https://fixture.invalid",{method:"OPTIONS",headers:{origin,
      "Access-Control-Request-Headers":"authorization,apikey,content-type,x-client-info,x-supabase-api-version"}}));
    assert.equal(result.status,204);
    assert.equal(result.headers.get("Access-Control-Allow-Origin"),origin);
    assert.match(result.headers.get("Access-Control-Allow-Headers"),/x-client-info,x-supabase-api-version/);
  }
});

test("actual consent SQL stores only exact own reviewed text, never changes the first snapshot",{
  skip:!process.env.TEAMHUB_PGLITE_MODULE,
},async()=>{
  const {PGlite}=await import(pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href);
  const db=new PGlite();
  try{
    await db.exec(`create schema private;create schema auth;create role anon;create role authenticated;create role service_role;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean);
      create table companies(id uuid primary key,slug text not null,status text);
      create table profiles(id uuid primary key,active boolean,account_status text);
      insert into profiles values ('${person}',true,'active'),('${other}',true,'active');
      insert into auth.users values ('${person}','a@example.invalid',now(),false),('${other}','b@example.invalid',now(),false);
      insert into companies values ('${north}','north','active'),('${south}','south','active');`);
    const draft=name=>readFile(new URL("../supabase/drafts/20261212_"+name+".sql.draft",import.meta.url),"utf8");
    for(const name of ["public_company_directory","personal_cv","company_interest_submit"])await db.exec(await draft(name));
    await db.query("insert into private.company_public_pages values ($1,'North','',null,true),($2,'South','',null,true)",[north,south]);
    await db.query("insert into private.personal_cvs(user_id,fields) values ($1,$2),($3,$4)",[
      person,JSON.stringify({skills:"Reviewed exact skills",bio:"Private bio",title:"Private title"}),
      other,JSON.stringify({skills:"Another account only"}),
    ]);
    const plain="select public.submit_company_interest_message($1,$2,$3) r";
    const share="select public.submit_company_interest_with_cv($1,$2,$3,$4::jsonb) r";
    const legacy=(await db.query(plain,[person,"south","Original"])).rows[0].r;
    await db.exec(await draft("company_interest_cv_consent"));
    const send=async (actor,slug,fields)=>(await db.query(share,[actor,slug,"Fixture",JSON.stringify(fields)])).rows[0].r;
    await db.exec("set role authenticated");
    await assert.rejects(send(person,"north",body.reviewed_cv),{code:"42501"});
    await db.exec("reset role;set role service_role");
    assert.deepEqual((await db.query(plain,[person,"south","Original"])).rows[0].r,legacy);
    await assert.rejects(send(person,"north",{skills:"Another account only"}),{code:"PT412"});
    await assert.rejects(send(person,"north",{photo:"secret"}),{code:"22023"});
    await assert.rejects(send(person,"north",{skills:123}),{code:"22023"});
    await db.exec("reset role");
    await db.query("update auth.users set email_confirmed_at=null where id=$1",[person]);
    await db.exec("set role service_role");
    await assert.rejects(send(person,"north",body.reviewed_cv),{code:"42501"});
    await db.exec("reset role");
    await db.query("update auth.users set email_confirmed_at=now() where id=$1",[person]);
    await db.exec("set role service_role");
    const sent=await send(person,"north",body.reviewed_cv);
    assert.deepEqual(Object.keys(sent).sort(),["request_id","slug"]);
    await db.exec("reset role");
    await db.query("update private.personal_cvs set fields=$1 where user_id=$2",
      [JSON.stringify({skills:"Updated after sending",bio:"Do not expose"}),person]);
    await db.exec("set role service_role");
    assert.deepEqual(await send(person,"north",body.reviewed_cv),sent);
    await assert.rejects(send(person,"north",{skills:"Updated after sending"}),{code:"PT409"});
    await assert.rejects(db.query(plain,[person,"north","Fixture"]),{code:"PT409"});
    await db.exec("reset role");
    assert.deepEqual((await db.query("select shared_cv from private.company_interest_requests where id=$1",[sent.request_id])).rows[0].shared_cv,
       {skills:"Reviewed exact skills"});
    assert.deepEqual((await db.query("select shared_cv from private.company_interest_requests where id=$1",[legacy.request_id])).rows[0].shared_cv,{});
  }finally{await db.close();}
});
