/**
 * Stable facade for the legacy TEAMHUB entrypoint.
 *
 * The provider exposes one immutable snapshot containing the authenticated
 * company session and a fail-closed dashboard decision. It remains disabled
 * by default and does not rewrite APP.profile or authorize legacy data calls.
 * Enabling it is unsafe until the tenant schema, RLS, Edge Functions, account
 * backfill, and frontend resource cutover have been verified in staging.
 */
import { bootLegacyCompanySession } from "./legacy-app-company-session.mjs";
import { resolveCompanyDashboardGate } from "./company-dashboard-gate.mjs";

function freeze(value) {
  return Object.freeze(value);
}

export function createCompanyContextProvider({
  windowRef = globalThis.window,
  supabase = windowRef?.db,
  enabled = windowRef?.TEAMHUB_COMPANY_CONTEXT_ENABLED === true,
  onChange = () => {}
} = {}) {
  if (typeof onChange !== "function") {
    throw new TypeError("onChange must be a function");
  }

  let stopped = false;
  let bridge;

  function getSnapshot() {
    const session = bridge.getSnapshot();
    const gate = bridge.enabled
      ? resolveCompanyDashboardGate(session)
      : freeze({
          decision: "disabled",
          allowed: false,
          reason: "company_context_disabled",
          companyId: null,
          role: null
        });

    return freeze({
      enabled: bridge.enabled,
      authStatus: session.authStatus,
      userId: session.userId,
      company: session.company,
      gate
    });
  }

  function publish() {
    if (stopped) return getSnapshot();
    const snapshot = getSnapshot();
    onChange(snapshot);
    return snapshot;
  }

  bridge = bootLegacyCompanySession({
    windowRef,
    supabase,
    enabled,
    onChange: publish
  });

  return freeze({
    enabled: bridge.enabled,
    getSnapshot,
    async start() {
      if (stopped) throw new Error("Company context provider has been stopped");
      if (!bridge.enabled) return getSnapshot();
      await bridge.start();
      return getSnapshot();
    },
    async revalidate() {
      if (stopped || !bridge.enabled) return getSnapshot();
      await bridge.revalidate({ force: true });
      return getSnapshot();
    },
    async reloadCompanyChoices() {
      if(stopped||!bridge.enabled)return getSnapshot();
      await bridge.reloadCompanyChoices();
      return getSnapshot();
    },
    async selectCompany(companyId) {
      if (stopped) throw new Error("Company context provider has been stopped");
      if (!bridge.enabled) throw new Error("Company context is disabled");
      await bridge.selectCompany(companyId);
      return getSnapshot();
    },
    stop() {
      if (stopped) return;
      stopped = true;
      bridge.stop();
    }
  });
}
