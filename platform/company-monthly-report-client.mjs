import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";
import {readCompanyReportPages} from "./company-home-reports-client.mjs";

export async function loadCompanyMonthlyReport({supabase,contextProvider,month,loadEmployeeChoices}) {
  if (typeof month !== "string" || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Invalid report month.");
  const scope = captureCompanyAdminScope(contextProvider);
  const [year,n] = month.split("-").map(Number);
  const start = month + "-01";
  const end = `${n===12 ? year+1 : year}-${String(n===12 ? 1 : n+1).padStart(2,"0")}-01`;
  const read = (table,fields) => supabase.from(table).select(fields).eq("company_id",scope.companyId);
  const [roster,attendance,sales,summary] = await Promise.all([
    loadEmployeeChoices({activeOnly:true}),
    readCompanyReportPages(scope, () => read("attendance","company_id,employee_id,work_date,check_in,check_out,late_minutes,break_start,break_end")
      .gte("work_date",start).lt("work_date",end).order("work_date").order("id")),
    readCompanyReportPages(scope, () => read("monthly_employee_sales_performance","company_id,month_start,employee_id,total_sales,target_amount,achievement_percentage")
      .eq("month_start",start).order("employee_id")),
    read("monthly_company_sales_performance","company_id,month_start,total_sales,company_target,achievement_percentage")
      .eq("month_start",start).maybeSingle()
  ]);
  if (!scope.isCurrent() || !attendance || !sales) return null;
  if (summary.error) throw summary.error;
  const salesScope = row => row?.company_id === scope.companyId && row.month_start === start;
  if (!Array.isArray(roster) || (summary.data && !salesScope(summary.data)) || sales.some(row=>!salesScope(row)) ||
      attendance.some(row=>row.company_id!==scope.companyId || !row.work_date || row.work_date<start || row.work_date>=end)){
    throw new Error("Invalid monthly report response.");
  }
  const staff = new Set(roster.map(person=>person.id));
  const attendanceRows = attendance.filter(row=>staff.has(row.employee_id));
  const stats = new Map();
  for (const row of attendanceRows) {
    const counts = stats.get(row.employee_id) ?? {days:0,lateMinutes:0,breakMinutes:0,missingCheckout:0};
    if (row.check_in) {
      counts.days++;
      if (!row.check_out) counts.missingCheckout++;
    }
    counts.lateMinutes+=Number(row.late_minutes)||0;
    if (row.break_start && row.break_end) {
      const duration=(Date.parse(row.break_end)-Date.parse(row.break_start))/60000;
      if (Number.isFinite(duration) && duration>=0) counts.breakMinutes+=Math.round(duration);
    }
    stats.set(row.employee_id,counts);
  }
  const employeeSales = new Map(sales.map(row=>[row.employee_id,row]));
  return {
    summary:summary.data,attendance:attendanceRows,
    employees:roster.map(person=>({...person,attendance:stats.get(person.id)??null,sales:employeeSales.get(person.id)??null})),
    isCurrent:scope.isCurrent
  };
}
