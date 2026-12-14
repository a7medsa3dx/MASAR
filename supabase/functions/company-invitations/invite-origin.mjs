const PRIMARY_APP = "https://teamhub-pro.pages.dev";
const LEGACY_APP = "https://el-lithy-group.pages.dev";
const PRODUCTION_BACKEND = /^https:\/\/xksqddhhnrpmutkxjjaj\.supabase\.co\/?$/;
const LOOPBACK_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost):[1-9][0-9]{0,4}$/;

function canonicalOrigin(value) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return value === url.origin || value === url.origin + "/" ? url.origin : null;
  } catch {
    return null;
  }
}

/** Resolve the destination before consuming any invitation write. No hosted preview may use a live app URL. */
export function companyInviteOrigin(backend, configuredApp, stagedOrigin) {
  const app = canonicalOrigin(configuredApp);
  if (PRODUCTION_BACKEND.test(backend)) {
    if (!configuredApp) return PRIMARY_APP;
    return app === PRIMARY_APP || app === LEGACY_APP ? app : null;
  }
  if (stagedOrigin) return !configuredApp || app === stagedOrigin ? stagedOrigin : null;
  const localBackend = canonicalOrigin(backend);
  if (localBackend && app && LOOPBACK_ORIGIN.test(localBackend) && LOOPBACK_ORIGIN.test(app)) return app;
  return null;
}
