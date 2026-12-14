/**
 * Auth lifecycle bridge for the TEAMHUB company session.
 *
 * The Supabase Auth session is used only to detect signed-in identity changes.
 * Company membership, role and active-company authorization are always resolved
 * by the authenticated company-context Edge Function.
 */
import { createCompanySessionController } from "./company-session-controller.mjs";

const freeze = value => Object.freeze(value);

export function createAuthenticatedCompanySession({ supabase, onChange = () => {} } = {}) {
  if (!supabase?.auth || typeof supabase.auth.getSession !== "function" ||
      typeof supabase.auth.onAuthStateChange !== "function" ||
      typeof supabase.functions?.invoke !== "function") {
    throw new TypeError("A Supabase client with auth and functions APIs is required");
  }
  if (typeof onChange !== "function") throw new TypeError("onChange must be a function");

  let started = false;
  let stopped = false;
  let subscription = null;
  let userId = null;
  let authEventRevision = 0;
  let pendingResolution = Promise.resolve();
  let state = { authStatus: "idle", userId: null, company: null };

  const publish = () => {
    const value = freeze({
      authStatus: state.authStatus,
      userId: state.userId,
      company: companyController.getSnapshot()
    });
    onChange(value);
    return value;
  };

  const getSnapshot = () => freeze({
    authStatus: state.authStatus,
    userId: state.userId,
    company: companyController.getSnapshot()
  });

  const companyController = createCompanySessionController({
    invoke: async (name, options) => {
      // Bind each response to the identity that initiated the request. The
      // controller revision protects account switches; this check also rejects
      // a malformed server response carrying another user's actor context.
      const expectedUserId = userId;
      const result = await supabase.functions.invoke(name, options);
      const actorUserId = result?.data?.actor?.user_id;
      if (result?.data?.success === true &&
          (typeof expectedUserId !== "string" || actorUserId !== expectedUserId)) {
        return { data: { code: "AUTH_CONTEXT_MISMATCH" }, error: null };
      }
      return result;
    },
    onChange: () => {
      if (!stopped && state.authStatus === "authenticated") publish();
    }
  });

  function applySession(session) {
    if (stopped) return;
    const nextUserId = typeof session?.user?.id === "string" ? session.user.id : null;

    if (!nextUserId) {
      const changed = userId !== null || state.authStatus !== "unauthenticated";
      userId = null;
      pendingResolution = Promise.resolve();
      state = { authStatus: "unauthenticated", userId: null, company: null };
      if (changed) companyController.reset();
      publish();
      return;
    }

    // Token refreshes for the same account do not needlessly reload company context.
    if (userId === nextUserId && state.authStatus === "authenticated") return;

    userId = nextUserId;
    state = { authStatus: "authenticated", userId: nextUserId, company: null };
    companyController.reset();
    publish();
    pendingResolution = companyController.load();
    return pendingResolution;
  }

  function failAuth(error) {
    if (stopped) return;
    userId = null;
    state = { authStatus: "error", userId: null, company: null, error };
    companyController.reset();
    publish();
  }

  return Object.freeze({
    getSnapshot,

    async start() {
      if (stopped) throw new Error("Company session runtime has been stopped");
      if (started) return getSnapshot();
      started = true;
      // The subscription may report an auth event before returning.
      const observedAuthRevision = authEventRevision;

      try {
        const authResult = supabase.auth.onAuthStateChange((_event, session) => {
          // Keep the callback synchronous; do not await Supabase work inside it.
          authEventRevision++;
          void applySession(session);
        });
        subscription = authResult?.data?.subscription || authResult?.subscription || null;
      } catch (error) {
        failAuth(error);
        return getSnapshot();
      }

      let result;
      try {
        result = await supabase.auth.getSession();
      } catch (error) {
        result = { error };
      }
      if (stopped) return getSnapshot();
      // A newer auth event wins even when the older storage read rejected.
      if (authEventRevision !== observedAuthRevision) {
        await pendingResolution;
      } else if (result?.error) {
        failAuth(result.error);
      } else {
        await applySession(result?.data?.session || null);
      }
      return getSnapshot();
    },

    revalidate(options) {
      if (stopped || state.authStatus !== "authenticated") return Promise.resolve(getSnapshot().company);
      return companyController.revalidate(options);
    },

    reloadCompanyChoices() {
      if(stopped||state.authStatus!=="authenticated")return Promise.resolve(getSnapshot().company);
      const current=companyController.getSnapshot();
      return current.status==="ready"&&current.active?companyController.revalidate({force:true}):companyController.load();
    },

    selectCompany(companyId) {
      if (stopped) return Promise.reject(new Error("Company session runtime has been stopped"));
      if (state.authStatus !== "authenticated") {
        return Promise.reject(new Error("An authenticated session is required"));
      }
      return companyController.selectCompany(companyId);
    },

    stop() {
      if (stopped) return;
      stopped = true;
      try { subscription?.unsubscribe?.(); } catch (_) {}
      subscription = null;
      userId = null;
      // Clear the in-memory tenant snapshot before disposing the controller.
      // This also invalidates any in-flight company-context response.
      companyController.reset();
      companyController.dispose();
      state = { authStatus: "stopped", userId: null, company: null };
    }
  });
}
