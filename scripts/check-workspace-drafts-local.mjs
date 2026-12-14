/**
 * Run the real workspace foundation and RLS drafts against synthetic data in
 * in-memory PostgreSQL. This covers these two drafts only, not Supabase Auth,
 * API, the operational backfill or deployment staging.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const moduleName = process.env.TEAMHUB_PGLITE_MODULE
  ? pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href
  : '@electric-sql/pglite';
const { PGlite } = await import(moduleName);
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [owner, member, suspended, outsider, southOwner] = [1, 2, 3, 4, 5].map(id);
const south = id(90);
const independent = id(6);
const draft = name =>
  readFile(new URL(`../supabase/drafts/${name}.sql.draft`, import.meta.url), 'utf8');

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema auth;
    create schema private;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select jsonb_build_object('is_anonymous',current_setting('fixture.anonymous',true)='true') $$;
    grant usage on schema auth to anon, authenticated;
    create table public.company_settings (id boolean primary key, company_name text);
    create table public.profiles (
      id uuid primary key, role text not null, active boolean not null,
      employee_code text, full_name text, job_title text,
      created_at timestamptz not null default now()
    );
    insert into public.company_settings values (true, 'Example North');
    insert into public.profiles (id, role, active, employee_code) values
      ('${owner}', 'owner', true, 'OWNER'),
      ('${member}', 'employee', true, 'SAME-CODE'),
      ('${suspended}', 'employee', false, 'INACTIVE'),
      ('${independent}', 'employee', true, null);
  `);
  await db.exec(await draft('20261205_workspace_membership_foundation'));
  const result = await db.query("select id, created_by from public.companies where slug = 'example-north'");
  assert.equal(result.rows.length, 1);
  const [{ id: north, created_by }] = result.rows;
  assert.equal(created_by, owner);
  assert.deepEqual((await db.query(`
    select p.id, p.account_status, m.role, m.status
    from public.profiles p join public.company_memberships m on m.user_id = p.id
    order by p.id
  `)).rows, [
    { id: owner, account_status: 'active', role: 'owner', status: 'active' },
    { id: member, account_status: 'active', role: 'member', status: 'active' },
    { id: suspended, account_status: 'suspended', role: 'member', status: 'active' },
  ]);

  assert.equal((await db.query('select count(*)::int as n from public.company_memberships where user_id=$1',[independent])).rows[0].n,0);

  // Minimal test substitute for the table provided by the operational backfill.
  await db.exec(`
    create table public.company_workspace_settings (company_id uuid primary key);
    alter table public.company_workspace_settings enable row level security;
    insert into public.profiles (id, role, active) values
      ('${outsider}', 'employee', true), ('${southOwner}', 'owner', true);
    insert into public.companies (id, name, slug, created_by)
      values ('${south}', 'Example South', 'example-south', '${southOwner}');
    insert into public.company_memberships (company_id, user_id, role, employee_code)
      values ('${south}', '${southOwner}', 'owner', 'same-code');
    insert into public.company_workspace_settings values ('${north}'), ('${south}');
  `);
  await db.exec(await draft('20261205_workspace_membership_rls'));

  async function readAs(user) {
    await db.exec(`set role authenticated; set "request.jwt.claim.sub" to '${user}'`);
    try {
      const companies = await db.query('select slug from public.companies order by slug');
      const members = await db.query('select user_id from public.company_memberships order by user_id');
      const settings = await db.query('select company_id from public.company_workspace_settings order by company_id');
      return [companies.rows.map(r => r.slug), members.rows.map(r => r.user_id), settings.rows.map(r => r.company_id)];
    } finally {
      await db.exec('reset role; reset "request.jwt.claim.sub"');
    }
  }

  assert.deepEqual(await readAs(owner), [['example-north'], [owner, member, suspended], [north]]);
  assert.deepEqual(await readAs(member), [['example-north'], [member], [north]]);
  assert.deepEqual(await readAs(southOwner), [['example-south'], [southOwner], [south]]);
  assert.deepEqual(await readAs(suspended), [[], [], []]);
  assert.deepEqual(await readAs(outsider), [[], [], []]);
  assert.deepEqual(await readAs(independent), [[], [], []]);
  await db.query("update public.profiles set account_status='active' where id=$1",[suspended]);
  assert.deepEqual(await readAs(suspended), [[], [], []]);
  await db.query("update public.profiles set account_status='suspended' where id=$1",[suspended]);
  console.log('Independent pre-backfill identity and inactive legacy account with active global status denied.');
  const [northTeam,southTeam,archivedTeam,emptyTeam,leader,southMember,leftMember]=[101,102,103,104,105,106,107].map(id);
  await db.exec(await draft('20261207_company_teams_foundation'));
  await db.exec(await draft('20261207_company_teams_rls'));
  await db.exec(await draft('20261211_company_team_overview'));
  await db.exec(`
    insert into public.profiles (id,role,active) values ('${leader}','employee',true),
      ('${southMember}','employee',true),('${leftMember}','employee',true);
    insert into public.company_memberships (company_id,user_id,role,status) values
      ('${north}','${leader}','team_leader','active'),('${north}','${leftMember}','member','suspended'),
      ('${south}','${southMember}','member','active');
    insert into public.company_teams (id,company_id,name,status) values
      ('${northTeam}','${north}','North team','active'),('${southTeam}','${south}','South team','active'),
      ('${archivedTeam}','${north}','Archived team','archived'),('${emptyTeam}','${north}','Empty team','active');
    insert into public.company_team_memberships (company_id,team_id,user_id,company_role,team_role,status) values
      ('${north}','${northTeam}','${member}','member','member','active'),
      ('${north}','${northTeam}','${leader}','team_leader','team_leader','active'),
      ('${north}','${northTeam}','${suspended}','member','member','active'),
      ('${north}','${northTeam}','${leftMember}','member','member','active'),
      ('${south}','${southTeam}','${southMember}','member','member','active');
    grant select on public.profiles to authenticated;
  `);
  async function teamOverviewAs(user,role='authenticated'){
    await db.exec(`set role ${role}`);
    try {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user??'']);
      return (await db.query('select name,member_count::int as members,has_leader from company_team_overview order by name')).rows;
    } finally { await db.exec('reset role; reset "request.jwt.claim.sub"'); }
  }
  assert.deepEqual(await teamOverviewAs(owner),[
    {name:'Empty team',members:0,has_leader:false},{name:'North team',members:1,has_leader:true}]);
  assert.deepEqual(await teamOverviewAs(southOwner),[{name:'South team',members:1,has_leader:false}]);
  await db.exec(`update public.company_memberships set role='admin' where company_id='${south}' and user_id='${southOwner}'`);
  assert.deepEqual(await teamOverviewAs(southOwner),[{name:'South team',members:1,has_leader:false}]);
  assert.deepEqual(await teamOverviewAs(leader),[]);
  assert.deepEqual(await teamOverviewAs(member),[]);
  assert.deepEqual(await teamOverviewAs(outsider),[]);
  await assert.rejects(teamOverviewAs(null,'anon'),{code:'42501'});
  console.log('Team overview passed: active teams, assignment counts, roles and two-company isolation.');
  const extraTeam=id(109);
  await db.exec(`
    update public.company_memberships set display_name='North only' where company_id='${north}' and user_id='${member}';
    insert into public.company_memberships(company_id,user_id,role,status) values ('${south}','${leader}','team_leader','active');
    insert into public.company_teams(id,company_id,name,status) values ('${extraTeam}','${north}','Also assigned','active');
    insert into public.company_team_memberships (company_id,team_id,user_id,company_role,team_role,status) values
      ('${north}','${extraTeam}','${leader}','team_leader','team_leader','active'),
      ('${north}','${archivedTeam}','${leader}','team_leader','team_leader','active');
  `);
  const leadDraft=await draft("20261211_company_team_leader_roster");
  await db.exec(leadDraft);await db.exec(leadDraft);
  const signatures=["public.list_company_team_leader_teams(uuid,integer)","public.list_company_team_leader_members(uuid,uuid,integer)"];
  for(const role of ["anon","authenticated","service_role"])for(const sig of [...signatures,"private.active_company_team_leader(uuid)"]){
    const {rows:[{allowed}]}=await db.query("select has_function_privilege($1,$2,'execute') as allowed",[role,sig]);
    assert.equal(allowed,false);
  }
  await db.exec(`grant execute on function ${signatures.join(",")} to authenticated`); // Local fixture only.
  async function leadRead({actor=leader,company=north,team=null,page=0,anonymous=false}={}){
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('fixture.anonymous',$2,false)",[actor??"",String(anonymous)]);
    await db.exec("set role authenticated");
    try{
      return (await (team?db.query("select * from public.list_company_team_leader_members($1,$2,$3)",[company,team,page]):
        db.query("select company_id,team_id,team_name,member_count::int as member_count from public.list_company_team_leader_teams($1,$2)",[company,page]))).rows;
    }finally{await db.exec("reset role; reset \"request.jwt.claim.sub\"");}
  }
  assert.deepEqual(await leadRead(),[
    {company_id:north,team_id:extraTeam,team_name:"Also assigned",member_count:0},
    {company_id:north,team_id:northTeam,team_name:"North team",member_count:1},
  ]);
  assert.deepEqual(await leadRead({team:northTeam}),[{company_id:north,team_id:northTeam,member_id:member,display_name:"North only"}]);
  assert.deepEqual(await leadRead({team:extraTeam}),[]);
  assert.deepEqual(await leadRead({company:south}),[]); // Role without an explicit team assignment is insufficient.
  for(const team of [archivedTeam,emptyTeam,southTeam])await assert.rejects(leadRead({team}),{code:"42501"});
  await assert.rejects(leadRead({company:south,team:southTeam}),{code:"42501"});
  for(const actor of [owner,member,outsider,null])await assert.rejects(leadRead({actor}),{code:"42501"});
  await assert.rejects(leadRead({anonymous:true}),{code:"42501"});
  await assert.rejects(leadRead({page:100}),{code:"22023"});
  await db.query("update company_team_memberships set status='suspended' where user_id=$1 and team_id=$2",[leader,northTeam]);
  assert.deepEqual(await leadRead(),[{company_id:north,team_id:extraTeam,team_name:"Also assigned",member_count:0}]);
  await assert.rejects(leadRead({team:northTeam}),{code:"42501"});
  await db.query("update company_memberships set status='suspended' where user_id=$1 and company_id=$2",[leader,north]);
  await assert.rejects(leadRead(),{code:"42501"});
  console.log("Team lead roster: only assigned active teams and members, cross-company and same-company unassigned denied, no private user fields.");
  await db.exec(`update public.company_memberships set status = 'suspended' where user_id = '${member}'`);
  assert.deepEqual(await readAs(member), [[], [], []]);
  console.log('Workspace SQL smoke passed: backfill, two-company RLS, and membership states.');
} finally {
  await db.close();
}
