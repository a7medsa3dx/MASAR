import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const base=process.env.TEAMHUB_PGLITE_MODULE;
const draft=await readFile(new URL("../supabase/drafts/20261213_reviewed_pending_sale_customer_match.sql.draft",import.meta.url),"utf8");
const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const stamp="2026-12-13T08:01:02.123456+00:00";
const phone="+15555550199",phoneB="+15555550200",phoneUnknown="+15555550400";
test("sale customer review is private, does not create customer/finance rows or infer a region",()=>{
 assert.match(draft,/where c.company_id=p_company and c.phone=phone_key/);
 assert.match(draft,/candidate_customer_id/);
 assert.doesNotMatch(draft,/\b(insert into|update public\.|delete from|grant execute)\b|0020|normalize_phone_input/);
});
test("isolated review blocks global or wrong indexes and matches equally named contacts only inside the reviewed company",{skip:!base},async()=>{
 const {PGlite}=await import(pathToFileURL(base).href),pg=new PGlite();
 try{
  await pg.exec(`create role anon;create role authenticated;create role service_role;create schema private;
    create table public.companies(id uuid primary key,slug text,status text);
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
    create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
    create table public.application_types(id uuid primary key,name text,active boolean);
    create table private.company_sale_pending_application_allowlist(company_id uuid,application_type_key text,request_label text,
      primary key(company_id,application_type_key));
    create table public.master_customers(id uuid primary key,company_id uuid not null,phone text,whatsapp_username_normalized text);
    alter table public.master_customers enable row level security;
    create table public.employee_sale_requests(id uuid primary key,company_id uuid,employee_id uuid,application_type_id uuid,
      status text,updated_at timestamptz,reviewed_by uuid,reviewed_at timestamptz,customer_phone text,whatsapp_username text);
    insert into public.companies values('${id(10)}','north','active'),('${id(20)}','south','active'),('${id(30)}','el-lithy-group','active');
    insert into public.profiles values('${id(1)}',true,'active'),('${id(2)}',true,'active'),('${id(3)}',true,'active'),('${id(4)}',true,'active');
    insert into public.company_memberships values('${id(10)}','${id(1)}','owner','active'),
     ('${id(10)}','${id(2)}','member','active'),('${id(20)}','${id(3)}','admin','active'),
     ('${id(20)}','${id(4)}','member','active'),('${id(30)}','${id(1)}','owner','active'),
     ('${id(30)}','${id(2)}','member','active');
    insert into public.company_enabled_modules values('${id(10)}','sales',true),('${id(20)}','sales',true),('${id(30)}','sales',true);
    insert into public.application_types values('${id(60)}','Fixture app',true);
    insert into private.company_sale_pending_application_allowlist values
      ('${id(10)}','${id(60)}','Fixture app'),('${id(20)}','${id(60)}','Fixture app'),('${id(30)}','${id(60)}','Fixture app');
    insert into public.master_customers values('${id(40)}','${id(10)}','${phone}','shared'),
      ('${id(41)}','${id(10)}','${phoneB}','other'),('${id(42)}','${id(20)}','${phone}','shared');
    insert into public.employee_sale_requests(id,company_id,employee_id,application_type_id,status,updated_at,customer_phone,whatsapp_username) values
      ('${id(70)}','${id(10)}','${id(2)}','${id(60)}','pending','${stamp}','${phone}','@SHARED'),
      ('${id(71)}','${id(20)}','${id(4)}','${id(60)}','pending','${stamp}','${phone}','@shared'),
      ('${id(72)}','${id(10)}','${id(2)}','${id(60)}','pending','${stamp}','${phone}','@other'),
      ('${id(73)}','${id(10)}','${id(2)}','${id(60)}','pending','${stamp}','${phoneUnknown}','@shared'),
      ('${id(74)}','${id(10)}','${id(2)}','${id(60)}','pending','${stamp}','01234567890','@shared'),
      ('${id(75)}','${id(10)}','${id(2)}','${id(60)}','pending','${stamp}','${phoneUnknown}',null),
      ('${id(76)}','${id(30)}','${id(2)}','${id(60)}','pending','${stamp}','${phone}',null),
      ('${id(77)}','${id(10)}','${id(2)}',null,'pending','${stamp}','${phone}',null);
    create unique index fixture_company_phone on public.master_customers(company_id,phone) where false;
    create unique index fixture_company_whatsapp on public.master_customers(company_id,whatsapp_username_normalized)
       where whatsapp_username_normalized is not null;
   `);
  await pg.exec(draft);
  const ask=async(a,c,r,version=stamp)=>(await pg.query(
    "select private.review_pending_sale_customer_candidate($1,$2,$3,$4) as result",[id(a),id(c),id(r),version])).rows[0].result;
  const denies=(p,code)=>assert.rejects(p,error=>error.code===code);
  await denies(ask(1,10,70),"PT409");
  await pg.exec("drop index fixture_company_phone; create unique index fixture_company_phone on public.master_customers(company_id,phone)");
  await pg.exec("create unique index unexpected_global_expression on public.master_customers(lower(whatsapp_username_normalized)) where phone is null");
  await denies(ask(1,10,70),"PT409");
  await pg.exec("drop index unexpected_global_expression");
  const north=await ask(1,10,70),south=await ask(3,20,71);
  assert.deepEqual(north,{company_id:id(10),request_id:id(70),state:"exact_candidate",candidate_customer_id:id(40)});
  assert.deepEqual(south,{company_id:id(20),request_id:id(71),state:"exact_candidate",candidate_customer_id:id(42)});
  await denies(ask(1,20,71),"42501");await denies(ask(2,10,70),"42501");
  await denies(ask(1,30,76),"42501");await denies(ask(1,10,77),"42501");
  await denies(ask(1,10,70,stamp.replace("123456","123455")),"PT409");
  for(const [r,state] of [[72,"conflicting_contacts"],[73,"requires_contact_review"],[74,"requires_contact_review"],[75,"no_exact_match"]]){
   const outcome=await ask(1,10,r);assert.equal(outcome.state,state);assert.equal(outcome.candidate_customer_id,null);
  }
  await pg.exec(`delete from private.company_sale_pending_application_allowlist where company_id='${id(10)}'`);
  await denies(ask(1,10,70),"42501");
  const result=(await pg.query("select count(*)::int n from public.master_customers")).rows[0];
  assert.equal(result.n,3);
 }finally{await pg.close();}
});
