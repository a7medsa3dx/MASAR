/** Catalog and write preflight only, locally against synthetic database state. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(process.env.TEAMHUB_PGLITE_MODULE?
  pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href:"@electric-sql/pglite");
const db=new PGlite();
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,staff,peer,manager]=[1,2,3,4,5].map(id);
const q=async(s,p=[])=>(await db.query(s,p)).rows;
const read=path=>readFile(new URL("../"+path,import.meta.url),"utf8");
const sig="public.get_company_employee_sale_pending_catalog(uuid)";
try{
  await db.exec(`
    create role anon;create role authenticated;create role service_role;create schema auth;create schema private;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select jsonb_build_object('is_anonymous',current_setting('fixture.anonymous',true)='1') $$;
    create table public.companies(id uuid primary key,status text);
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text);
    create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
    create table public.application_types(id integer primary key,name text,active boolean);
    insert into public.companies values ('${north}','active'),('${south}','active');
    insert into public.profiles values ('${staff}',true,'active'),('${peer}',true,'active'),('${manager}',true,'active');
    insert into public.company_memberships values ('${north}','${staff}','member','active'),
      ('${south}','${staff}','member','active'),('${north}','${peer}','member','active'),('${north}','${manager}','owner','active');
    insert into public.application_types values (1,'North Approved',true),(2,'South Approved',true),
      (3,'Mapped but no longer active',false),(4,'Renamed mapping',true),(5,'Global only',true);
  `);
  const catalog=await read("supabase/drafts/20261211_company_sale_pending_catalog.sql.draft");
  await db.exec(catalog);await db.exec(catalog);
  for(const role of ["anon","authenticated","service_role"]){
    assert.deepEqual(await q("select has_function_privilege($1,$2,'execute') allowed",[role,sig]),[{allowed:false}]);
    assert.deepEqual(await q("select has_table_privilege($1,'private.company_sale_pending_application_allowlist','select') allowed",[role]),[{allowed:false}]);
  }
  await db.exec(`grant execute on function ${sig} to authenticated`); // Fixture only.
  async function list(company=north,actor=staff,anonymous=false){
    await q("select set_config('fixture.actor',$1,false),set_config('fixture.anonymous',$2,false)",[actor??"",anonymous?"1":"0"]);
    await db.exec("set role authenticated");
    try{return await q("select * from public.get_company_employee_sale_pending_catalog($1)",[company]);}
    finally{await db.exec("reset role");}
  }
  await assert.rejects(list(),{code:"42501"}); // No module row means Sales is off.
  await q("insert into public.company_enabled_modules values($1,'sales',true),($2,'sales',true)",[north,south]);
  assert.deepEqual(await list(),[]); // Do not fall back to an active global app.
  await q("insert into private.company_sale_pending_application_allowlist values ($1,'1',' North Approved '),($2,'2','South Approved'),($1,'3','Mapped but no longer active'),($1,'4','Old name')",
    [north,south]);
  assert.deepEqual(await list(),[{company_id:north,application_type_id:"1",label:"North Approved"}]);
  assert.deepEqual(await list(south),[{company_id:south,application_type_id:"2",label:"South Approved"}]);
  await q("update public.company_enabled_modules set enabled=false where company_id=$1 and module_key='sales'",[north]);
  await assert.rejects(list(),{code:"42501"});
  assert.deepEqual(await list(south),[{company_id:south,application_type_id:"2",label:"South Approved"}]);
  await q("update public.company_enabled_modules set enabled=true where company_id=$1 and module_key='sales'",[north]);
  await assert.rejects(list(south,peer),{code:"42501"});
  await assert.rejects(list(north,manager),{code:"42501"});
  await assert.rejects(list(north,staff,true),{code:"42501"});
  await assert.rejects(list(north,null),{code:"42501"});
  await db.query("update company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,staff]);
  await assert.rejects(list(),{code:"42501"});
  const inspect=await read("supabase/checks/employee_sale_request_schema_preflight.sql");
  let [report]=await q(inspect);assert.equal(report.ordinary_table,false);assert.ok(report.missing_columns.includes("company_id"));
  await db.exec(`
    create table public.employee_sale_requests(id bigint generated always as identity,company_id uuid,employee_id uuid,
      sale_date date,sale_type text,application text,customer_phone text,whatsapp_username text,customer_name text,amount numeric,
      status text,manager_comment text,reviewed_by uuid,reviewed_at timestamptz,updated_at timestamptz);
    alter table public.employee_sale_requests enable row level security;
  `);
  [report]=await q(inspect);assert.deepEqual(report,{ordinary_table:true,rls_enabled:true,missing_columns:[],
    enabled_insert_triggers:0,enabled_statement_insert_triggers:0,enabled_insert_rules:0});
  await db.exec(`
    create function public.fixture_guard() returns trigger language plpgsql as $$ begin return new; end $$;
    create trigger fixture_row before insert on public.employee_sale_requests for each row execute function public.fixture_guard();
    create trigger fixture_statement after insert on public.employee_sale_requests for each statement execute function public.fixture_guard();
    create rule fixture_rule as on insert to public.employee_sale_requests do also nothing;
    alter table public.employee_sale_requests disable trigger fixture_row;
  `);
  [report]=await q(inspect);assert.equal(report.enabled_insert_triggers,1);
  assert.equal(report.enabled_statement_insert_triggers,1);assert.equal(report.enabled_insert_rules,1);
  assert.deepEqual(await q("select count(*)::int as n from employee_sale_requests"),[{n:0}]);
  console.log("Sales pending preflight: exact active employee/company catalog, no fallback or grants, and metadata-only detection of insert hooks.");
}finally{await db.close();}
