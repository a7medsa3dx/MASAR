import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const PAGE_SIZE = 40;
const MAX_PAGE = 999;
const categories = ["open","closed","archived"];
const date = /^\d{4}-\d{2}-\d{2}$/;

export async function loadCompanyCampaigns({supabase,contextProvider,category="open",page=0}) {
  if (!categories.includes(category) || !Number.isInteger(page) || page < 0 || page > MAX_PAGE) {
    throw new Error("Invalid campaign filters.");
  }
  const scope = captureCompanyAdminScope(contextProvider);
  let query = supabase.from("campaign_summary")
    .select("company_id,campaign_id,title,status,starts_on,ends_on,archived_at")
    .eq("company_id",scope.companyId);
  query = category === "archived"
    ? query.not("archived_at","is",null)
    : query.is("archived_at",null).eq("status",category);
  const offset = page * PAGE_SIZE;
  const {data,error} = await query.order("starts_on",{ascending:false}).order("campaign_id",{ascending:false})
    .range(offset,offset+PAGE_SIZE);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  const ids = new Set();
  if (!Array.isArray(data) || data.length > PAGE_SIZE+1 || data.some(row=>{
    if (row?.company_id !== scope.companyId || !row.campaign_id || ids.has(row.campaign_id) ||
        typeof row.title !== "string" || !["open","closed"].includes(row.status) ||
        !date.test(row.starts_on) || (row.ends_on != null && !date.test(row.ends_on)) ||
        (category === "archived" ? !row.archived_at : row.archived_at !== null || row.status !== category)) return true;
    ids.add(row.campaign_id);
    return false;
  })) throw new Error("Invalid company campaign response.");
  return {companyId:scope.companyId,campaigns:data.slice(0,PAGE_SIZE),page,hasNext:data.length>PAGE_SIZE && page<MAX_PAGE,isCurrent:scope.isCurrent};
}

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const metrics = ["reports_count","total_messages","interested","no_reply","not_interested","with_them"];
export async function loadCompanyCampaignReportMetrics({supabase,contextProvider,companyId,campaignIds}) {
  if (!Array.isArray(campaignIds) || campaignIds.length > PAGE_SIZE ||
      campaignIds.some(id=>typeof id !== "string" || !uuid.test(id))) throw new Error("Invalid campaign selection.");
  const scope = captureCompanyAdminScope(contextProvider);
  if (scope.companyId !== companyId) return null;
  const visible = new Set(campaignIds);
  if (!visible.size) return {byId:new Map(),isCurrent:scope.isCurrent};
  const {data,error} = await supabase.from("company_campaign_report_metrics")
    .select("company_id,campaign_id," + metrics.join(",")).eq("company_id",companyId)
    .in("campaign_id",[...visible]);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Invalid campaign metrics response.");
  const byId = new Map();
  for (const row of data) {
    if (row?.company_id !== companyId || !visible.has(row.campaign_id) || byId.has(row.campaign_id) ||
        metrics.some(key=>{
          const value=row[key];
          return (typeof value !== "number" && (typeof value !== "string" || !/^\d+$/.test(value))) ||
            !Number.isSafeInteger(Number(value)) || Number(value) < 0;
        })) throw new Error("Invalid campaign metrics response.");
    byId.set(row.campaign_id,row);
  }
  return {byId,isCurrent:scope.isCurrent};
}
