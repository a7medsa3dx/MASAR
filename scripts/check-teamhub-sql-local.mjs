/**
 * Run all checked-in SQL fixture suites against their own temporary in-memory
 * databases. No Supabase CLI, service credentials, or server connection.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

if (process.argv.length !== 2) {
  console.error("Usage: node scripts/check-teamhub-sql-local.mjs (no database URL or other arguments).");
  process.exit(2);
}

const scripts = new URL("./", import.meta.url);
const fixtures = readdirSync(scripts)
  .filter(name => /^check-(?:workspace-drafts|profile-text-posts|profile-post-images|company-[a-z0-9-]+)-local\.mjs$/.test(name))
  .sort();
if (!fixtures.length || !fixtures.includes("check-workspace-drafts-local.mjs")) {
  console.error("No workspace SQL fixture found; run from a complete checkout.");
  process.exit(2);
}

// Pass only the optional local module override, not credentials or other
// external configuration. Each child creates its own default memory database.
const env = {};
for (const key of ["PATH", "SystemRoot", "TMPDIR", "TEMP", "TMP", "TEAMHUB_PGLITE_MODULE"]) {
  if (process.env[key]) env[key] = process.env[key];
}

const failures = [];
for (const fixture of fixtures) {
  console.log("\n[SQL fixture] " + fixture);
  const { status, signal, error } = spawnSync(
    process.execPath, [fileURLToPath(new URL(fixture, scripts))],
    { cwd: fileURLToPath(new URL("../", scripts)), env, stdio: "inherit", timeout: 60_000 }
  );
  if (status !== 0) {
    failures.push(fixture);
    console.error("[FAIL] " + fixture + ": " + (error?.message || signal || `exit ${status}`));
  }
}
console.log(`\nLocal SQL smoke: ${fixtures.length - failures.length}/${fixtures.length} suites passed.`);
console.log("Synthetic SQL fixtures only: no hosted Staging, real JWTs, deployment, or production verification.");
if (failures.length) {
  console.error("Failed suites: " + failures.join(", "));
  process.exitCode = 1;
}
