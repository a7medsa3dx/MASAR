import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeEmployeeCode, validateGlobalIdentity, assertGlobalUsernamesUnique,
  assertMembershipPairsUnique, assertEmployeeCodesUniquePerCompany,
  canUseCompany, canInviteRole, canRemoveMembership, describeAccessState
} from "../platform/identity-contract.mjs";

const identity = { userId: "u-1", username: "Ahmed.Saad", status: "active" };
const member = { userId: "u-1", companyId: "co-a", role: "member", status: "active", employeeCode: "emp001" };
const owner = { userId: "u-owner", companyId: "co-a", role: "owner", status: "active" };
const admin = { userId: "u-admin", companyId: "co-a", role: "admin", status: "active" };

test("global identity is canonical and has independent active/suspended state", () => {
  assert.equal(validateGlobalIdentity(identity).username, "ahmed.saad");
  assert.equal(validateGlobalIdentity({ ...identity, status: "suspended" }).status, "suspended");
  assert.throws(() => validateGlobalIdentity({ ...identity, status: "left" }));
});

test("global usernames are unique after canonical normalization", () => {
  assert.equal(assertGlobalUsernamesUnique([identity, { userId: "u-2", username: "other.user" }]), true);
  assert.throws(() => assertGlobalUsernamesUnique([identity, { userId: "u-2", username: " AHMED.SAAD " }]));
});

test("one user may hold many company memberships but only one pair per company", () => {
  assert.equal(assertMembershipPairsUnique([member, { ...member, companyId: "co-b", employeeCode: "emp001" }]), true);
  assert.throws(() => assertMembershipPairsUnique([member, { ...member, role: "manager" }]));
});

test("employee codes are unique within a company, not globally", () => {
  assert.equal(normalizeEmployeeCode(" emp001 "), "EMP001");
  assert.equal(assertEmployeeCodesUniquePerCompany([
    member, { ...member, userId: "u-2", companyId: "co-b" }
  ]), true);
  assert.throws(() => assertEmployeeCodesUniquePerCompany([
    member, { ...member, userId: "u-2", employeeCode: " EMP001 " }
  ]));
});

test("global suspension overrides active company membership", () => {
  assert.equal(canUseCompany(identity, member, "co-a"), true);
  assert.equal(canUseCompany({ ...identity, status: "suspended" }, member, "co-a"), false);
  assert.equal(canUseCompany(identity, { ...member, status: "suspended" }, "co-a"), false);
  assert.equal(describeAccessState({ ...identity, status: "suspended" }, member, "co-a"), "global_account_suspended");
  assert.equal(describeAccessState(identity, { ...member, status: "suspended" }, "co-a"), "membership_suspended");
});

test("role invitation and last-owner protections are explicit", () => {
  assert.equal(canInviteRole(owner, "owner"), true);
  assert.equal(canInviteRole(admin, "owner"), false);
  assert.equal(canInviteRole(admin, "member"), true);
  assert.equal(canInviteRole({ ...admin, status: "suspended" }, "member"), false);
  assert.equal(canRemoveMembership(owner, 1), false);
  assert.equal(canRemoveMembership(owner, 2), true);
  assert.equal(canRemoveMembership(member, 0), true);
});
