import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {supportsSameDayAttendanceSchedule} from "../supabase/functions/_shared/same-day-attendance-schedule.mjs";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const db=await createFixtureClient();
const [first,other,legacy,worker,inactive]=[1,2,3,4,5].map(n=>"00000000-0000-4000-8000-00000000000"+n);
const asOf="2026-12-13T02:00:00.000Z";
const sql=await readFile(new URL("../supabase/checks/company_attendance_calendar_preflight.sql",import.meta.url),"utf8");
const check=async(company=first,zone="America/New_York",instant=asOf)=>{
  const rows=(await db.query(sql,[company,zone,instant])).rows;
  assert.equal(rows.length,1);
  return rows[0];
};
await db.connect();
try {
  await db.query(`
    create table companies(id uuid primary key,slug text,status text);
    create table company_workspace_settings(company_id uuid primary key,timezone text,work_start time,work_end time);
    create table employee_work_schedules(company_id uuid,employee_id uuid,active boolean,work_start time,work_end time);
    create table company_memberships(company_id uuid,user_id uuid,status text,role text);
    create table profiles(id uuid primary key,active boolean,account_status text);
    create table attendance(company_id uuid,work_date date,check_in timestamptz,check_out timestamptz);
    insert into companies values ('${first}','north','active'),('${other}','south','active'),('${legacy}','el-lithy-group','active');
    insert into company_workspace_settings values
      ('${first}','America/New_York','09:00','17:00'),
      ('${other}','UTC','00:00','24:00'),
      ('${legacy}','Africa/Cairo','09:00','17:00');
    insert into profiles values ('${worker}',true,'active'),('${inactive}',false,'active');
    insert into company_memberships values
      ('${first}','${worker}','active','member'),('${first}','${inactive}','active','member'),
      ('${other}','${worker}','active','member');
    insert into employee_work_schedules values
      ('${other}','${worker}',true,'22:00','06:00'),
      ('${first}','${inactive}',true,'22:00','06:00');
    insert into attendance values
      ('${first}','2026-12-11','2026-12-11T16:00Z',null),
      ('${first}','2026-12-12','2026-12-13T01:00Z',null),
      ('${first}','2026-12-10','2026-12-10T16:00Z','2026-12-10T20:00Z'),
      ('${first}',null,'2026-12-13T01:10Z',null),
      ('${other}','2026-12-12','2026-12-12T13:00Z',null);
    alter table attendance enable row level security;
    grant select on companies,company_workspace_settings,employee_work_schedules,company_memberships,profiles,attendance to authenticated;
  `);
  await db.query("begin read only");
  try {
    const firstRead=await check();
    assert.deepEqual(Object.keys(firstRead).sort(),["scope_state","work_date","unsupported_default",
      "duplicate_schedule_employees","unsupported_override_employees","earlier_open_shifts","same_day_open_shifts",
      "unresolved_open_dates","snapshot_clear","release_review_still_required"].sort());
    assert.equal(firstRead.earlier_open_shifts,1);
    assert.equal(firstRead.same_day_open_shifts,1);
    assert.equal(firstRead.unresolved_open_dates,1);
    assert.equal(firstRead.unsupported_override_employees,0);
    assert.equal(firstRead.snapshot_clear,false);
    for(const [c,z,ts,state] of [[other,"America/New_York",asOf,"timezone_unverified"],
      [legacy,"Africa/Cairo",asOf,"legacy_company_excluded"],[null,"UTC",asOf,"company_unavailable"],
      [first,"America/New_York","infinity","invalid_cutover_instant"]]){
      const denied=await check(c,z,ts);
      assert.equal(denied.scope_state,state);
      assert.equal(denied.earlier_open_shifts,null);
      assert.equal(denied.snapshot_clear,false);
    }
    assert.equal((await check(other,"UTC")).unsupported_override_employees,1);
    await db.query("set local role authenticated");
    assert.equal((await check()).scope_state,"insufficient_visibility");
  } finally {await db.query("rollback");}
  await db.query("update attendance set check_out=$2 where company_id=$1 and check_out is null",[first,asOf]);
  const good=await check();
  assert.equal(good.snapshot_clear,true);
  assert.equal(good.release_review_still_required,true);
  for(const [start,end] of [["00:00","24:00"],["21:00","06:00"],["09:00","09:00:30"],["24:00","24:00"]]){
    await db.query("update company_workspace_settings set work_start=$2,work_end=$3 where company_id=$1",[first,start,end]);
    assert.equal((await check()).unsupported_default,!supportsSameDayAttendanceSchedule(start,end));
  }
  await db.query("update company_workspace_settings set work_start='09:00',work_end='17:00' where company_id=$1",[first]);
  await db.query("insert into employee_work_schedules values ($1,$2,true,null,'06:00'),($1,$2,false,'08:00','17:00')",[first,worker]);
  const drift=await check();
  assert.equal(drift.unsupported_override_employees,1);
  assert.equal(drift.duplicate_schedule_employees,1);
  assert.equal(drift.snapshot_clear,false);
  console.log("Read-only attendance cutover snapshot: exact company/zone, prior and current open dates, effective schedule drift, RLS visibility, legacy exclusion; no employee details.");
} finally {await db.end();}
