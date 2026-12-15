const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validWorkDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value+"T00:00:00Z")) && new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
export const usesCompanyAttendanceWorkDate = (windowRef) => windowRef?.TEAMHUB_COMPANY_ATTENDANCE_WORK_DATE_ENABLED === true;

export const companyPriorShiftReviewMessage = locale => locale==="en"
  ? "A previous shift is still open. Ask your manager to review it before starting another shift."
  : "فيه وردية سابقة لسه مفتوحة. اطلب من الإدارة تراجعها قبل ما تبدأ وردية جديدة.";

async function readScopeToken(supabase, scope) {
  if (!scope.isCurrent()) return null;
  const {data,error} = await supabase.auth.getSession();
  const session = data?.session;
  return !error && scope.isCurrent() && session?.user?.id === scope.employeeId &&
    session.user.is_anonymous !== true && typeof session.access_token === "string" && session.access_token.trim()
    ? session.access_token : null;
}

async function fetchCompanyAttendanceStatus(supabase, scope, token) {
  if (!token || !scope.isCurrent()) return null;
  const {data,error} = await supabase.functions.invoke("employee-attendance", {
    headers: {Authorization: "Bearer " + token},
    body: {action: "status", company_id: scope.companyId}
  });
  if (!scope.isCurrent() || await readScopeToken(supabase, scope) !== token || !scope.isCurrent()) return null;
  if (error) throw error;
  if (data?.success !== true || data.company_id !== scope.companyId || !validWorkDate(data.work_date) ||
      typeof data.checkout_reminder_due !== "boolean" || typeof data.offsite_check_in_available !== "boolean" ||
      (data.prior_shift_review_required !== undefined && typeof data.prior_shift_review_required !== "boolean") ||
      (data.prior_shift_review_required === true && (data.checkout_reminder_due || data.offsite_check_in_available))) {
    throw new Error("Unable to confirm the work date for this company.");
  }
  return Object.freeze({workDate:data.work_date, checkoutDue:data.checkout_reminder_due, offsiteAvailable:data.offsite_check_in_available,
    priorShiftReview:data.prior_shift_review_required===true});
}

export async function loadCompanyAttendanceStatus({supabase,scope}) {
  const token = await readScopeToken(supabase,scope);
  return fetchCompanyAttendanceStatus(supabase,scope,token);
}

export async function loadCompanyAttendanceHistoryCalendar({supabase,scope}) {
  const token = await readScopeToken(supabase,scope);
  if (!token || !scope.isCurrent()) return null;
  const {data,error} = await supabase.functions.invoke("employee-attendance", {
    headers:{Authorization:"Bearer "+token},
    body:{action:"history_calendar",company_id:scope.companyId}
  });
  if (!scope.isCurrent() || await readScopeToken(supabase,scope)!==token || !scope.isCurrent()) return null;
  const zone=data?.time_zone;
  if (error || data?.success!==true || data.company_id!==scope.companyId || !validWorkDate(data.work_date) ||
      typeof zone!=="string" || zone.length>128 || !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)$/.test(zone)) {
    throw new Error("Unable to confirm the attendance history calendar.");
  }
  // Validate that this runtime can also display the verified named zone.
  new Intl.DateTimeFormat("en",{timeZone:zone});
  return Object.freeze({workDate:data.work_date,timeZone:zone});
}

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

export async function loadCompanyAttendanceToday({ supabase, scope, workDate, useServerDate = false }) {
  if (!scope.isCurrent()) return { current: false, record: null };
  const token = useServerDate ? await readScopeToken(supabase,scope) : null;
  let status=null;
  if (useServerDate) {
    status = await fetchCompanyAttendanceStatus(supabase,scope,token);
    if (!status || !scope.isCurrent()) return {current:false,record:null};
    workDate = status.workDate;
  }
  if (typeof workDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw new Error("Invalid attendance date.");
  const result = await supabase.from("attendance")
    .select("attendance_type, check_in, break_start, break_end, check_out")
    .eq("company_id", scope.companyId)
    .eq("employee_id", scope.employeeId)
    .eq("work_date", workDate)
    .maybeSingle();
  if (!scope.isCurrent() || (useServerDate && (await readScopeToken(supabase,scope)!==token || !scope.isCurrent()))) return { current: false, record: null };
  if (result.error) throw result.error;
  return { current: true, record: result.data, ...(useServerDate ? {workDate,token,priorShiftReview:status.priorShiftReview&&!result.data?.check_in} : {}) };
}

export async function performCompanyAttendanceAction({ supabase, scope, action, position, workDate, token }) {
  if (!scope.isCurrent()) return { current: false, data: null };
  if (!ACTIONS.has(action)) throw new Error("Invalid attendance action.");
  if (workDate !== undefined && !validWorkDate(workDate)) throw new Error("Invalid attendance date.");
  if (workDate !== undefined && (!token || await readScopeToken(supabase,scope)!==token || !scope.isCurrent())) return {current:false,data:null};
  const { data, error } = await supabase.functions.invoke("employee-attendance", {
    ...(workDate !== undefined ? {headers:{Authorization:"Bearer "+token}} : {}),
    body: {
      action,
      company_id: scope.companyId,
      latitude: position?.coords?.latitude ?? null,
      longitude: position?.coords?.longitude ?? null,
      accuracy: position?.coords?.accuracy ?? null,
      ...(workDate !== undefined ? {expected_work_date:workDate} : {})
    }
  });
  if (!scope.isCurrent() || (workDate !== undefined && (await readScopeToken(supabase,scope)!==token || !scope.isCurrent()))) return { current: false, data: null };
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
