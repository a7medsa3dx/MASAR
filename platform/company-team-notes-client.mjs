import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const LIMIT=20;

export async function loadCompanyTeamNotes({supabase,contextProvider}) {
  const scope=captureCompanyAdminScope(contextProvider);
  const userId=contextProvider.getSnapshot().userId;
  const readToken=async()=>{
    if(!scope.isCurrent())return null;
    const {data,error}=await supabase.auth.getSession();
    const session=data?.session;
    return !error&&scope.isCurrent()&&session?.user?.id===userId&&session.user.is_anonymous!==true&&
      typeof session.access_token==="string"&&session.access_token.trim()?session.access_token:null;
  };
  const token=await readToken();
  if(!token||!scope.isCurrent())return null;
  const {data,error}=await supabase.from("company_team_notes")
    .select("company_id,id,title,body,updated_at,employee_name")
    .eq("company_id",scope.companyId)
    .order("updated_at",{ascending:false}).order("id",{ascending:false}).limit(LIMIT);
  if (!scope.isCurrent() || await readToken()!==token || !scope.isCurrent()) return null;
  if (error) throw error;
  const ids=new Set();
  if (!Array.isArray(data) || data.length>LIMIT || data.some(row=>{
    if (row?.company_id!==scope.companyId || typeof row.id!=="string" || !row.id || ids.has(row.id) ||
        (row.title!=null && typeof row.title!=="string") || typeof row.body!=="string" || !row.body.trim() ||
        typeof row.updated_at!=="string" || !Number.isFinite(Date.parse(row.updated_at)) ||
        (row.employee_name!=null && typeof row.employee_name!=="string")) return true;
    ids.add(row.id);return false;
  })) throw new Error("Invalid company team notes response.");
  return {rows:data,isCurrent:scope.isCurrent};
}
