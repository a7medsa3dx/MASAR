import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const read=name=>readFile(new URL("../supabase/clean-start/"+name+".sql",import.meta.url),"utf8");
const fixture=process.env.TEAMHUB_PGLITE_MODULE;
const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
test("clean-start onboarding accepts verified accounts, scopes workspace reads and never inherits policies",{skip:!fixture},async()=>{
 const {PGlite}=await import(pathToFileURL(fixture).href),db=new PGlite();
 try{
 await db.exec(`create role anon;create role authenticated; create role service_role bypassrls;
 create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean not null,raw_user_meta_data jsonb);
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('fixture.actor',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select jsonb_build_object('is_anonymous',current_setting('fixture.anonymous',true))$$;
 grant usage on schema auth to authenticated;`);
 await db.exec(await read("workspace_foundation"));
 await db.exec(await read("verified_workspace_onboarding"));
 assert.equal((await db.query("select count(*)::int n from public.profiles")).rows[0].n,0);
 await db.exec(`insert into auth.users values
 ('${id(1)}','one@example.invalid',now(),false,'{"teamhub_personal_signup":true}'),
 ('${id(2)}','two@example.invalid',now(),false,'{"teamhub_personal_signup":true}'),
 ('${id(3)}','three@example.invalid',null,false,'{"teamhub_personal_signup":true}'),
 ('${id(4)}','four@example.invalid',now(),true,'{"teamhub_personal_signup":true}');`);
 const as=async(role,fn)=>{await db.exec("set role "+role);try{return await fn();}finally{await db.exec("reset role");}};
 const profile=(n,username)=>db.query("select public.provision_verified_personal_identity($1,$2)",[id(n),username]);
 const create=(n,slug)=>db.query("select public.create_company_workspace($1,$2,$3,$4) result",[id(n),"Fixture workspace",slug,null]).then(r=>r.rows[0].result);
 await assert.rejects(as("authenticated",()=>profile(1,"first")),{code:"42501"});
 await assert.rejects(as("authenticated",()=>create(1,"not-allowed")),{code:"42501"});
 await as("service_role",async()=>{
  await assert.rejects(profile(3,"unconfirmed"),{code:"42501"});
  await assert.rejects(profile(4,"anonymous"),{code:"42501"});
  await profile(1,"first");
  await profile(2,"second");
  await profile(1,"never-replace-first");
 });
 assert.equal((await db.query("select username from public.profiles where id=$1",[id(1)])).rows[0].username,"first");
 await db.query("select set_config('fixture.actor',$1,false),set_config('fixture.anonymous','false',false)",[id(1)]);
 assert.deepEqual(await as("authenticated",()=>db.query("select id,name from public.companies").then(r=>r.rows)),[]);
 const one=await as("service_role",()=>create(1,"first-company"));
 const two=await as("service_role",()=>create(2,"second-company"));
 await assert.rejects(as("service_role",()=>create(1,"second-company")),{code:"23505"});
 await as("authenticated",async()=>{
   assert.deepEqual((await db.query("select id,name from public.companies")).rows,[{id:one.company.id,name:"Fixture workspace"}]);
   assert.deepEqual((await db.query("select company_id,role from public.company_memberships")).rows,[{company_id:one.company.id,role:"owner"}]);
   assert.deepEqual((await db.query("select module_key,enabled from public.company_enabled_modules")).rows,[]);
   await assert.rejects(db.query("select auth_email from public.profiles"),{code:"42501"});
   await assert.rejects(db.query("update public.company_memberships set role='owner'"),{code:"42501"});
 });
 await db.query("select set_config('fixture.anonymous','true',false)");
 assert.deepEqual(await as("authenticated",()=>db.query("select id from public.companies").then(r=>r.rows)),[]);
 const settings=(await db.query("select address,timezone,late_check_in_enabled,daily_report_deduction_enabled from company_workspace_settings")).rows;
 assert.deepEqual(settings,Array.from({length:2},()=>({address:"",timezone:"UTC",late_check_in_enabled:false,daily_report_deduction_enabled:false})));
 assert.notEqual(one.company.id,two.company.id);
 }finally{await db.close();}
});
