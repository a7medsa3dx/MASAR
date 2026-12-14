import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";
import {applyFrontendResourcePolicy} from "./company-query-scope.mjs";

const RESOURCE = "employee_daily_notes";
export const EMPLOYEE_NOTEBOOK_LIMIT = 100;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const COMMON_FIELDS = "company_id,employee_id,id,kind,title,body,created_at,updated_at";
const NOTE_FIELDS = COMMON_FIELDS + ",share_all,share_scope,is_shared";
const TASK_FIELDS = COMMON_FIELDS + ",due_at,is_completed";
const validDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));

function captureNotebookScope(provider, employeeId) {
  const scope = captureCompanyAttendanceScope(provider, employeeId);
  const confirmed = () => {
    const {authStatus, company} = provider.getSnapshot();
    const active = company?.active;
    return authStatus === "authenticated" &&
      active?.actor?.user_id === scope.employeeId &&
      active.actor.company_id === scope.companyId &&
      active.actor.role === "member" &&
      active.company?.id === scope.companyId;
  };
  const isCurrent = () => scope.isCurrent() && confirmed();
  if (!isCurrent()) throw new Error("Confirm an active employee workspace.");
  return {...scope, isCurrent};
}

function projectRow(row, kind, scope, seen) {
  if (row?.company_id !== scope.companyId || row.employee_id !== scope.employeeId || row.kind !== kind ||
    typeof row.id !== "string" || !UUID.test(row.id) || seen.has(row.id.toLowerCase()) ||
    (row.title != null && typeof row.title !== "string") ||
    typeof row.body !== "string" || !row.body.trim() || !validDate(row.updated_at ?? row.created_at)) {
    throw new Error("Notebook rows do not match the employee workspace.");
  }
  seen.add(row.id.toLowerCase());
  const entry = {id:row.id, title:row.title ?? null, body:row.body, updatedAt:row.updated_at ?? row.created_at};
  if (kind === "note") {
    // Only the current composer flags mark a note visible to its company.
    const companyVisible = row.share_all === true && row.share_scope === "all" && row.is_shared === false;
    return {...entry, visibility:companyVisible ? "company" : "private"};
  }
  if ((row.due_at != null && !validDate(row.due_at)) ||
    (row.is_completed != null && typeof row.is_completed !== "boolean")) {
    throw new Error("Invalid employee task state.");
  }
  return {...entry, visibility:"private", dueAt:row.due_at ?? null, completed:row.is_completed === true};
}

async function loadNotebook({supabase, provider, employeeId}, kind, fields) {
  const scope = captureNotebookScope(provider, employeeId);
  try {
    const query = supabase.from(RESOURCE).select(fields);
    const {data, error} = await applyFrontendResourcePolicy(query, RESOURCE, scope.companyId)
      .eq("employee_id", scope.employeeId)
      .eq("kind", kind)
      .order("updated_at", {ascending:false, nullsFirst:false})
      .order("id", {ascending:false})
      .limit(EMPLOYEE_NOTEBOOK_LIMIT);
    if (!scope.isCurrent()) return null;
    if (error) throw error;
    if (!Array.isArray(data) || data.length > EMPLOYEE_NOTEBOOK_LIMIT) throw new Error("Invalid employee notebook response.");
    const seen = new Set();
    return {
      companyId:scope.companyId,
      rows:data.map(row => projectRow(row, kind, scope, seen)),
      isCurrent:scope.isCurrent,
    };
  } catch (error) {
    if (!scope.isCurrent()) return null;
    throw error;
  }
}

/** Prepare the personal notebook; access remains subject to the existing table RLS. */
export function loadCompanyEmployeeNotes(options) {
  return loadNotebook(options, "note", NOTE_FIELDS);
}

export function loadCompanyEmployeeTasks(options) {
  return loadNotebook(options, "task", TASK_FIELDS);
}
