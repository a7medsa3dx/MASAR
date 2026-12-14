import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const COMPANY_VIEW = "monthly_company_sales_performance";
const EMPLOYEE_VIEW = "monthly_employee_sales_performance";

export async function loadCompanyHomeSales({supabase, contextProvider, monthStart}) {
  if (typeof monthStart !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(monthStart)) {
    throw new Error("Invalid sales month.");
  }
  const scope = captureCompanyAdminScope(contextProvider);
  const read = (view, fields) => supabase.from(view).select("company_id,month_start," + fields)
    .eq("company_id", scope.companyId).eq("month_start", monthStart);
  const [company, employees] = await Promise.all([
    read(COMPANY_VIEW, "total_sales,plus_sales,triple_zero_sales,company_target,achievement_percentage").maybeSingle(),
    read(EMPLOYEE_VIEW, "employee_id,full_name,total_sales,achievement_percentage")
      .order("total_sales", {ascending:false}).order("employee_id").limit(8)
  ]);
  if (!scope.isCurrent()) return null;
  if (company.error) throw company.error;
  if (employees.error) throw employees.error;
  const inScope = row => row?.company_id === scope.companyId && row.month_start === monthStart;
  if ((company.data !== null && !inScope(company.data)) ||
      !Array.isArray(employees.data) || employees.data.some(row => !inScope(row))) {
    throw new Error("Invalid company sales response.");
  }
  return {summary:company.data, employees:employees.data, isCurrent:scope.isCurrent};
}
