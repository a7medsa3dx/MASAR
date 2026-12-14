import test from "node:test";
import assert from "node:assert/strict";
import {
  canReadTenantRow, canWriteTenantRow, canLinkTenantRows,
  canManageTenantMember, canResetTenantEmployeePassword,
  canAccessTenantStorageObject
} from "../platform/tenant-boundary-policy.mjs";

const context = {
  identity: { userId: "owner-a", status: "active" },
  membership: { userId: "owner-a", companyId: "co-a", role: "owner", status: "active" }
};
const own = { id: "row-a", companyId: "co-a" };
const foreign = { id: "row-b", companyId: "co-b" };

test("tenant reads and writes reject forged or foreign company ownership", () => {
  assert.equal(canReadTenantRow(context, own), true);
  assert.equal(canReadTenantRow(context, foreign), false);
  assert.equal(canWriteTenantRow(context, { ...own, createdBy: "owner-a" }), true);
  assert.equal(canWriteTenantRow(context, { ...own, createdBy: "attacker" }), false);
  assert.equal(canReadTenantRow({ ...context, membership: { ...context.membership, status: "suspended" } }, own), false);
  assert.equal(canReadTenantRow({ ...context, identity: { ...context.identity, status: "suspended" } }, own), false);
});

test("parent and child rows must belong to the same active tenant", () => {
  assert.equal(canLinkTenantRows(context, own, { companyId: "co-a" }), true);
  assert.equal(canLinkTenantRows(context, own, foreign), false);
  assert.equal(canLinkTenantRows(context, foreign, foreign), false);
  assert.equal(canLinkTenantRows(context, own, { companyId: "co-a" }), true);
});

test("member administration is same-company, role-scoped and not self-service", () => {
  const employee = { userId: "employee-a", companyId: "co-a", role: "member", status: "active" };
  const otherTenant = { ...employee, companyId: "co-b" };
  const owner = { ...employee, role: "owner" };
  assert.equal(canManageTenantMember(context, employee), true);
  assert.equal(canManageTenantMember(context, otherTenant), false);
  assert.equal(canManageTenantMember(context, owner), true);
  assert.equal(canManageTenantMember(context, { ...employee, userId: "owner-a" }), false);
  const adminContext = { ...context, membership: { ...context.membership, role: "admin" } };
  assert.equal(canManageTenantMember(adminContext, owner), false);
});

test("password reset is limited to active employee memberships in the actor's company", () => {
  const employee = { userId: "employee-a", companyId: "co-a", role: "member", status: "active" };
  assert.equal(canResetTenantEmployeePassword(context, employee), true);
  assert.equal(canResetTenantEmployeePassword(context, { ...employee, companyId: "co-b" }), false);
  assert.equal(canResetTenantEmployeePassword(context, { ...employee, status: "suspended" }), false);
  assert.equal(canResetTenantEmployeePassword(context, { ...employee, role: "owner" }), false);
});

test("storage access is tenant-bound and conversation attachments require membership", () => {
  assert.equal(canAccessTenantStorageObject(context, own), true);
  assert.equal(canAccessTenantStorageObject(context, foreign), false);
  assert.equal(canAccessTenantStorageObject(context, {
    ...own, conversationId: "dm-1", conversationMemberIds: ["owner-a", "employee-a"]
  }), true);
  assert.equal(canAccessTenantStorageObject(context, {
    ...own, conversationId: "dm-1", conversationMemberIds: ["employee-a"]
  }), false);
});
