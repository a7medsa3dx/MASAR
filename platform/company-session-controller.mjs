/**
 * In-memory company session controller for the TEAMHUB frontend.
 *
 * Keeps the active company in memory only. It never trusts local storage for
 * identity, role, or membership and always resolves selections through the
 * authenticated company-context Edge Function.
 */
import { requestCompanyContext } from "./company-session.mjs";

const freeze = value => Object.freeze(value);

function snapshot(state) {
  return freeze({
    status: state.status,
    active: state.active,
    companies: state.companies,
    reason: state.reason,
    error: state.error
  });
}

export function createCompanySessionController({ invoke, onChange = () => {} } = {}) {
  if (typeof invoke !== "function") throw new TypeError("invoke must be a function");
  if (typeof onChange !== "function") throw new TypeError("onChange must be a function");

  let revision = 0;
  let disposed = false;
  let refresh = null;
  let lastRefreshRevision = -1;
  let lastRefreshAt = -Infinity;
  let state = {
    status: "idle",
    active: null,
    companies: freeze([]),
    reason: null,
    error: null
  };

  const publish = () => {
    const current = snapshot(state);
    onChange(current);
    return current;
  };

  const setState = next => {
    state = { ...state, ...next };
    return publish();
  };

  async function resolve(companyId = null) {
    if (disposed) return snapshot(state);
    // During the initial chooser, other server-offered IDs may still be
    // offered after one company is denied; none of them grants access.
    const offered = companyId !== null && state.status === "selection_required" ? state.companies : [];
    const requestRevision = ++revision;
    setState({ status: "loading", active: null, reason: null, error: null });

    try {
      const result = await requestCompanyContext(invoke, companyId);
      if (disposed || requestRevision !== revision) return snapshot(state);

      if (result.ok) {
        // A valid membership in another workspace is not confirmation of the
        // company the user selected. Never open that workspace as a fallback.
        if (companyId !== null && result.actor.company_id !== companyId) {
          return setState({
            status: "error",
            active: null,
            companies: freeze([]),
            reason: "company_context_mismatch",
            error: null
          });
        }
        return setState({
          status: "ready",
          active: result,
          companies: result.available_companies,
          reason: null,
          error: null
        });
      }

      if (result.reason === "company_selection_required") {
        return setState({
          status: "selection_required",
          active: null,
          companies: result.companies,
          reason: result.reason,
          error: null
        });
      }

      if (["company_access_denied", "company_settings_not_ready"].includes(result.reason)) {
        const alternatives = offered.filter(company => company.id !== companyId);
        if (alternatives.length) {
          return setState({
            status: "selection_required",
            active: null,
            companies: freeze(alternatives),
            reason: result.reason,
            error: null
          });
        }
      }

      return setState({
        status: "error",
        active: null,
        companies: freeze([]),
        reason: result.reason || "company_context_unavailable",
        error: result.error || null
      });
    } catch (error) {
      if (disposed || requestRevision !== revision) return snapshot(state);
      return setState({
        status: "error",
        active: null,
        companies: freeze([]),
        reason: "company_context_request_failed",
        error
      });
    }
  }

  function revalidate({ force = false } = {}) {
    const previous = state.active;
    if (disposed || state.status !== "ready" || !previous) return Promise.resolve(snapshot(state));
    const currentRevision = revision;
    if (refresh?.revision === currentRevision) return refresh.promise;
    const now = Date.now();
    if (!force && lastRefreshRevision === currentRevision && now - lastRefreshAt < 5000) {
      return Promise.resolve(snapshot(state));
    }
    lastRefreshAt = now;
    lastRefreshRevision = currentRevision;
    const request = { revision: currentRevision, promise: null };
    refresh = request;
    const isCurrent = () => !disposed && revision === currentRevision && state.active === previous;
    request.promise = Promise.resolve().then(async () => {
      if (!isCurrent()) return snapshot(state);
      // A transport outage does not invent a suspension. All writes still
      // require current authorization on the server.
      let result;
      try {
        result = await requestCompanyContext(invoke, previous.actor.company_id);
      } catch (_) {
        return snapshot(state);
      }
      if (!isCurrent()) return snapshot(state);
      if (!result.ok && result.reason === "company_context_request_failed") return snapshot(state);
      if (result.ok && result.actor.company_id === previous.actor.company_id &&
          result.actor.user_id === previous.actor.user_id) {
        if (JSON.stringify(result) === JSON.stringify(previous)) return snapshot(state);
        return setState({ active: result, companies: result.available_companies });
      }
      return setState({
        status: "error",
        active: null,
        companies: freeze([]),
        reason: result.ok ? "company_context_mismatch" : result.reason,
        error: result.error || null
      });
    }).finally(() => {
      if (refresh === request) refresh = null;
    });
    return request.promise;
  }

  return Object.freeze({
    revalidate,
    getSnapshot: () => snapshot(state),
    load: () => resolve(null),
    selectCompany: companyId => {
      if (typeof companyId !== "string" || !companyId.trim()) {
        return Promise.reject(new TypeError("companyId must be a non-empty string"));
      }
      // A selection is accepted only if the server previously offered it.
      // Invalidate pending resolutions even for a rejected selection so an
      // older response cannot silently replace the latest user decision.
      if (!state.companies.some(company => company.id === companyId)) {
        revision++;
        return Promise.resolve(setState({
          status: "error",
          active: null,
          reason: "company_not_available",
          error: null
        }));
      }
      return resolve(companyId);
    },
    reset: () => {
      revision++;
      return setState({
        status: "idle",
        active: null,
        companies: freeze([]),
        reason: null,
        error: null
      });
    },
    dispose: () => {
      disposed = true;
      revision++;
    }
  });
}
