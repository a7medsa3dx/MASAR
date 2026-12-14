/**
 * Compatibility bridge for the existing single-file TEAMHUB application.
 *
 * It is opt-in and disabled unless TEAMHUB_COMPANY_CONTEXT_ENABLED === true.
 * It never rewrites legacy APP.profile, role, employee_code, or data queries.
 * The switch must remain off until the approved tenant migrations and the
 * company-context Edge Function have been deployed and verified in staging.
 */
import { createAuthenticatedCompanySession } from "./company-session-runtime.mjs";

export function bootLegacyCompanySession({
  windowRef = globalThis.window,
  supabase = windowRef?.db,
  enabled = windowRef?.TEAMHUB_COMPANY_CONTEXT_ENABLED === true,
  onChange = () => {}
} = {}) {
  if (!enabled) {
    return Object.freeze({
      enabled: false,
      getSnapshot: () => Object.freeze({ authStatus: "disabled", userId: null, company: null }),
      start: async () => Object.freeze({ authStatus: "disabled", userId: null, company: null }),
      revalidate: async () => null,
      selectCompany: () => Promise.reject(new Error("Company context is not enabled")),
      stop: () => {}
    });
  }

  if (!windowRef || typeof windowRef !== "object") {
    throw new TypeError("A window reference is required when company context is enabled");
  }

  let stopped = false;
  const publish = snapshot => {
    if (stopped) return;
    windowRef.TEAMHUB_COMPANY_SESSION_STATE = snapshot;
    try {
      if (typeof windowRef.dispatchEvent === "function" &&
          typeof windowRef.CustomEvent === "function") {
        windowRef.dispatchEvent(new windowRef.CustomEvent("teamhub:company-session-change", {
          detail: snapshot
        }));
      }
    } catch (_) {
      // State remains available through the namespaced snapshot even if events are unavailable.
    }
    onChange(snapshot);
  };

  const runtime = createAuthenticatedCompanySession({ supabase, onChange: publish });
  const refreshIfVisible = () => {
    if (windowRef.document?.visibilityState === "hidden") return;
    void runtime.revalidate().catch(() => {});
  };
  windowRef.addEventListener?.("focus", refreshIfVisible);
  windowRef.document?.addEventListener?.("visibilitychange", refreshIfVisible);
  const api = Object.freeze({
    enabled: true,
    getSnapshot: runtime.getSnapshot,
    start: () => runtime.start(),
    revalidate: options => runtime.revalidate(options),
    reloadCompanyChoices: () => runtime.reloadCompanyChoices(),
    selectCompany: companyId => runtime.selectCompany(companyId),
    stop: () => {
      if (stopped) return;
      stopped = true;
      windowRef.removeEventListener?.("focus", refreshIfVisible);
      windowRef.document?.removeEventListener?.("visibilitychange", refreshIfVisible);
      runtime.stop();
      if (windowRef.TEAMHUB_COMPANY_SESSION === api) {
        delete windowRef.TEAMHUB_COMPANY_SESSION;
      }
      delete windowRef.TEAMHUB_COMPANY_SESSION_STATE;
    }
  });

  windowRef.TEAMHUB_COMPANY_SESSION = api;
  return api;
}
