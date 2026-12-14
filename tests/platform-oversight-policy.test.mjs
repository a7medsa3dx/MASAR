import test from "node:test";
import assert from "node:assert/strict";
import {
  canReadPlatformCompanyRegistry,
  canReadPlatformCompanyAggregates,
  canReadPlatformTenantRecords,
  projectPlatformCompanyMetadata,
  projectPlatformCompanyAggregates,
  PLATFORM_OVERSIGHT_CONTRACT,
} from "../platform/platform-oversight-policy.mjs";

const superAdmin = { userId: "platform-1", platformRole: "super_admin", status: "active" };
const tenantOwner = { userId: "owner-1", role: "owner", status: "active" };
const suspendedSuperAdmin = { ...superAdmin, status: "suspended" };

test("only an active platform super-admin can read the platform company registry", () => {
  assert.equal(canReadPlatformCompanyRegistry(superAdmin), true);
  assert.equal(canReadPlatformCompanyRegistry(tenantOwner), false);
  assert.equal(canReadPlatformCompanyRegistry(suspendedSuperAdmin), false);
  assert.equal(canReadPlatformCompanyRegistry({ ...superAdmin, platformRole: "owner" }), false);
});

test("platform company projection exposes registry metadata only", () => {
  const result = projectPlatformCompanyMetadata(superAdmin, {
    id: "company-1", name: "Example", slug: "example", status: "active",
    created_at: "2026-01-01", owner_email: "private@example.com",
    employee_rows: [{ full_name: "Private Person" }], sales_total: 999999,
  });
  assert.deepEqual(Object.keys(result).sort(), ["created_at", "id", "name", "slug", "status"]);
  assert.equal(result.owner_email, undefined);
  assert.equal(projectPlatformCompanyMetadata(tenantOwner, { id: "company-1" }), null);
});

test("platform oversight may expose only explicitly allowlisted aggregate metrics", () => {
  const result = projectPlatformCompanyAggregates(superAdmin, {
    active_member_count: 12, active_team_count: 3, storage_bytes: 2048,
    last_activity_at: "2026-12-08T10:00:00Z",
    employee_names: ["Private Person"], sales_by_employee: [{ amount: 100 }],
  });
  assert.deepEqual(Object.keys(result).sort(), [
    "active_member_count", "active_team_count", "last_activity_at", "storage_bytes",
  ]);
  assert.equal(result.sales_by_employee, undefined);
  assert.equal(projectPlatformCompanyAggregates(tenantOwner, { active_member_count: 1 }), null);
});

test("super-admin never receives tenant record access through platform oversight", () => {
  for (const resource of ["profiles", "employees", "attendance", "sales", "reports", "messages", "files"]) {
    assert.equal(canReadPlatformTenantRecords(superAdmin, resource), false);
  }
  assert.equal(PLATFORM_OVERSIGHT_CONTRACT.tenantRecordAccess, "denied");
  assert.equal(PLATFORM_OVERSIGHT_CONTRACT.companyMembershipRole, "not-applicable");
});
