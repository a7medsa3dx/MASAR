import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";
import {readCompanyReportPages} from "./company-home-reports-client.mjs";

export const COMPANY_SALES_MONTHS = Object.freeze([2026,2027].flatMap(year =>
  Array.from({length:12},(_,i) => year + "-" + String(i+1).padStart(2,"0"))));

const EMPLOYEE_COLUMNS = "employee_id,employee_code,full_name,total_sales,plus_sales,plus_count,triple_zero_sales,triple_zero_count,target_amount,achievement_percentage";
const employeeFields = ["company_id","month_start",...EMPLOYEE_COLUMNS.split(",")];

export async function loadCompanySalesPerformance({supabase,contextProvider,month}) {
  if (!COMPANY_SALES_MONTHS.includes(month)) throw new Error("Choose a sales month in 2026 or 2027.");
  const scope = captureCompanyAdminScope(contextProvider);
  const start = month + "-01";
  const read = (view, fields) => supabase.from(view).select("company_id,month_start,"+fields)
    .eq("company_id",scope.companyId).eq("month_start",start);
  const [summary, employees] = await Promise.all([
    read("monthly_company_sales_performance",
      "total_sales,plus_sales,triple_zero_sales,transaction_count,company_target,achievement_percentage,remaining_target").maybeSingle(),
    readCompanyReportPages(scope, () => read("monthly_employee_sales_performance",
      EMPLOYEE_COLUMNS)
      .order("employee_code").order("employee_id"))
  ]);
  if (!scope.isCurrent() || !employees) return null;
  if (summary.error) throw summary.error;
  const inScope = row => row?.company_id === scope.companyId && row.month_start === start;
  const seen = new Set();
  if ((summary.data !== null && !inScope(summary.data)) || employees.some(row => {
    if (!inScope(row) || !row.employee_id || seen.has(row.employee_id)) return true;
    seen.add(row.employee_id);
    return false;
  })) throw new Error("Invalid company sales performance response.");
  return {summary:summary.data,
    employees:employees.map(row => Object.fromEntries(employeeFields.map(field => [field,row[field]]))),
    isCurrent:scope.isCurrent};
}
