// deno test --allow-read tests/personal-signup-provision-sql.test.ts
import assert from "node:assert/strict";
import {Client} from "npm:pg@8.16.3";

const [,,north,south,invite]=Array.from({length:5},(_,i)=>
  "00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const token="f".repeat(64);
const signature="public.provision_verified_personal_identity(uuid,text)";
Deno.test("verified signup preserves one identity and only a real invite inserts membership",async()=>{
  const db=new Client({connectionString:Deno.env.get("TEAMHUB_FIXTURE_DATABASE_URL")});
  await db.connect();
  await db.query("set search_path to public, auth");
  const exec=(sql:string)=>db.query(sql);
  try {
    const identities=(await db.query("select id,email from auth.users where email in (\u0027fixture3@example.com\u0027,\u0027fixture-other@example.com\u0027)")).rows;
    const person=identities.find((x:{email:string;id:string})=>x.email==="fixture3@example.com")?.id;
    const other=identities.find((x:{email:string;id:string})=>x.email==="fixture-other@example.com")?.id;
    assert.ok(person && other);
    await exec(`
      create role anon; create role authenticated; create role service_role;
      create schema if not exists auth;
      create table profiles(id uuid primary key,username text not null,full_name text,auth_email text,
        role text not null check(role in ('employee','owner')),employee_code text not null,
        active boolean,account_status text,discoverable boolean,profile_visibility text,connection_policy text);
      create unique index profiles_username_global_unique_idx on profiles(lower(btrim(username)));
      create table companies(id uuid primary key,status text);
      create table company_workspace_settings(company_id uuid primary key);
      alter table companies enable row level security;
      alter table company_workspace_settings enable row level security;
      create schema private;
      create or replace function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
      create table company_memberships(company_id uuid,user_id uuid,role text,status text,joined_at timestamptz,
        primary key(company_id,user_id));
      alter table company_memberships enable row level security;
      create table user_blocks(blocker_id uuid,blocked_id uuid);
      create table company_invitations(id uuid primary key,token_hash text,status text,expires_at timestamptz,
        email text,company_id uuid,team_id uuid,invited_role text,accepted_user_id uuid,
        accepted_at timestamptz,updated_at timestamptz);
      update auth.users set email_confirmed_at=null, raw_user_meta_data='{"teamhub_personal_signup":true}' where id='${person}';
      update auth.users set raw_user_meta_data='{"teamhub_personal_signup":true}' where id='${other}';
      insert into companies values ('${north}','active'),('${south}','active');
      insert into company_invitations values ('${invite}','${token}','pending',now()+interval '1 hour',
        'fixture3@example.com','${north}',null,'member',null,null,null);
    `);
    for(const draft of ["20261205_workspace_membership_rls","20261212_personal_signup_provision","20261212_personal_cv","20261207_accept_company_invitation"]){
      await exec(await Deno.readTextFile(new URL("../supabase/drafts/"+draft+".sql.draft",import.meta.url)));
    }
    const query=async(sql:string,args:unknown[]=[]) => (await db.query(sql,args)).rows;
    const provision=(actor:string,username:string)=>query("select public.provision_verified_personal_identity($1,$2)",[actor,username]);
    for(const [role,allowed] of [["anon",false],["authenticated",false],["service_role",true]]){
      assert.deepEqual(await query("select has_function_privilege($1,$2,'execute') allowed",[role,signature]),[{allowed}]);
    }
    await assert.rejects(provision(person,"personal_cv"),{code:"42501"});
    await query("update auth.users set email_confirmed_at=now() where id=$1",[person]);
    await provision(person," Personal_CV ");
    await assert.rejects(provision(other,"PERSONAL_CV"),{code:"23505"});
    await provision(other,"other_cv");
    await provision(person,"ignore_on_retry");
    const own=()=>query("select id,username,role,employee_code,discoverable,profile_visibility from profiles where id=$1",[person]);
    const profile=[{id:person,username:"personal_cv",role:null,employee_code:null,discoverable:false,profile_visibility:"private"}];
    assert.deepEqual(await own(),profile);
    assert.deepEqual(await query("select * from company_memberships"),[]);
    async function visibleCompanies(actor=person){
      await query("select set_config('fixture.actor',$1,false)",[actor]);
      await exec("set role authenticated");
      try { return await query("select id from companies order by id"); }
      finally { await exec("reset role"); }
    }
    assert.deepEqual(await visibleCompanies(),[]);
    const cv=()=>query("select public.read_own_personal_cv($1,false) as profile",[person]);
    await query("select public.save_personal_cv($1,$2,$3,false,'keep',null)",[person,{bio:"Synthetic career"},[]]);
    const saved=await cv();
    assert.deepEqual(saved,[{profile:{fields:{bio:"Synthetic career"},public_fields:[],has_image:false,image_public:false}}]);
    assert.deepEqual(await query("select * from company_memberships"),[]);
    const accept=(actor:string,email:string)=>query("select public.accept_company_invitation($1,$2,$3) as receipt",[token,actor,email]);
    await assert.rejects(accept(other,"fixture-other@example.com"),{code:"42501"});
    assert.deepEqual(await accept(person,"fixture3@example.com"),
      [{receipt:{company_id:north,role:"member",team_id:null,status:"accepted"}}]);
    assert.deepEqual(await own(),profile);
    assert.deepEqual(await query("select user_id,company_id from company_memberships"),[{user_id:person,company_id:north}]);
    assert.deepEqual(await visibleCompanies(),[{id:north}]);
    assert.deepEqual(await cv(),saved);
    assert.deepEqual(await visibleCompanies(other),[]);
    await query("update profiles set account_status='inactive' where id=$1",[person]);
    assert.deepEqual(await visibleCompanies(),[]);
    await query("update profiles set account_status='active' where id=$1",[person]);
    assert.deepEqual(await visibleCompanies(),[{id:north}]);
    const revokedToken="e".repeat(64);
    await query("insert into company_invitations(id,token_hash,status,expires_at,email,company_id,invited_role) values ($1,$2,'revoked',now()+interval '1 hour',$3,$4,'member')",["00000000-0000-4000-8000-000000000006",revokedToken,"fixture3@example.com",south]);
    await assert.rejects(query("select public.accept_company_invitation($1,$2,$3)",[revokedToken,person,"fixture3@example.com"]));
    assert.deepEqual(await visibleCompanies(),[{id:north}]);
    assert.deepEqual(await query("select user_id,company_id from company_memberships"),[{user_id:person,company_id:north}]);
    await query("update profiles set active=false where id=$1",[person]);
    assert.deepEqual(await visibleCompanies(),[]);
    await query("update profiles set active=true where id=$1",[person]);
    assert.deepEqual(await visibleCompanies(),[{id:north}]);
    await query("update company_memberships set status='inactive' where user_id=$1",[person]);
    assert.deepEqual(await visibleCompanies(),[]);
    await query("update company_memberships set status='active' where user_id=$1",[person]);
    assert.deepEqual(await visibleCompanies(),[{id:north}]);
    await query("update companies set status='inactive' where id=$1",[north]);
    assert.deepEqual(await visibleCompanies(),[]);
    await query("update companies set status='active' where id=$1",[north]);
    assert.deepEqual(await visibleCompanies(),[{id:north}]);
  } finally { await db.end(); }
});
