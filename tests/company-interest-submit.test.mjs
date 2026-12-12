import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyInterestSubmit} from "../supabase/functions/company-interest-submit/handler.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,person,other,receipt]=[1,2,3,4,5].map(id);
const origin="https://staging-fixture.pages.dev";
const invoke=(handler,body,opts={})=>handler(new Request("https://fixture.invalid",{
  method:"POST",headers:{origin:opts.origin??origin,authorization:opts.token??"Bearer isolated-fixture"},
  body:JSON.stringify(body),
}));
test("interest Edge accepts only explicit message and verified bearer with MFA where enrolled",async()=>{
  const body={slug:"north",message:"  Synthetic interest  "};
  let user={id:person,is_anonymous:false,email_confirmed_at:"2026-01-01T00:00:00Z",factors:[{status:"verified"}]};
  let claims={sub:person,aal:"aal1"},calls=0;
  const config={origin,getAuth:()=>({async getUser(){return {data:{user}};},async getClaims(){return {data:{claims}};}}),
    getService:()=>({async rpc(name,args){calls++;
      assert.equal(name,"submit_company_interest_message");
      assert.deepEqual(args,{p_actor:person,p_slug:"north",p_message:"Synthetic interest"});
      return {data:{request_id:receipt,slug:"north",applicant_id:person,message:"do not send"}};
    }})};
  assert.equal((await invoke(buildCompanyInterestSubmit(config),body)).status,403);
  const handler=buildCompanyInterestSubmit({...config,enabled:()=>true});
  assert.equal((await invoke(handler,body,{origin:"https://other.invalid"})).status,403);
  assert.equal((await invoke(handler,body,{token:""})).status,401);
  for(const extra of [{selected_fields:["bio"]},{applicant_id:other},{company_id:south},{membership:true},{message:" "}])
    assert.equal((await invoke(handler,{...body,...extra})).status,400);
  assert.equal((await invoke(handler,body)).status,403);
  claims={sub:other,aal:"aal2"};assert.equal((await invoke(handler,body)).status,403);
  user={...user,email_confirmed_at:""};assert.equal((await invoke(handler,body)).status,401);
  assert.equal(calls,0);
  claims={sub:person,aal:"aal2"};user={...user,email_confirmed_at:"2026-01-01T00:00:00Z"};
  const result=await invoke(handler,body);
  assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{request_id:receipt,slug:"north"});
  assert.equal(calls,1);
});

test("actual message-only interest SQL scopes receipt and remains private with no membership change",{
  skip:!process.env.TEAMHUB_PGLITE_MODULE,
},async()=>{
  const {PGlite}=await import(pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href);
  const db=new PGlite();
  try{
    await db.exec(`create schema private;create role anon;create role authenticated;create role service_role;
      create table companies(id uuid primary key,slug text not null,status text);
      create table profiles(id uuid primary key,active boolean,account_status text);
      create table company_memberships(company_id uuid,user_id uuid,role text,status text);
      insert into companies values ('${north}','north','active'),('${south}','south','active');
      insert into profiles values ('${person}',true,'active'),('${other}',true,'active');`);
    const draft=name=>readFile(new URL("../supabase/drafts/20261212_"+name+".sql.draft",import.meta.url),"utf8");
    await db.exec(await draft("public_company_directory"));
    await db.exec(await draft("company_interest_submit"));
    await db.query("insert into private.company_public_pages values ($1,'North','',null,true),($2,'South','',null,false)",[north,south]);
    const query="select public.submit_company_interest_message($1,$2,$3) as receipt";
    const send=async (actor,slug,message)=>(await db.query(query,[actor,slug,message])).rows[0].receipt;
    await db.exec("set role authenticated");
    await assert.rejects(send(person,"north","Fixture"),{code:"42501"});
    await db.exec("reset role;set role service_role");
    await assert.rejects(db.query("select * from private.company_interest_requests"),{code:"42501"});
    for(const slug of ["south","missing-company"])await assert.rejects(send(person,slug,"Fixture"),{code:"42501"});
    await assert.rejects(send(person,"north","\n\t"),{code:"22023"});
    const first=await send(person,"north","  Fixture  ");
    assert.deepEqual(Object.keys(first).sort(),["request_id","slug"]);
    assert.deepEqual(await send(person,"north","Fixture"),first);
    assert.notEqual((await send(other,"north","Fixture")).request_id,first.request_id);
    await assert.rejects(send(person,"north","Changed"),{code:"PT409"});
    await db.exec("reset role");
    await db.query("update private.company_public_pages set published=true where company_id=$1",[south]);
    await db.exec("set role service_role");
    assert.notEqual((await send(person,"south","Fixture")).request_id,first.request_id);
    await db.exec("reset role");
    await db.query("update profiles set active=false where id=$1",[person]);
    await db.exec("set role service_role");
    await assert.rejects(send(person,"north","Fixture"),{code:"42501"});
    await db.exec("reset role");
    await db.query("update private.company_public_pages set published=false where company_id=$1",[north]);
    await db.exec("set role service_role");
    await assert.rejects(send(other,"north","Fixture"),{code:"42501"});
    await db.exec("reset role");
    assert.equal((await db.query("select count(*)::int n from company_memberships")).rows[0].n,0);
    assert.equal((await db.query("select count(*)::int n from private.company_interest_requests")).rows[0].n,3);
  }finally{await db.close();}
});
