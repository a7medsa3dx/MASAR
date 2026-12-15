/** Company-scoped reconciliation counts; disposable native PostgreSQL only. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";
const db=await createFixtureClient();
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,legacy,owner,admin,member,lead,other]=[1,2,3,4,5,6,7,8].map(id);
const asOf="2026-11-30T10:00:00Z"; // Midnight Dec 1 in Kiritimati, Nov 30 in Los Angeles.
const signature="private.read_company_open_shift_review_summary(uuid,uuid,timestamptz)";
const run=(actor=owner,company=north,instant=asOf)=>
  db.query("select private.read_company_open_shift_review_summary($1,$2,$3) as result",[actor,company,instant]).then(r=>r.rows[0].result);
const expected=(company_id,work_date,earlier_open,unresolved_open,earlier_capped=false,unresolved_capped=false)=>
  ({company_id,work_date,earlier_open,unresolved_open,earlier_capped,unresolved_capped});
try {
  await db.connect();
  await db.query(`create schema private;
    create table public.companies(id uuid primary key,status text,slug text unique);
    create table public.company_workspace_settings(company_id uuid primary key,timezone text);
    create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
    create table public.attendance(id bigint generated always as identity primary key,company_id uuid,work_date date,
      check_in timestamptz,check_out timestamptz,notes text,check_in_lat numeric);
    insert into public.companies values ('${north}','active','fixture-north'),('${south}','active','fixture-south'),
      ('${legacy}','active','el-lithy-group');
    insert into public.company_workspace_settings values ('${north}','Pacific/Kiritimati'),('${south}','America/Los_Angeles'),('${legacy}','Africa/Cairo');
    insert into public.company_enabled_modules values ('${north}','attendance',true),('${south}','attendance',true),('${legacy}','attendance',true);
    insert into public.profiles values ('${owner}',true,'active'),('${admin}',true,'active'),('${member}',true,'active'),
      ('${lead}',true,'active'),('${other}',true,'active');
    insert into public.company_memberships values ('${north}','${owner}','owner','active'),('${north}','${admin}','admin','active'),
      ('${north}','${member}','member','active'),('${north}','${lead}','team_leader','active'),
      ('${south}','${other}','owner','active'),('${legacy}','${owner}','owner','active');
    insert into public.attendance(company_id,work_date,check_in,check_out,notes,check_in_lat) values
      ('${north}','2026-11-30','2026-11-30T09:59:00Z',null,'synthetic private',10),
      ('${north}',null,'2026-11-30T09:59:00Z',null,null,null),
      ('${north}','2026-12-01','2026-11-30T10:00:00Z',null,null,null),
      ('${north}','2026-11-30','2026-11-30T06:00:00Z','2026-11-30T08:00:00Z',null,null),
      ('${north}','2026-11-30','2026-11-30T10:01:00Z',null,null,null),
      ('${north}','2026-12-02','2026-11-30T09:59:00Z',null,null,null),
      ('${north}','infinity','2026-11-30T09:59:00Z',null,null,null),
      ('${north}','2026-11-30','infinity',null,null,null),
      ('${north}','2026-11-28',null,null,null,null),
      ('${south}','2026-11-29','2026-11-29T22:00:00Z',null,null,null);`);
  await db.query(await readFile(new URL("../supabase/drafts/20261213_company_open_shift_review_summary.sql.draft",import.meta.url),"utf8"));
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await db.query("select has_function_privilege($1,$2,'execute') allowed",[role,signature])).rows[0].allowed,false);
  const contents=()=>db.query("select * from public.attendance order by id").then(r=>r.rows);
  const before=await contents();
  await db.query("begin read only");
  try{
    assert.deepEqual(await run(),expected(north,"2026-12-01",1,5));
    assert.deepEqual(await run(admin),expected(north,"2026-12-01",1,5));
    assert.deepEqual(await run(other,south),expected(south,"2026-11-30",1,0));
  }finally{await db.query("rollback");}
  for(const [actor,company] of [[owner,south],[owner,legacy],[member,north],[lead,north],[other,north],[null,north]])
    await assert.rejects(run(actor,company),{code:"42501"});
  await assert.rejects(run(owner,north,"infinity"),{code:"22023"});
  await db.query("update public.company_enabled_modules set enabled=false where company_id=$1",[north]);
  await assert.rejects(run(),{code:"42501"});
  await db.query("update public.company_enabled_modules set enabled=true where company_id=$1",[north]);
  await db.query("update public.company_memberships set status='suspended' where user_id=$1",[admin]);
  await assert.rejects(run(admin),{code:"42501"});
  await db.query("update public.company_workspace_settings set timezone='PST' where company_id=$1",[north]);
  await assert.rejects(run(),{code:"PT409"});
  await db.query("update public.company_workspace_settings set timezone='Pacific/Kiritimati' where company_id=$1",[north]);
  assert.deepEqual(await contents(),before);
  await db.query(`insert into public.attendance(company_id,work_date,check_in)
    select $1,case when i<=505 then date '2026-11-29' else null end,'2026-11-29T05:00:00Z'
    from generate_series(1,1010) i`,[north]);
  assert.deepEqual(await run(),expected(north,"2026-12-01",500,500,true,true));
  assert.deepEqual(await run(other,south),expected(south,"2026-11-30",1,0));
  console.log("Open shift review summary: owner/admin exact company, earlier versus unresolved, bounded counts, legacy and revocation denied, no records or coordinates exposed or written.");
}finally{await db.end();}
