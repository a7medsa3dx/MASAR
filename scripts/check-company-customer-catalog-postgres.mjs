/** Check the actual aggregate view in an isolated synthetic PostgreSQL database. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import pg from "npm:pg@8.16.3";
const readDraft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const [a,b,aOwner,bAdmin,member]=Array.from({length:5},(_,i)=>`00000000-0000-4000-8000-${String(i+1).padStart(12,"0")}`);
const db=new pg.Client({connectionString:Deno.env.get("TEAMHUB_OPERATIONAL_DATABASE_URL")});
await db.connect();
await db.query('set search_path to public, auth');
const exec=sql=>db.query(sql);
try {
  await exec(`
    do $roles$ begin if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if; if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; end $roles$;
    create schema auth; create schema private;
    grant usage on schema auth,private to authenticated;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
    create table companies (id uuid primary key,status text);
    create table profiles (id uuid primary key,account_status text,active boolean not null default true);
    create table company_memberships (company_id uuid,user_id uuid,status text,role text);
    create table master_customers (company_id uuid,id integer primary key,phone text, notes text);
    create table application_types (id integer primary key,name text);
    create table master_customer_apps (company_id uuid,master_customer_id integer,application_type_id integer,amount numeric);
    insert into companies values ('${a}','active'),('${b}','active');
    insert into profiles (id,account_status) values ('${aOwner}','active'),('${bAdmin}','active'),('${member}','active');
    insert into company_memberships values ('${a}','${aOwner}','active','owner'),('${b}','${bAdmin}','active','admin'),
      ('${a}','${member}','active','member');
    insert into master_customers values ('${a}',1,'demo0001','private'),('${a}',2,'demo0002','private'),
      ('${b}',3,'demo0003','private');
    insert into application_types values (10,'Offer X'),(11,'Offer Y'),(12,'Unused'),(13,' offer x ');
    create table employee_sale_requests (company_id uuid,id int primary key,status text,employee_id uuid);
    create table sales_transactions (company_id uuid,id int primary key,employee_id uuid);
    create table customer_sale_executions (company_id uuid,master_customer_id int,sale_request_id int,
      sales_transaction_id int,employee_id uuid,sale_date date,amount numeric,application text);
    insert into employee_sale_requests values
      ('${a}',1,'recorded','${member}'),('${a}',2,'recorded','${member}'),
      ('${a}',3,'pending','${member}'),('${a}',4,'recorded','${member}'),
      ('${b}',5,'recorded','${member}');
    insert into sales_transactions values
      ('${a}',1,'${member}'),('${a}',2,'${member}'),('${a}',3,'${member}'),
      ('${a}',4,'${member}'),('${b}',5,'${member}');
    insert into customer_sale_executions values
      ('${a}',1,1,1,'${member}','2026-12-31',200,' offer x '),
      ('${a}',2,2,2,'${member}','2026-12-01',150,'old unknown'),
      ('${a}',1,3,3,'${member}','2026-12-02',999,'Offer X'),
      ('${a}',1,4,4,'${member}','2027-01-01',125,'Offer Y'),
      ('${b}',3,5,5,'${member}','2026-12-31',700,'Offer X'),
      ('${a}',3,1,1,'${member}','2026-12-31',999,'Offer X'),
      ('${a}',2,5,1,'${member}','2026-12-31',999,'Offer X'),
      ('${a}',2,1,5,'${member}','2026-12-31',999,'Offer X');
    insert into master_customer_apps values
      ('${a}',1,10,100),('${a}',1,10,20),('${a}',2,10,80),('${a}',1,11,40),
      ('${b}',3,10,510),('${a}',3,10,4000),('${a}',77,10,8000),('${a}',1,77,8000);
  `);
  const rls=await readDraft("20261205_workspace_membership_rls");
  const start=rls.indexOf("create or replace function private.has_active_company_membership");
  const end=rls.indexOf("drop policy if exists companies_select_active_members",start);
  assert.ok(start>=0&&end>start);
  await exec(rls.slice(start,end));
  await exec(`grant select on master_customers,master_customer_apps,application_types,employee_sale_requests,sales_transactions,customer_sale_executions to authenticated;`);
  for(const table of ["master_customers","master_customer_apps","employee_sale_requests","sales_transactions","customer_sale_executions"]){
    await exec(`alter table ${table} enable row level security;
      create policy fixture_read on ${table} for select to authenticated using (true);`);
    const guards=await readDraft("20261206_operational_tenant_rls_guards");
    const policy=guards.match(new RegExp(`create policy tenant_guard_${table}\\b[\\s\\S]*?;`))?.[0];
    assert.ok(policy);
    await exec(policy);
  }
  await exec(await readDraft("20261211_company_customer_catalog_metrics"));
  await exec(await readDraft("20261211_company_customer_execution_metrics"));
  async function overview(actor,role="authenticated") {
    await exec(`set role ${role}`);
    try {
      await db.query("select set_config('fixture.actor',$1,false)",[actor??""]);
      return (await db.query(`select app_name,customers_count::int as customers,application_rows_count::int as records,
        registered_amount::float8 as amount from company_customer_catalog_metrics order by application_type_id`)).rows;
    } finally { await exec("reset role; reset fixture.actor"); }
  }
  assert.deepEqual(await overview(aOwner),[{app_name:"Offer X",customers:2,records:3,amount:200},
    {app_name:"Offer Y",customers:1,records:1,amount:40}]);
  assert.deepEqual(await overview(bAdmin),[{app_name:"Offer X",customers:1,records:1,amount:510}]);
  assert.deepEqual(await overview(member),[]);
  await assert.rejects(overview(null,"anon"),{code:"42501"});
  const fields=(await db.query(`select column_name from information_schema.columns where
    table_name='company_customer_catalog_metrics' order by ordinal_position`)).rows.map(x=>x.column_name);
  assert.deepEqual(fields,["company_id","application_type_id","app_name","customers_count","application_rows_count","registered_amount"]);
  async function executed(actor,month,role="authenticated") {
    await exec(`set role ${role}`);
    try {
      await db.query("select set_config('fixture.actor',$1,false)",[actor??""]);
      return (await db.query(`select app_name,execution_count::int as n,executed_amount::float8 as amount
        from company_customer_execution_metrics where month_start=$1 order by app_name nulls last`,[month])).rows;
    } finally { await exec("reset role; reset fixture.actor"); }
  }
  assert.deepEqual(await executed(aOwner,"2026-12-01"),[
    {app_name:"Offer X",n:1,amount:200},{app_name:null,n:1,amount:150}]);
  assert.deepEqual(await executed(bAdmin,"2026-12-01"),[{app_name:"Offer X",n:1,amount:700}]);
  assert.deepEqual(await executed(aOwner,"2027-01-01"),[{app_name:"Offer Y",n:1,amount:125}]);
  assert.deepEqual(await executed(member,"2026-12-01"),[]);
  await assert.rejects(executed(null,"2026-12-01","anon"),{code:"42501"});
  await exec(`
    alter table public.profiles add column full_name text;
    alter table public.company_memberships add column display_name text;
    alter table public.employee_sale_requests add column sale_date date, add column sale_type text,
      add column amount numeric, add column customer_phone text, add column manager_comment text;
    update public.profiles set full_name='Fallback rep' where id='${member}';
    update public.company_memberships set display_name='North rep' where company_id='${a}' and user_id='${member}';
    insert into public.company_memberships (company_id,user_id,status,role,display_name)
      values ('${b}','${member}','suspended','member','South rep');
    update public.employee_sale_requests set sale_date='2026-12-31',sale_type='plus',
      amount=90,customer_phone='demo',manager_comment='fixture-only';
    update public.employee_sale_requests set sale_date='2027-01-01' where id=4;
    insert into public.employee_sale_requests (company_id,id,status,employee_id,sale_date,sale_type,amount)
      values ('${a}',6,'pending','${bAdmin}','2026-12-31','plus',999);
    grant select on public.profiles,public.company_memberships to authenticated;
  `);
  await exec(await readDraft("20261211_company_sale_request_queue"));
  const queue=async (actor,status,role="authenticated")=>{
    await exec(`set role ${role}`);
    try{
      await db.query("select set_config('fixture.actor',$1,false)",[actor??""]);
      return (await db.query(`select id,employee_name,sale_date::text as date,sale_type,amount::float8 as amount
        from company_sale_request_queue where status=$1 and sale_date>='2026-12-01' and sale_date<'2027-01-01'
        order by sale_date desc,id desc`,[status])).rows;
    }finally{await exec("reset role; reset fixture.actor");}
  };
  const entry=(id,name)=>({id,employee_name:name,date:"2026-12-31",sale_type:"plus",amount:90});
  assert.deepEqual(await queue(aOwner,"pending"),[entry(3,"North rep")]);
  assert.deepEqual(await queue(aOwner,"recorded"),[entry(2,"North rep"),entry(1,"North rep")]);
  assert.deepEqual(await queue(bAdmin,"recorded"),[entry(5,"South rep")]);
  assert.deepEqual(await queue(member,"recorded"),[]);
  await assert.rejects(queue(null,"pending","anon"),{code:"42501"});
  const queueFields=(await db.query(`select column_name from information_schema.columns where
    table_name='company_sale_request_queue' order by ordinal_position`)).rows.map(x=>x.column_name);
  assert.deepEqual(queueFields,["company_id","id","sale_date","sale_type","amount","status","employee_name"]);
  const guards=await readDraft("20261206_operational_tenant_rls_guards");
  const notesGuard=guards.match(/create policy tenant_guard_employee_daily_notes\b[\s\S]*?;/)?.[0];
  assert.ok(notesGuard);
  await exec(`
    update company_memberships set status='active' where company_id='${b}' and user_id='${member}';
    create table employee_daily_notes (company_id uuid,id int primary key,employee_id uuid,
      kind text,title text,body text,updated_at timestamptz,share_all boolean,share_scope text,is_shared boolean);
    insert into employee_daily_notes values
      ('${a}',1,'${member}','note','North','North public',now(),true,'all',false),
      ('${b}',2,'${member}','note','South','South public',now(),true,'all',false),
      ('${a}',3,'${member}','note',null,'Fixture private',now(),false,'none',false),
      ('${a}',4,'${member}','note',null,'Fixture selected',now(),false,'selected',false),
      ('${a}',5,'${member}','note',null,'Fixture owner shared',now(),false,'none',true),
      ('${a}',6,'${member}','task',null,'Fixture task',now(),false,'none',false);
    grant select on employee_daily_notes to authenticated;
    alter table employee_daily_notes enable row level security;
    create policy fixture_legacy_notes on employee_daily_notes for select to authenticated
      using (employee_id=auth.uid() or share_all or share_scope='selected' or is_shared);
    ${notesGuard}
  `);
  await exec(await readDraft("20261211_company_team_notes"));
  async function companyNotes(actor,role="authenticated") {
    await exec(`set role ${role}`);
    try {
      await db.query("select set_config('fixture.actor',$1,false)",[actor??""]);
      return (await db.query("select id,body,employee_name from company_team_notes order by id")).rows;
    } finally { await exec("reset role; reset fixture.actor"); }
  }
  assert.deepEqual(await companyNotes(aOwner),[{id:1,body:"North public",employee_name:"North rep"}]);
  assert.deepEqual(await companyNotes(bAdmin),[{id:2,body:"South public",employee_name:"South rep"}]);
  assert.deepEqual(await companyNotes(member),[]);
  await assert.rejects(companyNotes(null,"anon"),{code:"42501"});
  await exec(`
    create table custom_sections(company_id uuid,id int primary key,title text,description text,active boolean,sort_order int);
    create table custom_fields(company_id uuid,section_id int,id int primary key,label text,
      field_type text,required boolean,show_in_table boolean,sort_order int,options text[]);
    insert into custom_sections values ('${a}',10,'North returns',null,true,1),('${a}',11,'North archived',null,false,2),
      ('${b}',12,'South intake',null,true,1);
    insert into custom_fields values
      ('${a}',10,1,'One','select',true,false,2,array['Choice']),
      ('${a}',10,2,'Two','text',false,true,1,null),
      ('${b}',12,3,'South one','text',true,true,1,null);
    grant select on custom_fields,custom_sections to authenticated;
  `);
  for(const table of ["custom_fields","custom_sections"]){
    const policy=guards.match(new RegExp(`create policy tenant_guard_${table}\\b[\\s\\S]*?;`))?.[0];
    assert.ok(policy);
    await exec(`alter table ${table} enable row level security;
      create policy fixture_custom_read on ${table} for select to authenticated using (true);
      ${policy}`);
  }
  await exec(await readDraft("20261211_company_custom_departments"));
  async function departmentSettings(actor,role="authenticated"){
    await exec(`set role ${role}`);
    try {
      await db.query("select set_config('fixture.actor',$1,false)",[actor??""]);
      return (await db.query("select title,active,field_count::int as fields from company_custom_departments order by sort_order,id")).rows;
    } finally { await exec("reset role; reset fixture.actor"); }
  }
  assert.deepEqual(await departmentSettings(aOwner),[{title:"North returns",active:true,fields:2},{title:"North archived",active:false,fields:0}]);
  assert.deepEqual(await departmentSettings(bAdmin),[{title:"South intake",active:true,fields:1}]);
  assert.deepEqual(await departmentSettings(member),[]);
  await assert.rejects(departmentSettings(null,"anon"),{code:"42501"});
  await exec(await readDraft("20261211_company_custom_department_fields"));
  async function departmentFields(actor,section,role="authenticated"){
    await exec(`set role ${role}`);
    try {
      await db.query("select set_config('fixture.actor',$1,false)",[actor??""]);
      return (await db.query(`select label,field_type,required,show_in_table from company_custom_department_fields
        where section_id=$1 order by sort_order,id`,[section])).rows;
    } finally { await exec("reset role; reset fixture.actor"); }
  }
  assert.deepEqual(await departmentFields(aOwner,10),[
    {label:"Two",field_type:"text",required:false,show_in_table:true},
    {label:"One",field_type:"select",required:true,show_in_table:false}]);
  assert.deepEqual(await departmentFields(bAdmin,12),[
    {label:"South one",field_type:"text",required:true,show_in_table:true}]);
  assert.deepEqual(await departmentFields(aOwner,12),[]);
  assert.deepEqual(await departmentFields(bAdmin,10),[]);
  assert.deepEqual(await departmentFields(member,10),[]);
  await assert.rejects(departmentFields(null,10,"anon"),{code:"42501"});
  const fieldsProjection=(await db.query(`select column_name from information_schema.columns
    where table_name='company_custom_department_fields' order by ordinal_position`)).rows.map(x=>x.column_name);
  assert.deepEqual(fieldsProjection,["company_id","section_id","id","label","field_type","required","show_in_table","sort_order"]);
  console.log("Verified customer, sales, notes, custom departments and field definitions across two synthetic companies.");
} finally { await db.end(); }
