import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";

const fields = "id,campaign_id,company_id,employee_id,report_date,campaign_title_snapshot,total_messages,interested,no_reply,not_interested,with_them,notes";

export async function loadCompanyEmployeeReports({supabase,contextProvider,employeeId,today}) {
  if (typeof today !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(today)) {
    throw new Error("Invalid company report date.");
  }
  const scope = captureCompanyAttendanceScope(contextProvider,employeeId);
  const read = (table,projection) => supabase.from(table).select(projection).eq("company_id",scope.companyId);
  const setting = await read("employee_task_settings","setting_value")
    .eq("employee_id",scope.employeeId).eq("setting_key","daily_reports_required")
    .lte("effective_from",today).order("effective_from",{ascending:false}).order("updated_at",{ascending:false})
    .limit(1).maybeSingle();
  if (!scope.isCurrent()) return null;
  if (setting.error) throw setting.error;
  if ((setting.data?.setting_value ?? true) !== true) return {required:false,isCurrent:scope.isCurrent};
  const reports = () => read("daily_reports",fields).eq("employee_id",scope.employeeId);
  const [current, history, campaign] = await Promise.all([
    reports().eq("report_date",today).maybeSingle(),
    reports().lt("report_date",today).order("report_date",{ascending:false}).order("id").limit(8),
    read("ad_campaigns","id,company_id,title,starts_on,ends_on")
      .eq("status","open").is("archived_at",null).lte("starts_on",today).maybeSingle()
  ]);
  if (!scope.isCurrent()) return null;
  for (const response of [current,history,campaign]) if (response.error) throw response.error;
  const own = row => row?.company_id === scope.companyId && row.employee_id === scope.employeeId;
  if ((current.data && (!own(current.data) || current.data.report_date !== today)) ||
      !Array.isArray(history.data) || history.data.some(row => !own(row) || !row.report_date || row.report_date >= today) ||
      (campaign.data && (campaign.data.company_id !== scope.companyId || !campaign.data.starts_on || campaign.data.starts_on > today))) {
    throw new Error("Invalid employee report response.");
  }
  const open = campaign.data && (!campaign.data.ends_on || campaign.data.ends_on >= today);
  return {required:true,todayReport:current.data,history:history.data,campaign:open ? campaign.data : null,isCurrent:scope.isCurrent};
}
