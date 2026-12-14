import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";
import {readCompanyReportPages} from "./company-home-reports-client.mjs";

export async function loadCompanyReportControls({supabase,contextProvider,date,loadEmployeeChoices,includeRevision=false}) {
  if (typeof date !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) {
    throw new Error("Invalid report-control date.");
  }
  const scope = captureCompanyAdminScope(contextProvider);
  const read = (table,projection) => readCompanyReportPages(scope, () =>
    supabase.from(table).select(projection+(includeRevision?",control_revision":"")).eq("company_id",scope.companyId).eq("report_date",date)
      .order("employee_id").order("id"));
  const [deferrals,exemptions,employees] = await Promise.all([
    read("daily_report_deferrals","company_id,employee_id,report_date,deadline_at,return_date"),
    read("daily_report_exemptions","company_id,employee_id,report_date"),
    loadEmployeeChoices({activeOnly:false})
  ]);
  if (!scope.isCurrent() || !deferrals || !exemptions) return null;
  if (!Array.isArray(employees)) throw new Error("Invalid company roster.");
  const staff = new Map(employees.map(employee => [employee.id,employee.full_name]));
  const nameKey = value => typeof value==="string" ? value.trim().normalize("NFKC").toLowerCase() : "";
  const names = new Map();
  for(const name of staff.values()) {
    const key=nameKey(name);
    names.set(key,(names.get(key)??0)+1);
  }
  const forStaff = (rows) => {
    if (rows.some(row => row.company_id !== scope.companyId || row.report_date !== date)) {
      throw new Error("Invalid company report controls result.");
    }
    return rows.filter(row => staff.has(row.employee_id))
      .map(row => ({
        employeeName:staff.get(row.employee_id), deadlineAt:row.deadline_at, returnDate:row.return_date,
        ...(includeRevision?{employeeId:row.employee_id,revision:row.control_revision,
          identifiable:typeof staff.get(row.employee_id)==="string" && !!staff.get(row.employee_id).trim() &&
            names.get(nameKey(staff.get(row.employee_id)))===1}:{}),
      }));
  };
  return {deferrals:forStaff(deferrals),exemptions:forStaff(exemptions),isCurrent:scope.isCurrent};
}
