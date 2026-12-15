import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const db=await createFixtureClient(),otherDB=await createFixtureClient();
const [north,south,legacy,employee,owner,otherEmployee,request,badRequest,publicNote,legacyNote]=
  Array.from({length:10},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const sql="select private.create_company_employee_private_note($1,$2,$3,$4,$5) as result";
const write=(connection=db,actor=employee,company=north,id=request,title=" Seed ",body=" Private note ")=>
  connection.query(sql,[actor,company,id,title,body]).then(r=>r.rows[0].result);
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
await db.connect();
await otherDB.connect();
try{
  await db.query(`
    create schema auth; create schema private;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
    grant usage on schema auth,private to authenticated;
    create table public.companies(id uuid primary key,slug text,status text);
    create table public.profiles(id uuid primary key,active boolean,account_status text,full_name text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,display_name text);
    create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
    create table public.employee_daily_notes(id uuid primary key,company_id uuid not null,employee_id uuid not null,
      kind text not null,title text,body text not null,is_shared boolean,share_all boolean,share_scope text,
      due_at timestamptz,is_completed boolean,created_at timestamptz not null,updated_at timestamptz);
    alter table public.employee_daily_notes enable row level security;
    grant select on companies,profiles,company_memberships,employee_daily_notes to authenticated;
    -- Deliberately broad manager read, to prove the real restrictive guard,
    -- not just a fixture that already hides every private item.
    create policy fixture_all_company_rows on public.employee_daily_notes for select to authenticated using(true);
    insert into public.companies values ('${north}','north','active'),('${south}','south','active'),('${legacy}','el-lithy-group','active');
    insert into public.profiles values ('${employee}',true,'active','Employee'),('${owner}',true,'active','Owner'),('${otherEmployee}',true,'active','Other');
    insert into public.company_memberships values ('${north}','${employee}','member','active','Employee'),('${north}','${owner}','owner','active','Owner'),
      ('${south}','${employee}','member','active','Employee'),('${south}','${otherEmployee}','member','active','Other'),
      ('${legacy}','${employee}','member','active','Employee'),('${legacy}','${owner}','owner','active','Owner');
    insert into public.company_enabled_modules values ('${north}','tasks',true),('${legacy}','tasks',true),('${south}','reports',true);
    insert into public.employee_daily_notes values
      ('${publicNote}','${north}','${employee}','note','','Visible',false,true,'all',null,false,now(),now()),
      ('${legacyNote}','${legacy}','${employee}','note','','Legacy fixture',false,false,'none',null,false,now(),now());
  `);
  const rls=await draft("20261205_workspace_membership_rls");
  await db.query(rls.slice(rls.indexOf("create or replace function private.has_active_company_membership"),rls.indexOf("drop policy if exists companies_select_active_members")));
  const guards=await draft("20261206_operational_tenant_rls_guards");
  await db.query(guards.match(/create policy tenant_guard_employee_daily_notes\b[\s\S]*?;/)[0]);
  await db.query(await draft("20261211_company_team_notes"));
  await db.query(await draft("20261213_company_employee_private_note_create"));
  const fn="private.create_company_employee_private_note(uuid,uuid,uuid,text,text)";
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await db.query("select has_function_privilege($1,$2,'execute') as ok",[role,fn])).rows[0].ok,false);
  await assert.rejects(write(db,owner),{code:"42501"});
  await assert.rejects(write(db,employee,south),{code:"42501"});
  await assert.rejects(write(db,employee,legacy),{code:"42501"});
  await assert.rejects(write(db,employee,north,badRequest,"Title","  "),{code:"22023"});
  await assert.rejects(write(db,employee,north,badRequest,"x".repeat(141),"Valid"),{code:"22023"});
  await db.query(`create function public.block_fixture_private_note() returns trigger language plpgsql as $$
    begin raise exception 'Unreviewed hook must not run'; end $$;
    create trigger fixture_unreviewed_note before insert on public.employee_daily_notes for each row
    execute function public.block_fixture_private_note();`);
  await assert.rejects(write(),{code:"PT409",message:"Company notebook schema requires review"});
  await db.query("alter table public.employee_daily_notes disable trigger fixture_unreviewed_note");
  const receipt={company_id:north,note_id:request,visibility:"private"};
  assert.deepEqual(await Promise.all([write(),write(otherDB)]),[receipt,receipt]);
  assert.equal((await db.query("select count(*)::int as n from public.employee_daily_notes where id=$1",[request])).rows[0].n,1);
  await assert.rejects(write(db,employee,north,request," Seed ","Changed private text"),{code:"PT409"});
  await db.query("update public.company_enabled_modules set module_key='tasks' where company_id=$1",[south]);
  await assert.rejects(write(db,employee,south),{code:"PT409"});
  await assert.rejects(write(db,otherEmployee,south),{code:"PT409"});
  const read=async(actor)=>{
    await db.query("select set_config('fixture.actor',$1,false)",[actor]);
    await db.query("set role authenticated");
    try{
      const own=(await db.query("select id from public.employee_daily_notes order by id")).rows.map(r=>r.id);
      const team=(await db.query("select id from public.company_team_notes order by id")).rows.map(r=>r.id);
      return {own,team};
    }finally{await db.query("reset role");}
  };
  assert.deepEqual(await read(employee),{own:[request,publicNote,legacyNote],team:[]});
  assert.deepEqual(await read(owner),{own:[publicNote,legacyNote],team:[publicNote]});
  assert.deepEqual(await read(otherEmployee),{own:[],team:[]});
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,employee]);
  await assert.rejects(write(),{code:"42501"}); // Even an identical replay must be authorized now.
  console.log("Private note creation: exact retry creates one row, employee-only read even under broad manager policy, tenant/module/legacy denials and unreviewed hook refusal.");
}finally{
  await otherDB.end();
  await db.end();
}
