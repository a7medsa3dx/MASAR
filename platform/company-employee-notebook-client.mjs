import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";
import {applyFrontendResourcePolicy} from "./company-query-scope.mjs";

const RESOURCE = "employee_daily_notes";
export const EMPLOYEE_NOTEBOOK_LIMIT = 100;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const COMMON_FIELDS = "company_id,employee_id,id,kind,title,body,created_at,updated_at";
const NOTE_FIELDS = COMMON_FIELDS + ",share_all,share_scope,is_shared";
const TASK_FIELDS = COMMON_FIELDS + ",due_at,is_completed";
const revisionStamp = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value) && validDate(value);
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

async function exactToken(supabase,scope){
  if(!scope.isCurrent())return null;
  const {data,error}=await supabase.auth.getSession(),session=data?.session;
  return !error&&scope.isCurrent()&&session?.user?.id===scope.employeeId&&session.user.is_anonymous!==true&&
    typeof session.access_token==="string"&&session.access_token.trim()?session.access_token:null;
}

async function loadNotebook({supabase, provider, employeeId, forCompletion=false}, kind, fields) {
  const scope = captureNotebookScope(provider, employeeId);
  try {
    const withCompletion=kind==="task"&&forCompletion===true&&typeof supabase.auth?.getSession==="function"&&
      typeof supabase.functions?.invoke==="function";
    const token=withCompletion?await exactToken(supabase,scope):null;
    if(!scope.isCurrent()||(withCompletion&&!token))return null;
    const query = supabase.from(RESOURCE).select(withCompletion?fields+",share_all,share_scope,is_shared":fields);
    const {data, error} = await applyFrontendResourcePolicy(query, RESOURCE, scope.companyId)
      .eq("employee_id", scope.employeeId)
      .eq("kind", kind)
      .order("updated_at", {ascending:false, nullsFirst:false})
      .order("id", {ascending:false})
      .limit(EMPLOYEE_NOTEBOOK_LIMIT);
    if (!scope.isCurrent()||withCompletion&&await exactToken(supabase,scope)!==token||!scope.isCurrent()) return null;
    if (error) throw error;
    if (!Array.isArray(data) || data.length > EMPLOYEE_NOTEBOOK_LIMIT) throw new Error("Invalid employee notebook response.");
    const seen = new Set();
    const entries=data.map(row => projectRow(row, kind, scope, seen));
    const result={companyId:scope.companyId,rows:entries,isCurrent:scope.isCurrent};
    if(withCompletion){
      const completions=new Map();
      data.forEach((row,i)=>{
        if(!entries[i].completed&&row.share_all===false&&row.is_shared===false&&row.share_scope==="none"&&
          revisionStamp(entries[i].updatedAt))completions.set(entries[i].id,entries[i].updatedAt);
      });
      result.canComplete=taskId=>completions.has(taskId);
      result.completeTask=async(taskId,current)=>{
        const expected=completions.get(taskId),active=()=>scope.isCurrent()&&current();
        if(!expected||!active()||await exactToken(supabase,scope)!==token||!active())return null;
        const {data:receipt,error}=await supabase.functions.invoke("company-employee-task-completion",{
          body:{company_id:scope.companyId,task_id:taskId,expected_updated_at:expected},
          headers:{Authorization:"Bearer "+token},
        });
        if(!active()||await exactToken(supabase,scope)!==token||!active())return null;
        if(error?.context?.status===409)return {conflict:true};
        if(error||receipt?.task_id!==taskId.toLowerCase()||receipt.company_id!==scope.companyId||
          receipt.completed!==true||!revisionStamp(receipt.updated_at))throw Error("Unconfirmed task completion.");
        return {completed:true};
      };
    }
    return result;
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
