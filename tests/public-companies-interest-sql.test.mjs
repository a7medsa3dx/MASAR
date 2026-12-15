import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import test from "node:test";

const modulePath=process.env.TEAMHUB_PGLITE_MODULE;
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,owner,other,recruiter,applicant,admin]=[1,2,3,4,5,6,7].map(id);
test("published directory and recruiting decisions are isolated by company",{skip:!modulePath},async()=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema private;
      create table companies(id uuid primary key,name text,slug text unique,status text);
      create table profiles(id uuid primary key,active boolean,account_status text);
      create table company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
      insert into companies values ('${north}','Internal North','north','active'),('${south}','Internal South','south','active');
      insert into profiles values ('${owner}',true,'active'),('${other}',true,'active'),('${recruiter}',true,'active'),
        ('${applicant}',true,'active'),('${admin}',true,'active');
      insert into company_memberships values ('${north}','${owner}','owner','active'),
        ('${south}','${other}','owner','active'),('${north}','${recruiter}','member','active'),
        ('${north}','${admin}','admin','active');
    `);
    await db.exec(await readFile(new URL("../supabase/drafts/20261212_public_companies_interest.sql.draft",import.meta.url),"utf8"));
    const call=async(action,actor=null,company=null,data={})=>(await db.query(
      "select public.company_recruiting($1,$2,$3,$4) as value",[actor,action,company,data])).rows[0].value;
    const entry={name:"Public North",summary:"North summary",published:true,logo_png:null};
    assert.deepEqual(await call("directory"),[]);
    await assert.rejects(call("edit",applicant,north,entry),{code:"42501"});
    await assert.rejects(call("edit",owner,south,entry),{code:"42501"});
    await call("edit",admin,north,entry);
    await call("edit",other,south,{name:"Public South",summary:"South summary",published:false});
    assert.deepEqual(await call("directory"),[{slug:"north",name:"Public North",summary:"North summary",logo_png:null}]);
    assert.equal(await call("page",null,null,{slug:"south"}),null);
    await assert.rejects(call("interest",applicant,null,{slug:"south",message:"Hello",fields:[]}),{code:"42501"});
    assert.deepEqual(await call("workspaces",applicant),[]);
    assert.deepEqual(await call("own_cv_fields",applicant),{});
    await assert.rejects(call("interest",applicant,null,{slug:"north",message:"Hello",fields:["bio"]}),{code:"22023"});
    await db.exec("create table private.personal_cvs(user_id uuid primary key,fields jsonb)");
    await db.query("insert into private.personal_cvs values ($1,$2)",[applicant,{bio:"Shared by choice",skills:"Private skill"}]);
    const draft={slug:"north",message:"Hello",fields:["bio"]};
    const receipt=await call("interest",applicant,null,draft);
    assert.equal(typeof receipt.id,"string");
    await db.query("update private.personal_cvs set fields=$1 where user_id=$2",[{bio:"Later edit"},applicant]);
    assert.deepEqual(await call("interest",applicant,null,draft),receipt);
    await assert.rejects(call("interest",applicant,null,{...draft,message:"Other"}),{code:"PT409"});
    const [request]=await call("inbox",owner,north);
    assert.deepEqual(Object.keys(request).sort(),["created_at","id","message","shared_profile"]);
    assert.deepEqual(request.shared_profile,{bio:"Shared by choice"});
    await assert.rejects(call("inbox",other,north),{code:"42501"});
    await assert.rejects(call("inbox",admin,north),{code:"42501"});
    await assert.rejects(call("delegate",owner,north,{user_id:other,enabled:true}),{code:"42501"});
    await assert.rejects(call("inbox",recruiter,north),{code:"42501"});
    await call("delegate",owner,north,{user_id:recruiter,enabled:true});
    assert.deepEqual(await call("inbox",recruiter,north),[request]);
    await assert.rejects(call("inbox",recruiter,south),{code:"42501"});
    await call("delegate",owner,north,{user_id:recruiter,enabled:false});
    await assert.rejects(call("inbox",recruiter,north),{code:"42501"});
    assert.deepEqual(await call("workspaces",applicant),[]);
    assert.deepEqual((await db.query("select count(*)::int n from company_memberships where user_id=$1",[applicant])).rows,[{n:0}]);
    await call("edit",owner,north,{...entry,published:false});
    assert.deepEqual(await call("directory"),[]);
    assert.equal(await call("page",null,null,{slug:"north"}),null);
    assert.deepEqual(await call("inbox",owner,north),[request]);
    assert.equal((await db.query(`select has_function_privilege('authenticated',
      'public.company_recruiting(uuid,text,uuid,jsonb)','execute') as allowed`)).rows[0].allowed,false);
  }finally{await db.close();}
});
