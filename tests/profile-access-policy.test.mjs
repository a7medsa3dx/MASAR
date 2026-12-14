import test from "node:test";
import assert from "node:assert/strict";
import {
  canReadCompanyProfile,
  canManageCompanyProfile,
  canUpdateOwnGlobalIdentity,
} from "../platform/profile-access-policy.mjs";

const owner = { userId: "owner-a", companyId: "co-a", role: "owner", accountStatus: "active", membershipStatus: "active" };
const admin = { ...owner, userId: "admin-a", role: "admin" };
const manager = { ...owner, userId: "manager-a", role: "manager" };
const employee = { ...owner, userId: "member-a", role: "member" };
const otherEmployee = { ...owner, userId: "member-b", role: "member" };

test("profile reads are self-only for members and company-scoped for owner/admin/manager", () => {
  assert.equal(canReadCompanyProfile(employee, employee), true);
  assert.equal(canReadCompanyProfile(employee, otherEmployee), false);
  assert.equal(canReadCompanyProfile(owner, employee), true);
  assert.equal(canReadCompanyProfile(admin, employee), true);
  assert.equal(canReadCompanyProfile(manager, employee), true);
  assert.equal(canReadCompanyProfile(manager, { ...employee, accountStatus: "suspended" }), true);
  assert.equal(canReadCompanyProfile({ ...employee, accountStatus: "suspended" }, employee), false);
  assert.equal(canReadCompanyProfile({ ...owner, companyId: "co-b" }, employee), false);
});

test("profile management is company-scoped and role-tiered", () => {
  assert.equal(canManageCompanyProfile(owner, employee), true);
  assert.equal(canManageCompanyProfile(owner, admin), true);
  assert.equal(canManageCompanyProfile(owner, { ...employee, role: "owner" }), false);
  assert.equal(canManageCompanyProfile(admin, employee), true);
  assert.equal(canManageCompanyProfile(admin, admin), false);
  assert.equal(canManageCompanyProfile(admin, { ...employee, role: "manager" }), false);
  assert.equal(canManageCompanyProfile(employee, otherEmployee), false);
});

test("inactive global accounts and memberships cannot read or manage company profiles", () => {
  assert.equal(canReadCompanyProfile({ ...owner, accountStatus: "suspended" }, employee), false);
  assert.equal(canReadCompanyProfile({ ...owner, membershipStatus: "suspended" }, employee), false);
  assert.equal(canManageCompanyProfile({ ...owner, membershipStatus: "suspended" }, employee), false);
});

test("global identity updates remain self-only", () => {
  assert.equal(canUpdateOwnGlobalIdentity(employee, "member-a"), true);
  assert.equal(canUpdateOwnGlobalIdentity(employee, "member-b"), false);
  assert.equal(canUpdateOwnGlobalIdentity({ ...employee, accountStatus: "suspended" }, "member-a"), false);
});
