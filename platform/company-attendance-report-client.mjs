const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 500;

export function captureCompanyAdminScope(provider) {
  const snap = provider?.getSnapshot?.();
  const { companyId, role } = snap?.gate ?? {};
  const active = snap?.company?.active;
  const userId = snap?.userId;
  if (provider?.enabled !== true || !UUID.test(String(companyId ?? "")) || !UUID.test(String(userId ?? "")) ||
      !active || snap.gate?.allowed !== true || snap.gate.decision !== "open_dashboard" ||
      !["owner", "admin"].includes(role)) {
    throw new Error("Select an active company as its owner or admin.");
  }
  return {
    companyId,
    isCurrent: () => {
      const current = provider.getSnapshot();
      return provider.enabled === true && current?.userId === userId &&
        current.company?.active === active && current.gate?.allowed === true &&
        current.gate.decision === "open_dashboard" && current.gate.companyId === companyId &&
        current.gate.role === role;
    }
  };
}

async function readPages(supabase, scope, table, projection, field, date, verifyRowScope) {
  const rows = [];
  for (let start = 0; scope.isCurrent(); start += PAGE_SIZE) {
    const fields = verifyRowScope ? `company_id,${field},${projection}` : projection;
    const { data, error } = await supabase.from(table).select(fields)
      .eq("company_id", scope.companyId).eq(field, date)
      .order("employee_id").order("id").range(start, start + PAGE_SIZE - 1);
    if (!scope.isCurrent()) return null;
    if (error) throw error;
    if (!Array.isArray(data) || (verifyRowScope && data.some(row => row?.company_id !== scope.companyId || row[field] !== date))) throw new Error("Invalid company attendance report response.");
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
  return null;
}

export async function loadCompanyAttendanceReport({supabase, contextProvider, date, loadEmployeeChoices, verifyRowScope = false}) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid attendance report date.");
  const scope = captureCompanyAdminScope(contextProvider);
  const [records, daysOff, employees] = await Promise.all([
    readPages(supabase, scope, "attendance", "employee_id,check_in,check_out,late_minutes,break_start,break_end,attendance_type", "work_date", date, verifyRowScope),
    readPages(supabase, scope, "employee_days_off", "employee_id", "leave_date", date, verifyRowScope),
    loadEmployeeChoices({activeOnly: true})
  ]);
  if (!scope.isCurrent() || !records || !daysOff || !Array.isArray(employees)) return null;
  return {records, daysOff, employees, isCurrent: scope.isCurrent};
}
