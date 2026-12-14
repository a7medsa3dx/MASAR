import test from "node:test";
import assert from "node:assert/strict";
import {
  hasActiveCompanyContext,
  canManageCompanySettings,
  canAggregateCompanySales,
  canAssignCustomers,
  canApproveCompanySale,
  canStartCompanyPolicyVote,
  canListCompanyColleague,
} from "../platform/rpc-tenant-policy.mjs";

const owner = { userId:"owner-a", companyId:"co-a", role:"owner", accountStatus:"active", membershipStatus:"active" };
const admin = { ...owner, userId:"admin-a", role:"admin" };
const member = { ...owner, userId:"member-a", role:"member" };
const target = { userId:"member-b", companyId:"co-a", role:"member", status:"active" };
const customer = { id:"customer-a", companyId:"co-a", status:"active" };

test("only active memberships can resolve an explicit matching company", () => {
  assert.equal(hasActiveCompanyContext(owner, "co-a"), true);
  assert.equal(hasActiveCompanyContext(owner, "co-b"), false);
  assert.equal(hasActiveCompanyContext({ ...owner, membershipStatus:"suspended" }, "co-a"), false);
  assert.equal(hasActiveCompanyContext({ ...owner, accountStatus:"suspended" }, "co-a"), false);
});

test("company settings and aggregate sales require owner/admin in that company", () => {
  assert.equal(canManageCompanySettings(owner, "co-a"), true);
  assert.equal(canManageCompanySettings(admin, "co-a"), true);
  assert.equal(canManageCompanySettings(member, "co-a"), false);
  assert.equal(canAggregateCompanySales(owner, "co-b"), false);
});

test("customer assignment rejects cross-company customers and targets", () => {
  assert.equal(canAssignCustomers(owner, "co-a", target, [customer]), true);
  assert.equal(canAssignCustomers(owner, "co-a", { ...target, companyId:"co-b" }, [customer]), false);
  assert.equal(canAssignCustomers(owner, "co-a", target, [customer, { ...customer, companyId:"co-b" }]), false);
  assert.equal(canAssignCustomers(admin, "co-a", target, [{ ...customer, status:"archived" }]), false);
});

test("sale approval requires request, employee and customer to share company", () => {
  const request = { companyId:"co-a", status:"pending", employeeId:"member-b" };
  assert.equal(canApproveCompanySale(owner, "co-a", request, target, customer), true);
  assert.equal(canApproveCompanySale(owner, "co-a", { ...request, companyId:"co-b" }, target, customer), false);
  assert.equal(canApproveCompanySale(owner, "co-a", request, { ...target, userId:"member-c" }, customer), false);
  assert.equal(canApproveCompanySale(owner, "co-a", request, target, { ...customer, companyId:"co-b" }), false);
});

test("policy votes cannot mix proposals, releases or voters from other companies", () => {
  const proposal = { companyId:"co-a", status:"draft", baseReleaseId:"release-a" };
  const release = { id:"release-a", companyId:"co-a", status:"published" };
  const voters = [{ companyId:"co-a", status:"active", role:"member" }];
  assert.equal(canStartCompanyPolicyVote(owner, "co-a", proposal, release, voters), true);
  assert.equal(canStartCompanyPolicyVote(owner, "co-a", { ...proposal, companyId:"co-b" }, release, voters), false);
  assert.equal(canStartCompanyPolicyVote(owner, "co-a", proposal, { ...release, companyId:"co-b" }, voters), false);
  assert.equal(canStartCompanyPolicyVote(owner, "co-a", proposal, release, [...voters, { ...voters[0], companyId:"co-b" }]), false);
});

test("colleague discovery requires same-company membership and explicit directory visibility", () => {
  const profile = { userId:"member-b", accountStatus:"active", directoryVisible:true };
  assert.equal(canListCompanyColleague(member, target, profile), true);
  assert.equal(canListCompanyColleague(member, { ...target, companyId:"co-b" }, profile), false);
  assert.equal(canListCompanyColleague(member, target, { ...profile, directoryVisible:false }), false);
  assert.equal(canListCompanyColleague(member, target, { ...profile, userId:member.userId }), false);
});
