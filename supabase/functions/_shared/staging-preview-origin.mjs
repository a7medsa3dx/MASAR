/** Optional browser origin for an explicitly paired, hosted staging backend. */
const PRODUCTION_BACKEND = "https://xksqddhhnrpmutkxjjaj.supabase.co";
const STAGING_APP = /^https:\/\/(?:[a-z0-9]+(?:-[a-z0-9]+)*-)?(?:staging|stage|qa|preview)(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?\.pages\.dev$/;
const SUPABASE_ORIGIN = /^https:\/\/[a-z]{20}\.supabase\.co$/;

/** @param {unknown} configuredApp @param {unknown} configuredBackend @param {unknown} runtimeBackend */
export function stagingPreviewOrigin(configuredApp, configuredBackend, runtimeBackend) {
  if (typeof configuredApp !== "string" || typeof configuredBackend !== "string" ||
      !STAGING_APP.test(configuredApp) || !SUPABASE_ORIGIN.test(configuredBackend) ||
      configuredBackend === PRODUCTION_BACKEND || runtimeBackend !== configuredBackend) return null;
  return configuredApp;
}

/** @param {(name: string) => string | undefined} getEnv */
export function allowStagingPreviewOrigin(getEnv) {
  return stagingPreviewOrigin(
    getEnv("TEAMHUB_STAGING_PREVIEW_ORIGIN"),
    getEnv("TEAMHUB_STAGING_SUPABASE_ORIGIN"),
    getEnv("SUPABASE_URL"),
  );
}
