import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeGlobalUsername, validateMembership, isActiveMember,
  canManageMembers, canAccessCompanyResource, transitionMembership
} from "../platform/tenant-core.mjs";

const owner = { userId:"u-owner", companyId:"co-a", role:"owner", status:"active" };
const admin = { userId:"u-admin", companyId:"co-a", role:"admin", status:"active" };
const member = { userId:"u-member", companyId:"co-a", role:"member", status:"active" };
const otherMember = { userId:"u-other", companyId:"co-b", role:"member", status:"active" };

test("global username normalization is canonical and strict", () => {
  assert.equal(normalizeGlobalUsername("  Ahmed.Saad  "), "ahmed.saad");
  assert.throws(() => normalizeGlobalUsername("ab"));
  assert.throws(() => normalizeGlobalUsername("two words"));
});

test("team leader is a supported company membership role", () => {
  const leader = { userId: "u-leader", companyId: "co-a", role: "team_leader", status: "active" };
  assert.equal(validateMembership(leader).role, "team_leader");
  assert.equal(canManageMembers(leader, member), false);
});

test("membership requires stable user/company, role and state", () => {
  assert.equal(validateMembership(member).companyId, "co-a");
  assert.throws(() => validateMembership({ ...member, role:"superadmin" }));
  assert.throws(() => validateMembership({ ...member, status:"pending" }));
});

test("membership grants access only inside its active company", () => {
  assert.equal(canAccessCompanyResource(member, "co-a"), true);
  assert.equal(canAccessCompanyResource(member, "co-b"), false);
  assert.equal(canAccessCompanyResource({ ...member, status:"suspended" }, "co-a"), false);
});

test("member administration is same-company and role constrained", () => {
  assert.equal(canManageMembers(admin, member), true);
  assert.equal(canManageMembers(admin, otherMember), false);
  assert.equal(canManageMembers(member, admin), false);
  assert.equal(canManageMembers(admin, owner), false);
  assert.equal(canManageMembers(owner, admin), true);
});

test("membership lifecycle rejects invalid transitions and unauthorized actors", () => {
  assert.equal(transitionMembership({ ...member, status:"suspended" }, "active", owner).status, "active");
  assert.equal(transitionMembership({ ...member, status:"invited" }, "active", admin).status, "active");
  assert.throws(() => transitionMembership(member, "invited", owner));
  assert.throws(() => transitionMembership(member, "suspended", otherMember));
});

test("company membership cannot authorize access to another tenant", () => {
  assert.equal(isActiveMember(member, "co-a"), true);
  assert.equal(isActiveMember(member, "co-b"), false);
});
