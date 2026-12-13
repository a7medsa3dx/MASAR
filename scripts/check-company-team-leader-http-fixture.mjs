/** Read-only leader roster with signed fixture identities and exact team schema. */
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {loadCompanyTeamLeaderMembers,loadCompanyTeamLeaderTeams} from "../platform/company-team-leader-roster-client.mjs";
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const teamRpc="list_company_team_leader_teams",memberRpc="list_company_team_leader_members";
export async function prepareTeamLeaderHttp(db){
  await db.query(`alter table public.company_memberships add unique(company_id,user_id,role);
    create or replace function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;`);
  for(const name of ["20261207_company_teams_foundation","20261207_company_teams_rls","20261211_company_team_leader_roster"])
    await db.query(await draft(name));
  for(const signature of [teamRpc+"(uuid,integer)",memberRpc+"(uuid,uuid,integer)"]){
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
      if(route.origin!==restOrigin||![teamRpc,memberRpc].some(name=>route.pathname==="/rest/v1/rpc/"+name))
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
  await db.query("update public.company_team_memberships set status='suspended' where company_id=$1 and team_id=$2 and user_id=$3",
    [north,assigned,employee.userId]);
  assert.deepEqual((await roster(assigned)).rows,[]);
  assert.equal((await list()).rows[0].memberCount,0);
  await db.query("update public.company_team_memberships set status='suspended' where company_id=$1 and team_id=$2 and user_id=$3",
    [north,assigned,lead.userId]);
  await assert.rejects(roster(assigned));
  assert.deepEqual((await list()).rows,[]);
  await db.query("update public.company_memberships set status='inactive' where company_id=$1 and user_id=$2",[north,lead.userId]);
  await assert.rejects(list());
  // Restore fixture actors before independent attendance checks continue.
  await db.query("delete from public.company_teams where id=any($1)",[[assigned,unassigned,archived,other]]);
  await db.query("delete from public.company_memberships where company_id=$1 and user_id=$2",[north,peer.userId]);
  await db.query("update public.company_memberships set role='owner',status='active' where company_id=$1 and user_id=$2",[north,lead.userId]);
  await db.query("update public.company_memberships set display_name=null where company_id=$1 and user_id=$2",[north,employee.userId]);
  console.log("Actual Auth/SDK leader roster: assigned active team only, no other company, live team and workspace revocation.");
}
