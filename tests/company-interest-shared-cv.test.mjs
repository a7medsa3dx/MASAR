import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyInterestSharedCv} from "../supabase/functions/company-interest-shared-cv/handler.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,owner,otherOwner,admin,applicant,request,plain,southRequest]=[1,2,3,4,5,6,7,8,9].map(id);
const origin="https://staging-fixture.pages.dev";
const invoke=(handler,body)=>handler(new Request("https://fixture.invalid",{
  method:"POST",headers:{origin,authorization:"Bearer synthetic-fixture"},body:JSON.stringify(body),
}));

test("shared text Edge verifies scoped request and drops private metadata",async()=>{
  let level="aal1",wrong=false,calls=0;
  const config={origin,getAuth:()=>({async getUser(){return {data:{user:{
    id:owner,is_anonymous:false,email_confirmed_at:"2026-01-01T00:00:00Z",factors:[{status:"verified"}],
  }}};},async getClaims(){return {data:{claims:{sub:owner,aal:level}}};}}),
    getService:()=>({async rpc(name,args){
      calls++;assert.equal(name,"read_company_interest_shared_cv");
      assert.deepEqual(args,{p_actor:owner,p_company:north,p_request:request});
      return {data:{company_id:wrong?south:north,request_id:request,applicant_id:applicant,
        fields:{skills:"Consented text",photo:"Never exposed",email:"not used"}}};
    }})};
  const body={company_id:north,request_id:request};
  assert.equal((await invoke(buildCompanyInterestSharedCv(config),body)).status,403);
  const handler=buildCompanyInterestSharedCv({...config,enabled:()=>true});
  assert.equal((await invoke(handler,body)).status,403);
  assert.equal((await invoke(handler,{...body,applicant_id:applicant})).status,400);
  assert.equal(calls,0);
  level="aal2";
  assert.deepEqual(await (await invoke(handler,body)).json(),{company_id:north,request_id:request,fields:{skills:"Consented text"}});
  wrong=true;
  assert.equal((await invoke(handler,body)).status,503);
});

test("actual owner detail SQL returns only snapshot, rejects wrong tenant and revoked role",{
  skip:!process.env.TEAMHUB_PGLITE_MODULE,
},async()=>{
  const {PGlite}=await import(pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href);
  const db=new PGlite();
  try{
    await db.exec(`create schema private;create role anon;create role authenticated;create role service_role;
      create table companies(id uuid primary key,slug text not null,status text);
      create table profiles(id uuid primary key,active boolean,account_status text);
      create table company_memberships(company_id uuid,user_id uuid,role text,status text);
      create table private.personal_cvs(user_id uuid primary key,fields jsonb);
      insert into companies values ('${north}','north','active'),('${south}','south','active');
      insert into profiles values ('${owner}',true,'active'),('${otherOwner}',true,'active'),('${admin}',true,'active'),('${applicant}',true,'active');
      insert into company_memberships values ('${north}','${owner}','owner','active'),('${south}','${otherOwner}','owner','active'),
        ('${north}','${admin}','admin','active');
      insert into private.personal_cvs values ('${applicant}','{"skills":"Current CV must not leak","bio":"Private bio"}');`);
    for(const name of ["public_company_directory","company_interest_submit","company_interest_cv_consent","company_interest_shared_cv_read"])
      await db.exec(await readFile(new URL("../supabase/drafts/20261212_"+name+".sql.draft",import.meta.url),"utf8"));
    await db.exec(`insert into private.company_public_pages values ('${north}','North','',null,false),('${south}','South','',null,true);
      insert into private.company_interest_requests(id,company_id,applicant_id,message,shared_cv) values
      ('${request}','${north}','${applicant}','Text','{"skills":"Consented snapshot","phone":"Unexpected legacy key"}'),
      ('${plain}','${north}','${admin}','Text','{}'),
      ('${southRequest}','${south}','${applicant}','Text','{"title":"Other company snapshot"}');`);
    const read=async(actor,company,key)=>(await db.query("select public.read_company_interest_shared_cv($1,$2,$3) as detail",[actor,company,key])).rows[0].detail;
    await db.exec("set role authenticated");
    await assert.rejects(read(owner,north,request),{code:"42501"});
    await db.exec("reset role;set role service_role");
    assert.deepEqual(await read(owner,north,request),{company_id:north,request_id:request,fields:{skills:"Consented snapshot"}});
    assert.deepEqual((await read(owner,north,plain)).fields,{});
    assert.deepEqual((await read(otherOwner,south,southRequest)).fields,{title:"Other company snapshot"});
    assert.equal(await read(owner,north,southRequest),null);
    await assert.rejects(read(owner,south,southRequest),{code:"42501"});
    await assert.rejects(read(admin,north,request),{code:"42501"});
    await db.exec("reset role");
    await db.query("update company_memberships set status='suspended' where user_id=$1",[owner]);
    await db.exec("set role service_role");
    await assert.rejects(read(owner,north,request),{code:"42501"});
  }finally{await db.close();}
});
