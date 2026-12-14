const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireCompanyAdminSnapshot(contextProvider) {
  if (contextProvider?.enabled !== true) throw new Error("Company leave settings are not enabled.");
  const snapshot = contextProvider.getSnapshot?.();
  const gate = snapshot?.gate;
  if (
    gate?.allowed !== true ||
    gate.decision !== "open_dashboard" ||
    !UUID.test(String(gate.companyId ?? "")) ||
    !["owner", "admin"].includes(gate.role)
  ) throw new Error("An active company owner/admin context and valid employee are required.");
  return snapshot;
}

function requireCompanyAdmin(contextProvider, employeeId) {
  const snapshot = requireCompanyAdminSnapshot(contextProvider);
  if (!UUID.test(String(employeeId ?? ""))) {
    throw new Error("An active company owner/admin context and valid employee are required.");
  }
  return snapshot.gate.companyId;
}

function isSameCompanyAdmin(provider, initial) {
  const current = provider.getSnapshot();
  return current?.userId === initial.userId &&
    current?.company?.active === initial.company?.active &&
    current?.gate?.allowed === true && current.gate.decision === "open_dashboard" &&
    current.gate.companyId === initial.gate.companyId && current.gate.role === initial.gate.role;
}

function normalizeSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid leave settings response.");
  }
  const monthly = Number(value.monthly_leave_limit);
  const annual = Number(value.annual_leave_allowance);
  const consecutive = Number(value.max_consecutive_annual_days);
  if (
    !Number.isInteger(monthly) || monthly < 0 || monthly > 31 ||
    !Number.isInteger(annual) || annual < 0 || annual > 366 ||
    !Number.isInteger(consecutive) || consecutive < 1 || consecutive > 31
  ) throw new Error("Invalid leave settings response.");
  return Object.freeze({
    monthly_leave_limit: monthly,
    annual_leave_allowance: annual,
    max_consecutive_annual_days: consecutive
  });
}

export async function loadCompanyMemberLeaveSettings({ supabase, contextProvider, employeeId }) {
  const companyId = requireCompanyAdmin(contextProvider, employeeId);
  if (!supabase?.functions?.invoke) throw new Error("Supabase Functions client is required.");
  const { data, error } = await supabase.functions.invoke("company-member-leave-settings", {
    body: { action: "read", company_id: companyId, employee_id: employeeId }
  });
  if (error || data?.success !== true || data.company_id !== companyId || data.employee_id !== employeeId) {
    throw new Error(data?.error || error?.message || "Unable to load company leave settings.");
  }
  return normalizeSettings(data.settings);
}

export async function saveCompanyMemberLeaveSettings({
  supabase, contextProvider, employeeId, settings
}) {
  const companyId = requireCompanyAdmin(contextProvider, employeeId);
  if (!supabase?.functions?.invoke) throw new Error("Supabase Functions client is required.");
  const normalized = normalizeSettings(settings);
  const { data, error } = await supabase.functions.invoke("company-member-leave-settings", {
    body: {
      action: "save",
      company_id: companyId,
      employee_id: employeeId,
      settings: normalized
    }
  });
  if (error || data?.success !== true || data.company_id !== companyId || data.employee_id !== employeeId) {
    throw new Error(data?.error || error?.message || "Unable to save company leave settings.");
  }
  return normalizeSettings(data.settings);
}

async function loadCompanyMemberLeaveRecords({ supabase, contextProvider, employeeId, year }) {
  const companyId = requireCompanyAdmin(contextProvider, employeeId);
  const initial = contextProvider.getSnapshot();
  const isCurrent = () => isSameCompanyAdmin(contextProvider, initial);
  const settings = await loadCompanyMemberLeaveSettings({ supabase, contextProvider, employeeId });
  if (!isCurrent()) return null;
  let query = supabase.from("employee_days_off")
    .select(year ? "leave_date,leave_type" : "leave_date,reason,leave_type")
    .eq("company_id", companyId)
    .eq("employee_id", employeeId);
  if (year) query = query.gte("leave_date", year + "-01-01").lte("leave_date", year + "-12-31");
  const { data, error } = await query.order("leave_date", { ascending: false });
  if (!isCurrent()) return null;
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Invalid company leave history response.");
  return { rows: data, settings, isCurrent };
}

export function loadCompanyMemberLeaveHistory(options) {
  return loadCompanyMemberLeaveRecords({ ...options, year: null });
}

export async function loadCompanyMemberLeaveBalance(options) {
  if (typeof options.year !== "string" || !/^[1-9]\d{3}$/.test(options.year)) {
    throw new Error("Invalid leave balance year.");
  }
  return loadCompanyMemberLeaveRecords(options);
}

export function captureCompanyLeaveScope(contextProvider) {
  const initial = requireCompanyAdminSnapshot(contextProvider);
  return Object.freeze({
    companyId: initial.gate.companyId,
    isCurrent: () => isSameCompanyAdmin(contextProvider, initial)
  });
}

export async function loadCompanyLeaveList({ supabase, contextProvider }) {
  const scope = captureCompanyLeaveScope(contextProvider);
  const { isCurrent } = scope;
  const { data, error } = await supabase.from("employee_days_off")
    .select("id,employee_id,leave_date,leave_type,reason")
    .eq("company_id", scope.companyId)
    .order("leave_date", { ascending: false });
  if (!isCurrent()) return null;
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Invalid company leave list response.");
  return { rows: data, ...scope };
}

async function mutateCompanyLeave({ supabase, scope, contextProvider, body, verify }) {
  const current = requireCompanyAdminSnapshot(contextProvider);
  if (!scope?.isCurrent?.() || current.gate.companyId !== scope.companyId) {
    throw new Error("The active company changed. Refresh before changing leave records.");
  }
  if (!supabase?.functions?.invoke) throw new Error("Supabase Functions client is required.");
  const { data, error } = await supabase.functions.invoke("company-member-leave-settings", {
    body: { ...body, company_id: scope.companyId }
  });
  if (error || data?.success !== true || data.company_id !== scope.companyId || !verify(data)) {
    throw new Error(data?.error || error?.message || "Unable to change the company leave record.");
  }
  return scope.isCurrent();
}

export async function approveCompanyLeaveDays({ supabase, contextProvider, scope, employeeId, days }) {
  if (!UUID.test(String(employeeId ?? "")) || !Array.isArray(days) || days.length < 1 || days.length > 31) {
    throw new Error("Choose an employee and between 1 and 31 dates.");
  }
  return mutateCompanyLeave({ supabase, contextProvider, scope,
    body: { action: "approve_days", employee_id: employeeId, days: days.map(({ date, type }) => ({ date, type })) },
    verify: data => data.employee_id === employeeId && data.approved_count === days.length
  });
}

export async function cancelCompanyLeaveDay({ supabase, contextProvider, scope, leaveId }) {
  if (!UUID.test(String(leaveId ?? ""))) throw new Error("Choose a valid leave record.");
  return mutateCompanyLeave({ supabase, contextProvider, scope,
    body: { action: "cancel_day", leave_id: leaveId },
    verify: data => data.leave_id === leaveId
  });
}
