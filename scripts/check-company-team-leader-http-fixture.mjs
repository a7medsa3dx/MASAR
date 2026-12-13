/** Read-only leader roster with signed fixture identities and exact team schema. */
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {loadCompanyTeamLeaderMembers,loadCompanyTeamLeaderTeams} from "../platform/company-team-leader-roster-client.mjs";
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const attendanceRpc="read_company_team_leader_attendance_summary";
const teamRpc="list_company_team_leader_teams",memberRpc="list_company_team_leader_members";
export async function prepareTeamLeaderHttp(db){
  await db.query(`alter table public.company_memberships add unique(company_id,user_id,role);
    create or replace function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;`);
  for(const name of ["20261207_company_teams_foundation","20261207_company_teams_rls","20261211_company_team_leader_roster","20261213_company_team_leader_attendance_summary"])
    await db.query(await draft(name));
  for(const signature of [teamRpc+"(uuid,integer)",memberRpc+"(uuid,uuid,integer)",attendanceRpc+"(uuid,uuid,date)"]){
    assert.equal((await db.query("select has_function_privilege('authenticated',$1,'execute') allowed",["public."+signature])).rows[0].allowed,false);
    await db.query(`grant execute on function public.${signature} to authenticated`); // Fixture only.
  }
}

export async function checkTeamLeaderHttp({db,restOrigin,sdkModule,north,south,sessions}){
  const {createClient}=await import(pathToFileURL(sdkModule));
  const [employee,peer,lead,owner]=sessions,[assigned,unassigned,archived,other]=Array.from({length:4},()=>randomUUID());
  await db.query("update public.company_memberships set role='team_leader' where company_id=$1 and user_id=$2",[north,lead.userId]);
  await db.query("insert into public.company_memberships(company_id,user_id,role,status) values($1,$2,'member','active')",[north,peer.userId]);
  await db.query("update public.company_memberships set display_name='Assigned staff' where company_id=$1 and user_id=$2",[north,employee.userId]);
  for(const row of [[assigned,north,"Assigned","active"],[unassigned,north,"Unassigned","active"],
    [archived,north,"Archived","archived"],[other,south,"Other company","active"]])
    await db.query("insert into public.company_teams(id,company_id,name,status) values($1,$2,$3,$4)",row);
  for(const row of [[north,assigned,lead.userId,"team_leader"],[north,archived,lead.userId,"team_leader"],
    [north,assigned,employee.userId,"member"],[north,unassigned,peer.userId,"member"],[south,other,peer.userId,"member"]])
    await db.query(`insert into public.company_team_memberships(company_id,team_id,user_id,company_role,team_role)
      values($1,$2,$3,$4,$4)`,row);

  const sdk=actor=>createClient(restOrigin,"fixture-anon-not-a-real-key",{
    accessToken:async()=>actor.token,global:{fetch:(input,init)=>{
      const route=new URL(input);
      if(route.origin!==restOrigin||![teamRpc,memberRpc,attendanceRpc].some(name=>route.pathname==="/rest/v1/rpc/"+name))
        throw Error("Unexpected non-fixture roster route");
      return fetch(restOrigin+route.pathname.slice(8)+route.search,{...init,redirect:"error",signal:AbortSignal.timeout(2500)});
    }},
  });
  const readClient=sdk(lead);
  const scope={authStatus:"authenticated",userId:lead.userId,
    company:{active:{ok:true,actor:{role:"team_leader",user_id:lead.userId,company_id:north},company:{id:north}}},
    gate:{allowed:true,decision:"open_dashboard",role:"team_leader",companyId:north}};
  const args={provider:{enabled:true,getSnapshot:()=>scope},supabase:{
    auth:{getSession:async()=>({data:{session:{user:{id:lead.userId},access_token:lead.token}}})},
    rpc:readClient.rpc.bind(readClient),
  }};
  const list=()=>loadCompanyTeamLeaderTeams(args);
  const roster=teamId=>loadCompanyTeamLeaderMembers({...args,teamId});
  assert.deepEqual((await list()).rows,[{id:assigned,name:"Assigned",memberCount:1}]);
  assert.deepEqual((await roster(assigned)).rows,[{id:employee.userId,name:"Assigned staff"}]);
  for(const team of [unassigned,archived,other])await assert.rejects(roster(team));
  assert.equal((await readClient.rpc(teamRpc,{p_company_id:south,p_page:0})).status,403);
  for(const actor of [employee,owner])assert.equal((await sdk(actor).rpc(teamRpc,{p_company_id:north,p_page:0})).status,403);
  // No attendance module row initially: roster remains available, summary does not.
  const day="2026-10-19";
  const attendanceArgs={p_company_id:north,p_team_id:assigned,p_work_date:day};
  const work=(c=readClient,args=attendanceArgs)=>c.rpc(attendanceRpc,args);
  assert.equal((await work()).status,403);
  await db.query("insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by) values($1,'attendance',true,$2)",
    [north,lead.userId]);
  const expected={company_id:north,team_id:assigned,work_date:day,members:1,checked_in:0,on_break:0,checked_out:0,no_recorded_checkin:0};
  assert.deepEqual((await work()).data,{...expected,no_recorded_checkin:1});
  const fixtureRows=(await db.query(`insert into public.attendance(company_id,employee_id,work_date,check_in,check_in_lat)
    values($1,$3,$5,'2026-10-19T06:00:00Z',12.34),($1,$4,$5,'2026-10-19T06:00:00Z',null),
      ($2,$4,$5,'2026-10-19T06:00:00Z',null) returning id`,[north,south,employee.userId,peer.userId,day])).rows;
  assert.deepEqual((await work()).data,{...expected,checked_in:1});
  await db.query("update public.attendance set break_start='2026-10-19T07:00:00Z' where id=$1",[fixtureRows[0].id]);
  assert.deepEqual((await work()).data,{...expected,on_break:1});
  await db.query("update public.attendance set break_end='2026-10-19T07:30:00Z' where id=$1",[fixtureRows[0].id]);
  assert.deepEqual((await work()).data,{...expected,checked_in:1});
  await db.query("update public.attendance set check_out='2026-10-19T08:00:00Z' where id=$1",[fixtureRows[0].id]);
  assert.deepEqual((await work()).data,{...expected,checked_out:1});
  const nextDay="2026-10-20";
  assert.deepEqual((await work(readClient,{...attendanceArgs,p_work_date:nextDay})).data,
    {...expected,work_date:nextDay,no_recorded_checkin:1});
  await db.query("update public.company_enabled_modules set enabled=false where company_id=$1 and module_key='attendance'",[north]);
  assert.equal((await work()).status,403);
  await db.query("update public.company_enabled_modules set enabled=true where company_id=$1 and module_key='attendance'",[north]);
  for(const actor of [employee,owner])assert.equal((await work(sdk(actor))).status,403);
  for(const team of [unassigned,archived,other])assert.equal((await work(readClient,{...attendanceArgs,p_team_id:team})).status,403);
  assert.equal((await work(readClient,{...attendanceArgs,p_company_id:south})).status,403);
  assert.equal((await work(readClient,{...attendanceArgs,p_work_date:null})).status,400);
  await db.query("update public.company_team_memberships set status='suspended' where company_id=$1 and team_id=$2 and user_id=$3",
    [north,assigned,employee.userId]);
  assert.deepEqual((await work()).data,{...expected,members:0});
  assert.deepEqual((await roster(assigned)).rows,[]);
  assert.equal((await list()).rows[0].memberCount,0);
  await db.query("update public.company_team_memberships set status='suspended' where company_id=$1 and team_id=$2 and user_id=$3",
    [north,assigned,lead.userId]);
  await assert.rejects(roster(assigned));
  assert.equal((await work()).status,403);
  assert.deepEqual((await list()).rows,[]);
  await db.query("update public.company_memberships set status='inactive' where company_id=$1 and user_id=$2",[north,lead.userId]);
  await assert.rejects(list());
  assert.equal((await work()).status,403);
  await db.query("delete from public.attendance where id=any($1)",[fixtureRows.map(row=>row.id)]);
  await db.query("delete from public.company_enabled_modules where company_id=$1 and module_key='attendance'",[north]);
  console.log("Team leader daily attendance: exact team aggregate only, separate work date, Attendance switch and revocation checked.");
  // Restore fixture actors before independent attendance checks continue.
  await db.query("delete from public.company_teams where id=any($1)",[[assigned,unassigned,archived,other]]);
  await db.query("delete from public.company_memberships where company_id=$1 and user_id=$2",[north,peer.userId]);
  await db.query("update public.company_memberships set role='owner',status='active' where company_id=$1 and user_id=$2",[north,lead.userId]);
  await db.query("update public.company_memberships set display_name=null where company_id=$1 and user_id=$2",[north,employee.userId]);
  console.log("Actual Auth/SDK leader roster: assigned active team only, no other company, live team and workspace revocation.");
}
