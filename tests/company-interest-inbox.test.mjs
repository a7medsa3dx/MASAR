import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyInterestInbox} from "../supabase/functions/company-interest-inbox/handler.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,owner,otherOwner,admin,member]=[1,2,3,4,5,6].map(id);
const origin="https://staging-fixture.pages.dev";
const invoke=(handler,body)=>handler(new Request("https://fixture.invalid",{
  method:"POST",headers:{origin,authorization:"Bearer synthetic-fixture"},body:JSON.stringify(body),
}));

test("owner inbox handler verifies bearer assurance, strips identities and preserves exact pagination",async()=>{
  const time="2026-12-12T20:00:00.123456+00:00";
  const rows=Array.from({length:26},(_,i)=>({created_at:time,request_id:id(100-i),message:"Fixture",
    applicant_id:member,phone:"not expose",shared_profile:{bio:"not expose"}}));
  let claims={sub:owner,aal:"aal1"},calls=[];
  const config={origin,getAuth:()=>({async getUser(){return {data:{user:{
    id:owner,is_anonymous:false,email_confirmed_at:"2026-01-01T00:00:00Z",factors:[{status:"verified"}],
  }}};},async getClaims(){return {data:{claims}};}}),
    getService:()=>({async rpc(name,args){assert.equal(name,"read_company_interest_inbox");calls.push(args);return {data:rows};}})};
  const first={company_id:north,before:null};
  assert.equal((await invoke(buildCompanyInterestInbox(config),first)).status,403);
  const handler=buildCompanyInterestInbox({...config,enabled:()=>true});
  assert.equal((await invoke(handler,first)).status,403);
  claims={sub:otherOwner,aal:"aal2"};assert.equal((await invoke(handler,first)).status,403);
  assert.equal((await invoke(handler,{...first,owner_id:owner})).status,400);
  assert.equal((await invoke(handler,{...first,before:{request_id:id(76)}})).status,400);
  assert.equal(calls.length,0);
  claims={sub:owner,aal:"aal2"};
  const ok=await invoke(handler,first);
  assert.equal(ok.status,200);
  assert.equal(ok.headers.get("cache-control"),"private, no-store");
  const data=await ok.json();
  assert.equal(data.company_id,north);assert.equal(data.entries.length,25);
  assert.deepEqual(Object.keys(data.entries[0]).sort(),["created_at","message","request_id"]);
  assert.deepEqual(data.next,{request_id:id(76),created_at:time});
  await invoke(handler,{company_id:north,before:data.next});
  assert.deepEqual(calls[1],{p_actor:owner,p_company:north,p_before:time,p_before_id:id(76)});
});

test("actual owner inbox SQL pages two companies without identity or cross-company leakage",{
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
      insert into profiles values ('${owner}',true,'active'),('${otherOwner}',true,'active'),('${admin}',true,'active'),('${member}',true,'active');
      insert into company_memberships values ('${north}','${owner}','owner','active'),('${south}','${otherOwner}','owner','active'),
        ('${north}','${admin}','admin','active'),('${north}','${member}','member','active');`);
    for(const name of ["public_company_directory","company_interest_submit","company_interest_inbox"]){
      await db.exec(await readFile(new URL("../supabase/drafts/20261212_"+name+".sql.draft",import.meta.url),"utf8"));
    }
    await db.exec(`insert into private.company_public_pages values ('${north}','North','',null,false),('${south}','South','',null,true);
      insert into profiles select md5('fixture-user-'||n)::uuid,true,'active' from generate_series(1,40) n;
      insert into private.company_interest_requests(id,company_id,applicant_id,message,created_at)
        select lpad(n::text,32,'0')::uuid,'${north}',md5('fixture-user-'||n)::uuid,'North '||n,
        '2026-12-12 20:00:00.123456+00' from generate_series(1,29) n;
      insert into private.company_interest_requests(company_id,applicant_id,message) values ('${south}','${member}','South private');`);
    const read=async(actor,company,stamp=null,before=null)=>(await db.query(
      "select public.read_company_interest_inbox($1,$2,$3,$4) as results",[actor,company,stamp,before])).rows[0].results;
    await db.exec("set role authenticated");
    await assert.rejects(read(owner,north),{code:"42501"});
    await db.exec("reset role;set role service_role");
    assert.equal((await read(otherOwner,south))[0].message,"South private");
    for(const denied of [otherOwner,admin,member])await assert.rejects(read(denied,north),{code:"42501"});
    await assert.rejects(read(owner,south),{code:"42501"});
    await assert.rejects(read(owner,north,"infinity",id(5)),{code:"22023"});
    const first=await read(owner,north);
    assert.equal(first.length,26);assert.equal(first[0].message,"North 29");
    assert.deepEqual(Object.keys(first[0]).sort(),["created_at","message","request_id"]);
    const last=first[24],second=await read(owner,north,last.created_at,last.request_id);
    assert.deepEqual(second.map(row=>row.message),["North 4","North 3","North 2","North 1"]);
    await db.exec("reset role");
    await db.query("update company_memberships set role='admin' where user_id=$1",[owner]);
    await db.exec("set role service_role");
    await assert.rejects(read(owner,north),{code:"42501"});
  }finally{await db.close();}
});
