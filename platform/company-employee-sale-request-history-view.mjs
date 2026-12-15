import {
  captureEmployeeSaleRequestHistoryScope,
  loadEmployeeSaleRequestHistory,
} from "./company-employee-sale-request-history-client.mjs";

import {companySaleRequestTypeLabel} from "./company-sale-request-type.mjs";

import {PENDING_SALE_CONFIRMED} from "./company-employee-pending-sale-submit-view.mjs";

const CONTEXT_EVENT = "teamhub:company-context-change";
const LABELS = {
  pending: ["معلّق", "Pending"], recorded: ["اتسجّل", "Recorded"], rejected: ["مرفوض", "Rejected"],
};

export function installEmployeeSaleRequestHistory({
  windowRef = globalThis.window, provider, supabase,
  enabled = windowRef?.TEAMHUB_EMPLOYEE_SALE_REQUEST_HISTORY_ENABLED === true,
} = {}) {
  if (enabled !== true || provider?.enabled !== true || !supabase?.auth?.getSession ||
      typeof supabase.rpc !== "function") return null;
  const doc = windowRef.document, section = doc?.getElementById("employeeDashboardSection");
  const tab = section?.querySelector('.emp-tab[data-tab="today"]');
  if (!tab) return null;

  const el = tag => doc.createElement(tag);
  const panel = el("details"), heading = el("summary"), status = el("p"), list = el("ul");
  const previous = el("button"), next = el("button"), reload = el("button");
  panel.hidden = true;
  panel.dataset.employeeSaleRequestHistory = "";
  panel.className = "card";
  panel.style.gridColumn = "1/-1";
  status.setAttribute("role", "status");
  for (const button of [previous, next, reload]) {
    button.type = "button";
    button.className = "btn sec";
  }
  panel.append(heading, status, list, previous, next, reload);
  tab.append(panel);

  let stopped = false, revision = 0, page = 0, scope = null, lastLocale;
  const locale = () => (windowRef.getAppLocale?.() ?? doc.documentElement.lang) === "en" ? "en" : "ar";
  const tr = (ar, en) => locale() === "en" ? en : ar;
  const visible = () => !section.hidden && !section.classList.contains("hidden") &&
    tab.classList.contains("on") && doc.body?.dataset.preview !== "1";
  const eligible = () => visible() && scope?.isCurrent() && windowRef.APP?.profile?.id === scope.employeeId;
  const label = () => {
    heading.textContent = tr("حالة طلبات تسجيل البيع", "Sale request history");
    previous.textContent = tr("السابق", "Previous");
    next.textContent = tr("التالي", "Next");
    reload.textContent = tr("تحديث", "Refresh");
  };
  function clear() {
    ++revision;
    status.textContent = "";
    list.replaceChildren();
    previous.hidden = next.hidden = true;
    reload.disabled = false;
  }
  async function load(target) {
    clear();
    if (stopped || !panel.open || !eligible()) return;
    const ticket = revision, activeScope = scope;
    const current = () => !stopped && panel.open && eligible() && scope === activeScope && revision === ticket;
    status.textContent = tr("جارٍ تحميل طلباتك…", "Loading your sale requests…");
    reload.disabled = true;
    try {
      const result = await loadEmployeeSaleRequestHistory({supabase, scope: activeScope, page: target, current,
        includeCompanyTypes:windowRef.TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED===true});
      if (!current() || !result) return;
      page = result.page;
      for (const item of result.items) {
        const line = el("li");
        line.textContent = item.date + " · " + companySaleRequestTypeLabel(item.type,item.categoryLabel??null,tr) + " · " + tr(...LABELS[item.status]);
        list.append(line);
      }
      status.textContent = result.items.length ? "" : tr("لا توجد طلبات بيع في الصفحة دي.", "No sale requests on this page.");
      previous.hidden = page === 0;
      next.hidden = !result.hasNext;
    } catch {
      if (current()) {
        status.textContent = tr("تعذر تحميل طلبات البيع للشركة دي.", "Could not load sale requests for this workspace.");
      }
    } finally {
      if (current()) reload.disabled = false;
    }
  }
  function sync() {
    if (stopped) return;
    if (!eligible()) {
      scope = null;
      panel.open = false;
      page = 0;
      clear();
      if (visible()) {
        try {
          scope = captureEmployeeSaleRequestHistoryScope(provider, windowRef.APP?.profile?.id);
        } catch {
          // Wait for the employee's verified workspace.
        }
      }
    }
    const show = Boolean(eligible());
    panel.hidden = !show;
    panel.style.display = show ? "" : "none";
    const lang = locale();
    if (lang !== lastLocale) {
      lastLocale = lang;
      label();
      if (panel.open && show) void load(page);
    }
  }

  panel.addEventListener("toggle", () => {
    if (panel.open) void load(0);
    else clear();
  });
  previous.addEventListener("click", () => load(page - 1));
  next.addEventListener("click", () => load(page + 1));
  reload.addEventListener("click", () => load(page));
  const observer = typeof windowRef.MutationObserver === "function" ? new windowRef.MutationObserver(sync) : null;
  observer?.observe(section, {attributes: true, attributeFilter: ["class", "hidden"]});
  observer?.observe(tab, {attributes: true, attributeFilter: ["class"]});
  if (doc.body) observer?.observe(doc.body, {attributes: true, attributeFilter: ["data-preview"]});
  observer?.observe(doc.documentElement, {attributes: true, attributeFilter: ["lang"]});
  const refreshAfterSubmission=({detail}={})=>{
    if(!stopped&&panel.open&&eligible()&&detail?.companyId===scope.companyId&&detail.employeeId===scope.employeeId&&
      windowRef.TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED===true)void load(0);
  };
  windowRef.addEventListener(CONTEXT_EVENT, sync);
  windowRef.addEventListener(PENDING_SALE_CONFIRMED,refreshAfterSubmission);
  sync();
  return Object.freeze({destroy() {
    stopped = true;
    clear();
    observer?.disconnect();
    panel.remove();
    windowRef.removeEventListener(CONTEXT_EVENT, sync);
    windowRef.removeEventListener(PENDING_SALE_CONFIRMED,refreshAfterSubmission);
  }});
}
