const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = new Set(["check_in", "offsite_check_in", "break_start", "break_end", "check_out"]);

export function captureCompanyAttendanceScope(provider, employeeId) {
  const initial = provider?.getSnapshot?.();
  const gate = initial?.gate;
  if (provider?.enabled !== true || gate?.allowed !== true || gate.decision !== "open_dashboard" ||
      gate.role !== "member" || !UUID.test(String(gate.companyId ?? "")) ||
      !UUID.test(String(employeeId ?? "")) || initial.userId !== employeeId) {
    throw new Error("Select an active company as the signed-in employee.");
  }
  const companyId = gate.companyId;
  const activeSnapshot = initial.company?.active;
  return Object.freeze({
    companyId,
    employeeId,
    isCurrent() {
      const current = provider.getSnapshot();
      return provider.enabled === true && current?.userId === employeeId &&
        current.company?.active === activeSnapshot &&
        current.gate?.allowed === true && current.gate?.decision === "open_dashboard" &&
        current.gate?.role === "member" && current.gate?.companyId === companyId;
    }
  });
}

export async function loadCompanyAttendanceToday({ supabase, scope, workDate }) {
  if (!scope.isCurrent()) return { current: false, record: null };
  if (typeof workDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw new Error("Invalid attendance date.");
  const result = await supabase.from("attendance")
    .select("attendance_type, check_in, break_start, break_end, check_out")
    .eq("company_id", scope.companyId)
    .eq("employee_id", scope.employeeId)
    .eq("work_date", workDate)
    .maybeSingle();
  if (!scope.isCurrent()) return { current: false, record: null };
  if (result.error) throw result.error;
  return { current: true, record: result.data };
}

export async function performCompanyAttendanceAction({ supabase, scope, action, position }) {
  if (!scope.isCurrent()) return { current: false, data: null };
  if (!ACTIONS.has(action)) throw new Error("Invalid attendance action.");
  const { data, error } = await supabase.functions.invoke("employee-attendance", {
    body: {
      action,
      company_id: scope.companyId,
      latitude: position?.coords?.latitude ?? null,
      longitude: position?.coords?.longitude ?? null,
      accuracy: position?.coords?.accuracy ?? null
    }
  });
  if (!scope.isCurrent()) return { current: false, data: null };
  if (error) throw error;
  if (data?.success !== true || data.company_id !== scope.companyId) {
    throw new Error(data?.error || "Unable to confirm attendance for this company.");
  }
  return { current: true, data };
}

export async function loadCompanyCheckoutReminder({ supabase, scope, workDate }) {
  if (!scope.isCurrent()) return null;
  if (typeof workDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw new Error("Invalid attendance date.");
  const { data, error } = await supabase.functions.invoke("employee-attendance", {
    body: { action: "status", company_id: scope.companyId }
  });
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  if (data?.success !== true || data.company_id !== scope.companyId ||
      typeof data.checkout_reminder_due !== "boolean") {
    throw new Error(data?.error || "Unable to confirm the checkout reminder for this company.");
  }
  if (data.work_date !== workDate) return null;
  return data.checkout_reminder_due;
}
