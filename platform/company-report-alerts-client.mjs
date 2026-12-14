import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const REPORT_KINDS = ["new_report","report_edited"];

export async function loadCompanyReportAlerts({supabase,contextProvider,countOnly=false}) {
  const scope = captureCompanyAdminScope(contextProvider);
  const feed = supabase.from("company_report_alerts");
  if (countOnly) {
    const {count,error} = await feed.select("id",{count:"exact",head:true})
      .eq("company_id",scope.companyId).eq("is_read",false).in("kind",REPORT_KINDS);
    if (!scope.isCurrent()) return null;
    if (error) throw error;
    if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid company unread count.");
    return {count,isCurrent:scope.isCurrent};
  }
  const {data,error} = await feed.select("company_id,id,kind,is_read,created_at")
    .eq("company_id",scope.companyId).in("kind",REPORT_KINDS)
    .order("created_at",{ascending:false}).order("id",{ascending:false}).limit(120);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  if (!Array.isArray(data) || data.some(row => row.company_id!==scope.companyId || !REPORT_KINDS.includes(row.kind))) {
    throw new Error("Invalid company report alert response.");
  }
  return {alerts:data,isCurrent:scope.isCurrent};
}
