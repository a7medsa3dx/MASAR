import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";
import {seedLegacyTenantFixture} from "./seed-legacy-tenant-fixture.mjs";

const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const [foundation,backfill,links]=await Promise.all([
  draft("20261205_workspace_membership_foundation"),
  draft("20261206_operational_company_id_backfill"),
  draft("20261206_tenant_composite_foreign_keys"),
]);
const list=backfill.match(/v_tables text\[\] := array\[([\s\S]*?)\];/)?.[1]??"";
const tables=[...list.matchAll(/'([a-z_]+)'/g)].map(m=>m[1]);
const worker="00000000-0000-4000-8000-000000000001";
const secondWorker="00000000-0000-4000-8000-000000000002";
const outside="00000000-0000-4000-8000-000000000003";
const db=await createFixtureClient();
const rows=(sql,args)=>db.query(sql,args).then(r=>r.rows);
const during=async run=>{
  await db.query("begin");
  try{return await run();}
  finally{await db.query("rollback");}
};
await db.connect();
try{
  await seedLegacyTenantFixture(db,tables,worker);
  // The shared seed already includes one operational-to-profile FK (attendance).
  await db.query(`create schema auth;
    create table auth.users(id uuid primary key);
    insert into auth.users values ('${worker}'),('${secondWorker}'),('${outside}');
    alter table public.profiles add constraint fixture_auth_profile
      foreign key(id) references auth.users(id) on delete cascade;
    insert into public.profiles(id,role,active,employee_code,full_name)
      values ('${secondWorker}','employee',true,'EMP2','Fixture Two'),
             ('${outside}','employee',true,null,'Fixture Independent');
    alter table public.customer_sale_executions add column transaction_id int references public.sales_transactions(id) on delete set null;
    alter table public.master_customer_apps add column customer_id int references public.master_customers(id) on delete cascade;
    alter table public.daily_report_customer_apps add column report_id int references public.daily_reports(id) on delete restrict;
    alter table public.customer_assignments add column campaign_id int references public.ad_campaigns(id);
    alter table public.daily_reports add column reviewer_id uuid references public.profiles(id) on delete set null;
    alter table public.employee_daily_notes add column author_id uuid references public.profiles(id) on delete cascade;
    alter table public.employee_chat_reactions add column actor_id uuid references auth.users(id) on delete cascade;
    alter table public.employee_leave_settings add column updater_id uuid references auth.users(id);
    update public.customer_sale_executions set transaction_id=1;
    update public.master_customer_apps set customer_id=1;
    update public.daily_report_customer_apps set report_id=1;
    update public.customer_assignments set campaign_id=1;
    update public.attendance set employee_id='${secondWorker}';
    update public.daily_reports set reviewer_id='${worker}';
    update public.employee_daily_notes set author_id='${worker}';
    update public.employee_chat_reactions set actor_id='${worker}';
    update public.employee_leave_settings set updater_id='${secondWorker}';`);
  // Fill the exact reviewed group counts with unused, nullable synthetic links.
  // This runs the checked-in 90-link migration unchanged, not a copied implementation.
  for(let i=0;i<28;i++) await db.query(`alter table public.attendance add column fixture_parent_${i} int references public.master_customers(id)`);
  for(let i=0;i<53;i++) await db.query(`alter table public.attendance add column fixture_profile_${i} uuid references public.profiles(id)`);

  const verifyLegacyActions=async()=>{
    await during(async()=>{
      await db.query("delete from public.sales_transactions where id=1");
      assert.deepEqual(await rows("select id,transaction_id from public.customer_sale_executions"),[{id:1,transaction_id:null}]);
    });
    await during(async()=>{
      await db.query("delete from public.master_customers where id=1");
      assert.deepEqual(await rows("select id from public.master_customer_apps"),[]);
    });
    await assert.rejects(during(()=>db.query("delete from public.daily_reports where id=1")),{code:"23503"});
    await assert.rejects(during(()=>db.query("delete from public.ad_campaigns where id=1")),{code:"23503"});
    await assert.rejects(during(()=>db.query("delete from auth.users where id=$1",[secondWorker])),{code:"23503"});
    await during(async()=>{
      await db.query("delete from auth.users where id=$1",[worker]);
      assert.deepEqual(await rows("select id from public.profiles where id=$1",[worker]),[]);
      assert.deepEqual(await rows("select id,reviewer_id from public.daily_reports"),[{id:1,reviewer_id:null}]);
      assert.deepEqual(await rows("select id from public.employee_daily_notes"),[]);
      assert.deepEqual(await rows("select id from public.employee_chat_reactions"),[]);
    });
  };
  await verifyLegacyActions();
  await db.query(foundation);
  await db.query(backfill);
  await db.query(links);
  const installed=await rows(`select count(*) filter(where conname like 'tenant_parent_link_%')::int as parents,
    count(*) filter(where conname like 'tenant_member_link_%')::int as members
    from pg_constraint where contype='f'`);
  assert.deepEqual(installed,[{parents:32,members:58}]);
  await verifyLegacyActions();

  const [{id:legacy}]=await rows("select id from public.companies where slug='fixture-legacy'");
  await assert.rejects(during(()=>db.query("update public.daily_reports set reviewer_id=$1",[outside])),{code:"23503"});
  await assert.rejects(during(()=>db.query("delete from public.company_memberships where company_id=$1 and user_id=$2",[legacy,worker])),{code:"23503"});
  console.log("Legacy reference action rehearsal: exact 90-link draft preserved representative SET NULL, CASCADE and restrictive operations including Auth-to-profile deletion; missing membership and removal with history refused.");
}finally{await db.end();}
