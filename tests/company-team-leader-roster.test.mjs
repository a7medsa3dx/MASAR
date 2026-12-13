import test from "node:test";
import assert from "node:assert/strict";
import {loadCompanyTeamLeaderAttendance,loadCompanyTeamLeaderMembers,loadCompanyTeamLeaderTeams} from "../platform/company-team-leader-roster-client.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,user,team,otherTeam,member]=[1,2,3,4,5,6].map(id);
function fixture(rows){
  let company=north,role="team_leader",signed=user,anonymous=false,accessToken="fixture",snap,late=()=>{};
  const reset=()=>{
    const active={ok:true,actor:{company_id:company,user_id:user,role},company:{id:company}};
    snap={authStatus:"authenticated",userId:user,company:{active},gate:{decision:"open_dashboard",allowed:true,companyId:company,role}};
  };
  reset();
  const calls=[];
  const provider={enabled:true,getSnapshot:()=>snap};
  const supabase={auth:{async getSession(){return {data:{session:{user:{id:signed,is_anonymous:anonymous},access_token:accessToken}}};}},
    async rpc(name,args){calls.push({name,args});late();return {data:rows};}};
  return {provider,supabase,teamId:team,calls,changeCompany(id){company=id;reset();},
    changeRole(value){role=value;reset();},signInAs(id){signed=id;},onLoad(fn){late=fn;},makeAnonymous(){anonymous=true;},refreshToken(){accessToken="replacement";}};
}
test("projects teams and members without accepting another role or forwarding a caller actor",async()=>{
  const a=fixture([{company_id:north,team_id:team,team_name:"North assigned",member_count:1,internal:"fixture incidental"}]);
  const list=await loadCompanyTeamLeaderTeams(a);
  assert.deepEqual(list.rows,[{id:team,name:"North assigned",memberCount:1}]);
  assert.deepEqual(a.calls,[{name:"list_company_team_leader_teams",args:{p_company_id:north,p_page:0}}]);
  a.changeRole("manager");assert.equal(list.isCurrent(),false);
  await assert.rejects(loadCompanyTeamLeaderTeams(a),/active team leader/);
  const b=fixture([{company_id:north,team_id:team,member_id:member,display_name:"Member"}]);
  assert.deepEqual((await loadCompanyTeamLeaderMembers(b)).rows,[{id:member,name:"Member"}]);
  assert.deepEqual(b.calls,[{name:"list_company_team_leader_members",args:{p_company_id:north,p_page:0,p_team_id:team}}]);
});
test("rejects a mismatched returned team and ignores late scope changes",async()=>{
  const x=fixture([{company_id:north,team_id:otherTeam,member_id:member,display_name:"Must not show"}]);
  await assert.rejects(loadCompanyTeamLeaderMembers(x),/does not match/);
  x.onLoad(()=>x.changeCompany(south));
  assert.equal(await loadCompanyTeamLeaderMembers(x),null);
});
test("requires a current nonanonymous session and rejects out-of-range pagination",async()=>{
  const x=fixture([]);x.signInAs(member);
  await assert.rejects(loadCompanyTeamLeaderTeams(x),/signed-in team leader/);
  x.signInAs(user);x.makeAnonymous();
  await assert.rejects(loadCompanyTeamLeaderTeams(x),/signed-in team leader/);
  await assert.rejects(loadCompanyTeamLeaderMembers({...x,page:200}),/Invalid team selection/);
  assert.deepEqual(x.calls,[]);
});


test("ignores roster responses after the same account changes session",async()=>{
  const x=fixture([{company_id:north,team_id:team,member_id:member,display_name:"Staff"}]);
  x.onLoad(()=>x.refreshToken());
  assert.equal(await loadCompanyTeamLeaderMembers(x),null);
});

test("leader attendance projects only exact date, team and internally consistent counts",async()=>{
  const workDate="2026-12-11";
  const counts={members:4,checked_in:1,on_break:1,checked_out:1,no_recorded_checkin:1};
  const data={company_id:north,team_id:team,work_date:workDate,...counts,employee_names:["not projected"]};
  const a=fixture(data),args={...a,workDate};
  assert.deepEqual((await loadCompanyTeamLeaderAttendance(args)).counts,counts);
  assert.deepEqual(a.calls,[{name:"read_company_team_leader_attendance_summary",
    args:{p_company_id:north,p_team_id:team,p_work_date:workDate}}]);
  await assert.rejects(loadCompanyTeamLeaderAttendance({...args,workDate:"2026-02-30"}),/valid work date/);
  data.checked_out=99;
  await assert.rejects(loadCompanyTeamLeaderAttendance(args),/confirm team attendance/);
  data.checked_out=1;data.work_date="2026-12-12";
  await assert.rejects(loadCompanyTeamLeaderAttendance(args),/confirm team attendance/);
  a.onLoad(()=>a.changeCompany(south));
  assert.equal(await loadCompanyTeamLeaderAttendance(args),null);
});
