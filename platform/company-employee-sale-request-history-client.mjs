import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";

import {isCompanySaleRequestType,isLegacyCompanySaleRequestType} from "./company-sale-request-type.mjs";

const PAGE_SIZE = 25;
const MAX_PAGE = 999;
const STATUSES = new Set(["pending", "recorded", "rejected"]);

export function captureEmployeeSaleRequestHistoryScope(provider, employeeId) {
  const scope = captureCompanyAttendanceScope(provider, employeeId);
  const snapshot = provider.getSnapshot(), active = snapshot.company?.active;
  if (snapshot.authStatus !== "authenticated" || active?.actor?.user_id !== employeeId ||
      active.actor.company_id !== scope.companyId || active.company?.id !== scope.companyId) {
    throw new Error("Verify the employee and selected company.");
  }
  return Object.freeze({...scope, isCurrent: () =>
    scope.isCurrent() && provider.getSnapshot().authStatus === "authenticated"});
}

function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export async function loadEmployeeSaleRequestHistory({supabase, scope, page = 0, current = () => true, includeCompanyTypes = false}) {
  if (!Number.isInteger(page) || page < 0 || page > MAX_PAGE) throw new Error("Invalid sale request history page.");
  const still = () => current() && scope.isCurrent();
  async function verifySession() {
    if (!still()) return false;
    const {data, error} = await supabase.auth.getSession();
    if (!still()) return false;
    const session = data?.session;
    if (error || session?.user?.id !== scope.employeeId || session.user.is_anonymous === true ||
        typeof session.access_token !== "string" || !session.access_token.trim()) {
      throw new Error("Verify your employee session.");
    }
    return true;
  }

  if (!await verifySession() || !still()) return null;
  const {data, error} = await supabase.rpc(includeCompanyTypes === true ? "get_company_employee_sale_request_history_v2" : "get_company_employee_sale_request_history", {
    p_company_id: scope.companyId, p_page: page,
  });
  if (!await verifySession() || !still()) return null;
  if (error) throw error;

  const ids = new Set();
  if (!Array.isArray(data) || data.length > PAGE_SIZE + 1 || data.some(row => {
    if (row?.company_id !== scope.companyId || row.employee_id !== scope.employeeId ||
        typeof row.request_id !== "string" || !row.request_id || ids.has(row.request_id) ||
        !isDate(row.sale_date) || (includeCompanyTypes === true
          ? Object.keys(row).length!==7 || !["company_id","employee_id","request_id","sale_date","sale_type","category_label","status"].every(key=>Object.hasOwn(row,key)) ||
            !isCompanySaleRequestType(row.sale_type,row.category_label)
          : !isLegacyCompanySaleRequestType(row.sale_type)) || !STATUSES.has(row.status)) return true;
    ids.add(row.request_id);
    return false;
  })) throw new Error("Sale requests do not match this workspace.");

  return {
    items: data.slice(0, PAGE_SIZE).map(({sale_date: date, sale_type: type, status, category_label}) =>
      includeCompanyTypes === true ? {date,type,status,categoryLabel:category_label} : {date,type,status}),
    page,
    hasNext: page < MAX_PAGE && data.length > PAGE_SIZE,
  };
}
