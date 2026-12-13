const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE=25;
const isId=value=>typeof value==="string"&&UUID.test(value);
const matches=(s,active,user)=>s?.authStatus==="authenticated"&&s.userId===user&&isId(user)&&
  s.company?.active===active&&active?.ok===true&&active.actor?.role==="team_leader"&&active.actor?.user_id===user&&
  isId(active.actor.company_id)&&active.company?.id===active.actor.company_id&&s.gate?.allowed===true&&
  s.gate.decision==="open_dashboard"&&s.gate.role==="team_leader"&&s.gate.companyId===active.company.id;
const nonempty=(value,max)=>typeof value==="string"&&value.trim().length>0&&[...value].length<=max;

function leaderRead({provider,supabase,current=()=>true}){
  const snapshot=provider?.getSnapshot?.(),active=snapshot?.company?.active,user=snapshot?.userId;
  if(provider?.enabled!==true||!matches(snapshot,active,user))throw new Error("Verify an active team leader workspace.");
  const company_id=active.company.id;
  const still=()=>provider.enabled===true&&current()&&matches(provider.getSnapshot(),active,user);
  async function session(){
    if(!still())return false;
    const {data,error}=await supabase.auth.getSession();
    if(!still())return false;
    const s=data?.session;
    if(error||s?.user?.id!==user||s.user.is_anonymous===true||typeof s.access_token!=="string"||!s.access_token.trim())
      throw new Error("Verify the signed-in team leader.");
    return s.access_token;
  }
  return {company_id,still,session};
}

async function load({provider,supabase,teamId=null,page=0,current=()=>true}){
  const teamList=teamId===null;
  if((!teamList&&!isId(teamId))||!Number.isInteger(page)||page<0||page>(teamList?99:199))
    throw new Error("Invalid team selection.");
  const {company_id,still,session}=leaderRead({provider,supabase,current});
  const pinnedTeam=teamList?null:teamId.toLowerCase();
  const token=await session();
  if(!token||!still())return null;
  const {data,error}=await supabase.rpc(teamList?"list_company_team_leader_teams":"list_company_team_leader_members",
    {p_company_id:company_id,p_page:page,...(teamList?{}:{p_team_id:pinnedTeam})});
  if(!still()||await session()!==token||!still())return null;
  if(error||!Array.isArray(data)||data.length>PAGE+1)throw new Error("Could not confirm the team roster.");
  const seen=new Set(),result=[];
  for(const row of data){
    if(row?.company_id!==company_id||!isId(row.team_id)||(!teamList&&row.team_id!==pinnedTeam))
      throw new Error("Team roster does not match the selected workspace.");
    const id=teamList?row.team_id:row.member_id;
    if(!isId(id)||seen.has(id.toLowerCase()))throw new Error("Invalid team roster row.");
    seen.add(id.toLowerCase());
    if(teamList){
      if(!nonempty(row.team_name,100)||!Number.isSafeInteger(row.member_count)||row.member_count<0)
        throw new Error("Invalid team summary.");
      result.push(Object.freeze({id,name:row.team_name,memberCount:row.member_count}));
    }else{
      if(row.display_name!==null&&!nonempty(row.display_name,120))throw new Error("Invalid team member.");
      result.push(Object.freeze({id,name:row.display_name}));
    }
  }
  return Object.freeze({companyId:company_id,teamId:pinnedTeam,rows:Object.freeze(result.slice(0,PAGE)),page,
    hasNext:result.length>PAGE&&page<(teamList?99:199),isCurrent:still});
}
export function loadCompanyTeamLeaderTeams(options){return load({...options,teamId:null});}
export function loadCompanyTeamLeaderMembers(options){
  if(!isId(options?.teamId))throw new Error("Select one assigned team.");
  return load(options);
}


export async function loadCompanyTeamLeaderAttendance({provider,supabase,teamId,workDate,current=()=>true}){
  if(!isId(teamId)||typeof workDate!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(workDate)||
     workDate<"2000-01-01"||workDate>"2100-12-31")throw Error("Choose a team and work date.");
  const date=new Date(workDate+"T00:00:00Z");
  if(!Number.isFinite(date.valueOf())||date.toISOString().slice(0,10)!==workDate)throw Error("Choose a valid work date.");
  const team=teamId.toLowerCase(),{company_id,still,session}=leaderRead({provider,supabase,current});
  const token=await session();
  if(!token||!still())return null;
  const {data,error}=await supabase.rpc("read_company_team_leader_attendance_summary",
    {p_company_id:company_id,p_team_id:team,p_work_date:workDate});
  if(!still()||await session()!==token||!still())return null;
  const fields=["members","checked_in","on_break","checked_out","no_recorded_checkin"];
  if(error||data?.company_id!==company_id||data.team_id!==team||data.work_date!==workDate||
    !fields.every(key=>Number.isSafeInteger(data[key])&&data[key]>=0)||
    fields.slice(1).reduce((sum,key)=>sum+data[key],0)!==data.members)throw Error("Could not confirm team attendance.");
  return {counts:Object.fromEntries(fields.map(key=>[key,data[key]])),isCurrent:still};
}
