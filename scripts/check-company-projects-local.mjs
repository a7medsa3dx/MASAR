import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const { PGlite } = await import(process.env.TEAMHUB_PGLITE_MODULE
  ? pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href : "@electric-sql/pglite");
const db = new PGlite();
const q = async (sql,args=[]) => (await db.query(sql,args)).rows;
const draft = async (name) => db.exec(await readFile(new URL(
  "../supabase/drafts/" + name + ".sql.draft", import.meta.url), "utf8"));
const id = n => "00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,member,owner,outsider,alpha,beta,gamma,team,otherTeam,archive]=Array.from({length:11},(_,i)=>id(i+1));
const auth = (actor,claims={}) => q("select set_config('fixture.id',$1,false),set_config('fixture.claims',$2,false)",[actor??"",JSON.stringify(claims)]);
const list = (company,page=0) => q("select * from public.list_assigned_company_projects($1,$2)",[company,page]);
const assign = (company,project,user,role="member") => q("insert into public.company_project_memberships(company_id,project_id,user_id,project_role) values ($1,$2,$3,$4)",[company,project,user,role]);
const link = (company,project,teamID) => q("insert into public.company_project_teams values ($1,$2,$3)",[company,project,teamID]);

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('fixture.id',true),'')::uuid
    $$;
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('fixture.claims',true),'')::jsonb
    $$;
    create table public.profiles (
      id uuid primary key, active boolean not null, role text, employee_code text,
      full_name text, job_title text, created_at timestamptz default now()
    );
    create table public.company_settings(id boolean primary key, company_name text);
  `);
  await q("insert into public.profiles (id,active,role) values ($1,true,'member'),($2,true,'owner'),($3,true,'member')",[member,owner,outsider]);
  await q("insert into public.company_settings(id,company_name) values(true,'Fixture Legacy Workspace')");
  await draft("20261205_workspace_membership_foundation");
  await draft("20261207_company_teams_foundation");
  await draft("20261211_company_projects_foundation");
  await q("insert into public.companies (id,name,slug) values ($1,'North','north'),($2,'South','south')",[north,south]);
  await q("insert into public.company_memberships (company_id,user_id,role) values ($1,$3,'member'),($1,$4,'owner'),($2,$3,'member'),($2,$5,'member')",[north,south,member,owner,outsider]);
  await q("insert into public.company_teams (company_id,id,name) values ($1,$3,'North team'),($2,$4,'South team')",[north,south,team,otherTeam]);
  await q("insert into public.company_team_memberships (company_id,team_id,user_id,company_role,team_role) values ($1,$2,$3,'member','member')",[south,otherTeam,outsider]);
  await q("insert into public.company_projects (company_id,id,name,status) values ($1,$3,'Alpha','active'),($1,$4,'Beta','active'),($2,$5,'Alpha','active'),($1,$6,'Archived','archived')",[north,south,alpha,beta,gamma,archive]);
  await assert.rejects(q("insert into public.company_projects (company_id,name) values ($1,' alpha ')",[north]),{code:"23505"});

  for (const role of ["anon","authenticated","service_role"]) {
    assert.deepEqual(await q("select has_function_privilege($1,'public.list_assigned_company_projects(uuid,integer)','EXECUTE') as ok",[role]),[{ok:false}]);
    for(const table of ["company_projects","company_project_memberships","company_project_teams"]) {
      assert.deepEqual(await q("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as ok",[role,"public."+table]),[{ok:false}]);
    }
  }
  assert.deepEqual(await q("select relrowsecurity from pg_class where oid in ('public.company_projects'::regclass,'public.company_project_memberships'::regclass,'public.company_project_teams'::regclass)"),Array.from({length:3},()=>({relrowsecurity:true})));

  await assign(north,alpha,member,"lead");
  await assign(north,beta,member);
  await assign(north,archive,member);
  await assign(south,gamma,member);
  await assert.rejects(assign(north,alpha,member),{code:"23505"});
  await assert.rejects(assign(north,gamma,member),{code:"23503"});
  await assert.rejects(assign(north,alpha,outsider),{code:"23503"});
  await assert.rejects(assign(north,alpha,owner,"owner"),{code:"23514"});
  await link(north,alpha,team);
  await link(north,beta,team);
  await link(south,gamma,otherTeam);
  await assert.rejects(link(north,alpha,otherTeam),{code:"23503"});
  await assert.rejects(link(north,gamma,team),{code:"23503"});
  await assert.rejects(link(north,alpha,team),{code:"23505"});
  await auth(outsider);
  assert.deepEqual(await list(south),[]); // Connected team alone gives no rights.
  await auth(owner);
  assert.deepEqual(await list(north),[]); // Company-wide owner is not implicitly assigned.
  await auth(null);
  await assert.rejects(list(north),{code:"42501"});
  await auth(member,{is_anonymous:true});
  await assert.rejects(list(north),{code:"42501"});
  await auth(member);
  await assert.rejects(list(north,-1),{code:"22023"});
  assert.deepEqual(await list(north),[
    {project_id:alpha,name:"Alpha",project_role:"lead"},{project_id:beta,name:"Beta",project_role:"member"}
  ]);
  await q("update public.company_project_memberships set status='suspended' where company_id=$1 and project_id=$2",[north,alpha]);
  assert.deepEqual(await list(north),[{project_id:beta,name:"Beta",project_role:"member"}]);
  await q("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,member]);
  assert.deepEqual(await list(north),[]);
  assert.deepEqual(await list(south),[{project_id:gamma,name:"Alpha",project_role:"member"}]);
  await q("update public.companies set status='suspended' where id=$1",[south]);
  assert.deepEqual(await list(south),[]);
  await q("update public.companies set status='active' where id=$1",[south]);
  await q("update public.profiles set active=false where id=$1",[member]);
  assert.deepEqual(await list(south),[]);
  console.log("Projects: no API privileges, same-company references, multiple assignments, and exact active membership visibility passed.");
} finally {
  await db.close();
}
