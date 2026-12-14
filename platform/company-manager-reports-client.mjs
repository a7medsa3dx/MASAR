import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";
import {readCompanyReportPages} from "./company-home-reports-client.mjs";

const fieldList = "id,company_id,employee_id,campaign_id,campaign_title_snapshot,report_date,total_messages,interested,no_reply,not_interested,with_them,edit_count";
const validDay = date => typeof date === "string" && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date);

export async function loadCompanyManagerReports({supabase,contextProvider,date,policyDate,loadEmployeeChoices}) {
  if (!validDay(date) || !validDay(policyDate) || date > policyDate) throw new Error("Invalid report date.");
  const scope = captureCompanyAdminScope(contextProvider);
  const read = (table,columns) => supabase.from(table).select(columns).eq("company_id",scope.companyId);
  const [employees,settings] = await Promise.all([
    loadEmployeeChoices({activeOnly:false}),
    readCompanyReportPages(scope, () => read("employee_task_settings","company_id,employee_id,setting_value")
      .eq("setting_key","reports_visible_to_manager").lte("effective_from",policyDate)
      .order("employee_id").order("effective_from",{ascending:false}).order("updated_at",{ascending:false}))
  ]);
  if (!scope.isCurrent() || !settings) return null;
  if (!Array.isArray(employees)) throw new Error("Invalid company roster.");
  const visibility = new Map();
  for (const row of settings) {
    if (row?.company_id !== scope.companyId) throw new Error("Invalid company report visibility.");
    if (!visibility.has(row.employee_id)) visibility.set(row.employee_id,row.setting_value ?? true);
  }
  const staff = new Map(employees.filter(person => person?.id && (!visibility.has(person.id) || visibility.get(person.id) === true))
    .map(person => [person.id,person]));
  const ids = [...staff.keys()];
  const results = [];
  // Bound each URL and never request reports for employees hidden by company policy.
  for (let offset = 0; offset < ids.length && scope.isCurrent(); offset += 60) {
    const batch = ids.slice(offset,offset+60);
    const rows = await readCompanyReportPages(scope, () => read("daily_reports",fieldList)
      .eq("report_date",date).in("employee_id",batch)
      .order("employee_id").order("created_at",{ascending:false}).order("id"));
    if (!rows || !scope.isCurrent()) return null;
    for (const row of rows) {
      if (row?.company_id !== scope.companyId || row.report_date !== date || !batch.includes(row.employee_id)) throw new Error("Invalid company reports result.");
      results.push({...row,employeeName:staff.get(row.employee_id).full_name});
    }
  }
  if (!scope.isCurrent()) return null;
  results.sort((a,b) => String(a.employeeName ?? "").localeCompare(String(b.employeeName ?? "")) || String(a.id).localeCompare(String(b.id)));
  return {rows:results,isCurrent:scope.isCurrent};
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function loadCompanyManagerReportDetail({supabase,contextProvider,date,policyDate,reportId,employeeId,loadEmployeeChoices}) {
  if (!validDay(date) || !validDay(policyDate) || date > policyDate ||
      ![reportId,employeeId].every(id => typeof id === "string" && UUID.test(id))) throw new Error("Invalid report selection.");
  const scope = captureCompanyAdminScope(contextProvider);
  const read = (table,columns) => supabase.from(table).select(columns).eq("company_id",scope.companyId);
  const [employees,setting] = await Promise.all([
    loadEmployeeChoices({activeOnly:false}),
    read("employee_task_settings","company_id,employee_id,setting_value").eq("employee_id",employeeId)
      .eq("setting_key","reports_visible_to_manager").lte("effective_from",policyDate)
      .order("effective_from",{ascending:false}).order("updated_at",{ascending:false}).limit(1).maybeSingle()
  ]);
  if (!scope.isCurrent()) return null;
  if (setting.error) throw setting.error;
  if (setting.data && (setting.data.company_id !== scope.companyId || setting.data.employee_id !== employeeId)) {
    throw new Error("Invalid company report visibility.");
  }
  const employee = employees?.find(person => person.id === employeeId);
  if (!employee || (setting.data?.setting_value ?? true) !== true) {
    return {report:null,isCurrent:scope.isCurrent};
  }
  const {data,error} = await read("daily_reports",fieldList + ",notes")
    .eq("id",reportId).eq("employee_id",employeeId).eq("report_date",date).maybeSingle();
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  if (data && (data.company_id !== scope.companyId || data.id !== reportId || data.employee_id !== employeeId ||
    data.report_date !== date)) throw new Error("Invalid company report detail.");
  return {report:data ? {...data,employeeName:employee.full_name} : null,isCurrent:scope.isCurrent};
}

export async function loadCompanyManagerReportCustomers({supabase,contextProvider,date,reportId}) {
  if (!validDay(date) || typeof reportId !== "string" || !UUID.test(reportId)) throw new Error("Invalid report selection.");
  const scope = captureCompanyAdminScope(contextProvider);
  const {data,error} = await supabase.from("company_report_linked_customers")
    .select("company_id,report_id,report_date,customer_id,phone,whatsapp_username,notes")
    .eq("company_id",scope.companyId).eq("report_id",reportId).eq("report_date",date)
    .order("customer_id").limit(101);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  if (!Array.isArray(data) || data.some(row => row.company_id !== scope.companyId ||
    row.report_id !== reportId || row.report_date !== date)) throw new Error("Invalid report customer response.");
  return {customers:data.slice(0,100),truncated:data.length>100,isCurrent:scope.isCurrent};
}

const escapeSpreadsheetText = value => {
  const text = String(value ?? "");
  return /^[\p{White_Space}\p{Cf}\p{Cc}]*[=+\-@]|^[\t\r\n]/u.test(text) ? "'"+text : text;
};
export function companyDailyReportExportRows(rows,date,en=false) {
  if (!Array.isArray(rows) || !validDay(date) || rows.some(row=>row?.report_date!==date)) {
    throw new Error("Daily report export needs one selected date.");
  }
  const headers=en?["Date","Employee","Campaign","Total","Interested","No reply","Not interested","With them"]:
    ["التاريخ","الموظف","الحملة","الإجمالي","مهتم","لم يرد","غير مهتم","معاهم"];
  return [headers,...rows.map(row=>[date,escapeSpreadsheetText(row.employeeName),
    escapeSpreadsheetText(row.campaign_title_snapshot),
    ...["total_messages","interested","no_reply","not_interested","with_them"].map(key=>{
      const value=row[key];
      return (typeof value==="number"||typeof value==="string"&&/^\d+$/.test(value))&&
        Number.isSafeInteger(Number(value))&&Number(value)>=0?Number(value):"";
    })])];
}
