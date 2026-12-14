import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const PAGE = 500;
const REPORT_KEYS = ["daily_reports_required", "reports_visible_to_manager"];

export async function readCompanyReportPages(scope, queryPage) {
  const rows = [];
  for (let offset = 0; scope.isCurrent(); offset += PAGE) {
    const {data, error} = await queryPage().range(offset, offset + PAGE - 1);
    if (!scope.isCurrent()) return null;
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("Invalid company report response.");
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
  return null;
}

export async function loadCompanyHomeReports({supabase, contextProvider, workDate, employees}) {
  if (typeof workDate !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(workDate) ||
      !Array.isArray(employees)) throw new Error("Invalid report date or company roster.");
  const scope = captureCompanyAdminScope(contextProvider);
  const read = (table, fields) => supabase.from(table).select(fields).eq("company_id", scope.companyId);
  const {data:campaign, error} = await read("campaign_summary", "company_id,campaign_id,title,starts_on,ends_on")
    .eq("status", "open").is("archived_at", null).lte("starts_on", workDate).maybeSingle();
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  if (campaign && (campaign.company_id !== scope.companyId || !campaign.campaign_id ||
      !campaign.starts_on || campaign.starts_on > workDate)) throw new Error("Invalid company campaign response.");
  if (!campaign || (campaign.ends_on && campaign.ends_on < workDate)) {
    return {campaign:null, sent:[], pending:[], isCurrent:scope.isCurrent};
  }
  const [settings, exemptions, reports] = await Promise.all([
    readCompanyReportPages(scope, () => read("employee_task_settings", "employee_id,setting_key,setting_value")
      .in("setting_key", REPORT_KEYS).lte("effective_from", workDate)
      .order("employee_id").order("setting_key").order("effective_from", {ascending:false})
      .order("updated_at", {ascending:false})),
    readCompanyReportPages(scope, () => read("daily_report_exemptions", "employee_id")
      .eq("report_date", workDate).order("employee_id")),
    readCompanyReportPages(scope, () => read("daily_reports", "employee_id")
      .eq("campaign_id", campaign.campaign_id).eq("report_date", workDate).order("employee_id").order("id"))
  ]);
  if (!scope.isCurrent() || !settings || !exemptions || !reports) return null;
  const policies = new Map();
  for (const {employee_id,setting_key,setting_value} of settings) {
    const key = employee_id + ":" + setting_key;
    if (!policies.has(key)) policies.set(key, setting_value);
  }
  const exempt = new Set(exemptions.map(row => row.employee_id));
  const submitted = new Set(reports.map(row => row.employee_id));
  const sent=[], pending=[];
  for (const employee of employees) {
    if (!employee?.id || exempt.has(employee.id) ||
      !REPORT_KEYS.every(key => (policies.get(employee.id + ":" + key) ?? true) === true)) continue;
    (submitted.has(employee.id) ? sent : pending).push(employee);
  }
  return {campaign,sent,pending,isCurrent:scope.isCurrent};
}
