/**
 * Platform-level oversight policy for TEAMHUB PRO.
 *
 * Super-admin is a platform identity, never a company_memberships role.
 * This module defines a UI/domain contract only. Production enforcement must
 * live in trusted server endpoints and database policies; never trust a
 * browser-supplied platformRole or use this module as authorization.
 */

const PLATFORM_OVERSIGHT_FIELDS = Object.freeze([
  "id",
  "name",
  "slug",
  "status",
  "created_at",
]);

const AGGREGATE_OVERSIGHT_FIELDS = Object.freeze([
  "active_member_count",
  "active_team_count",
  "storage_bytes",
  "last_activity_at",
]);

function isActivePlatformSuperAdmin(identity) {
  return Boolean(
    identity &&
    identity.status === "active" &&
    identity.platformRole === "super_admin"
  );
}

/** Platform super-admin may see the company registry, not its workspace data. */
export function canReadPlatformCompanyRegistry(identity) {
  return isActivePlatformSuperAdmin(identity);
}

/** Only coarse, non-identifying operational aggregates are in the oversight scope. */
export function canReadPlatformCompanyAggregates(identity) {
  return isActivePlatformSuperAdmin(identity);
}

/** Platform oversight must never grant access to tenant-owned records. */
export function canReadPlatformTenantRecords(_identity, _resource) {
  return false;
}

export function projectPlatformCompanyMetadata(identity, company) {
  if (!canReadPlatformCompanyRegistry(identity) || !company || typeof company !== "object") {
    return null;
  }
  return Object.freeze(Object.fromEntries(
    PLATFORM_OVERSIGHT_FIELDS
      .filter((field) => Object.hasOwn(company, field))
      .map((field) => [field, company[field]])
  ));
}

export function projectPlatformCompanyAggregates(identity, metrics) {
  if (!canReadPlatformCompanyAggregates(identity) || !metrics || typeof metrics !== "object") {
    return null;
  }
  return Object.freeze(Object.fromEntries(
    AGGREGATE_OVERSIGHT_FIELDS
      .filter((field) => Object.hasOwn(metrics, field))
      .map((field) => [field, metrics[field]])
  ));
}

export const PLATFORM_OVERSIGHT_CONTRACT = Object.freeze({
  registryFields: PLATFORM_OVERSIGHT_FIELDS,
  aggregateFields: AGGREGATE_OVERSIGHT_FIELDS,
  tenantRecordAccess: "denied",
  companyMembershipRole: "not-applicable",
});
