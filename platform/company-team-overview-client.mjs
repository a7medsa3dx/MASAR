import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const PAGE_SIZE=30,MAX_PAGE=999;
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function loadCompanyTeamOverview({supabase,contextProvider,page=0}) {
  if (!Number.isInteger(page) || page<0 || page>MAX_PAGE) throw new Error("Invalid team page.");
  const scope=captureCompanyAdminScope(contextProvider), offset=page*PAGE_SIZE;
  const {data,error}=await supabase.from("company_team_overview")
    .select("company_id,id,name,description,member_count,has_leader")
    .eq("company_id",scope.companyId).order("name",{ascending:true})
    .order("id",{ascending:true}).range(offset,offset+PAGE_SIZE);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  const seen=new Set();
  if (!Array.isArray(data) || data.length>PAGE_SIZE+1 || data.some(row=>{
    if (row?.company_id!==scope.companyId || typeof row.id!=="string" || !UUID.test(row.id) || seen.has(row.id) ||
        typeof row.name!=="string" || !row.name.trim() ||
        (row.description!=null && typeof row.description!=="string") || typeof row.has_leader!=="boolean" ||
        (typeof row.member_count!=="number" && (typeof row.member_count!=="string" || !/^\d+$/.test(row.member_count))) ||
        !Number.isSafeInteger(Number(row.member_count)) || Number(row.member_count)<0) return true;
    seen.add(row.id);return false;
  })) throw new Error("Invalid company team response.");
  return {rows:data.slice(0,PAGE_SIZE),page,hasNext:data.length>PAGE_SIZE&&page<MAX_PAGE,isCurrent:scope.isCurrent};
}
