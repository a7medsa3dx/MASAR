/** Disposable metadata checks for a future guarded attendance start. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const db=await createFixtureClient();
const sql=await readFile(new URL("../supabase/checks/company_attendance_start_schema_preflight.sql",import.meta.url),"utf8");
const read=async()=>{
  await db.query("begin read only");
  try{return (await db.query(sql)).rows[0];}finally{await db.query("rollback");}
};
try {
  await db.connect();
  assert.equal((await read()).scope_state,"attendance_table_missing");
  await db.query(`create table public.attendance (
    id bigint generated always as identity primary key, company_id uuid not null, employee_id uuid not null,
    work_date date not null,check_in timestamptz,check_out timestamptz,
    check_in_lat numeric,check_in_lon double precision,late_minutes integer,status text,attendance_type varchar(20),
    unique(employee_id,company_id,work_date));
    alter table public.attendance enable row level security;
    insert into public.attendance(company_id,employee_id,work_date,check_in,status,attendance_type)
      values('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002',
        '2026-12-01','2026-12-01T00:00:00Z','present','offsite');`);
  const rows=()=>db.query(`select id,work_date::text,check_in,check_out from public.attendance`).then(r=>r.rows);
  const original=await rows();
  const blocked=(await db.query(sql)).rows[0];
  assert.equal(blocked.scope_state,"read_only_required");assert.equal(blocked.missing_or_unexpected_columns,null);
  const good=await read();
  assert.equal(good.scope_state,"inventory_only");assert.equal(good.known_insert_shape_clear,true);
  assert.equal(good.writer_and_release_review_still_required,true);
  assert.equal(good.exact_company_employee_day_unique,true);assert.equal(good.exact_id_unique,true);
  assert.equal(good.authenticated_insert_privilege_requires_policy_review,false);
  await db.query(`create unique index legacy_identity_day on public.attendance(employee_id,work_date);
    grant insert (status) on public.attendance to authenticated;
    create function public.fixture_hook() returns trigger language plpgsql as $$begin return new; end$$;
    create trigger fixture_hook before insert on public.attendance for each row execute function public.fixture_hook();
    create rule fixture_insert_rule as on insert to public.attendance do also nothing;`);
  const drift=await read();
  assert.equal(drift.known_insert_shape_clear,false);
  assert.equal(drift.unscoped_employee_unique_indexes,1);assert.equal(drift.enabled_insert_hooks,1);
  assert.equal(drift.enabled_insert_rules,1);assert.equal(drift.authenticated_insert_privilege_requires_policy_review,true);
  await db.query(`alter table public.attendance drop constraint attendance_employee_id_company_id_work_date_key;
    create unique index only_open on public.attendance(company_id,employee_id,work_date) where check_out is null;
    alter table public.attendance alter column work_date drop not null,alter column late_minutes type text,
      add column unsupported text not null default 'fixture';
    alter table public.attendance alter column unsupported drop default;`);
  const wrong=await read();
  assert.equal(wrong.exact_company_employee_day_unique,false);assert.equal(wrong.known_insert_shape_clear,false);
  assert.deepEqual(wrong.missing_or_unexpected_columns,["late_minutes"]);
  assert.deepEqual(wrong.nullable_scope_key_columns,["work_date"]);
  assert.deepEqual(wrong.unprovided_required_columns,["unsupported"]);
  assert.deepEqual(await rows(),original);
  console.log("Attendance start schema preflight: typed columns, generated ID, exact full tenant key, insert hook/ACL drift, no attendance changes and no rollout permission.");
}finally{await db.end();}
