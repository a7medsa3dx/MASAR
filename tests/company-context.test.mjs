import test from "node:test";
import assert from "node:assert/strict";
import {
  resolveCompanyContext, assertContextOwnsResource, canPerformCompanyAction
} from "../platform/company-context.mjs";

const identity = { userId: "person-1", username: "person.one", status: "active" };
const a = { userId: "person-1", companyId: "co-a", role: "owner", status: "active" };
const b = { userId: "person-1", companyId: "co-b", role: "member", status: "active" };

test("single active membership resolves without a company picker", () => {
  const result = resolveCompanyContext(identity, [a]);
  assert.equal(result.ok, true);
  assert.equal(result.companyId, "co-a");
});

test("multiple memberships require explicit company selection", () => {
  const result = resolveCompanyContext(identity, [a, b]);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "company_selection_required");
  assert.deepEqual(result.availableCompanyIds, ["co-a", "co-b"]);
  assert.equal(resolveCompanyContext(identity, [a, b], "co-b").membership.role, "member");
});

test("suspended global identity overrides every active membership", () => {
  const result = resolveCompanyContext({ ...identity, status: "suspended" }, [a], "co-a");
  assert.equal(result.ok, false);
  assert.equal(result.reason, "global_account_suspended");
});

test("suspended, foreign, and missing memberships cannot resolve", () => {
  assert.equal(resolveCompanyContext(identity, [{ ...a, status: "suspended" }]).reason, "no_active_membership");
  assert.equal(resolveCompanyContext(identity, [b], "co-a").reason, "no_active_membership_for_company");
  assert.throws(() => resolveCompanyContext(identity, [a, a]));
});

test("resource ownership is checked against resolved company context", () => {
  const context = resolveCompanyContext(identity, [a]);
  assert.equal(assertContextOwnsResource(context, "co-a"), true);
  assert.equal(assertContextOwnsResource(context, "co-b"), false);
  assert.equal(assertContextOwnsResource({ ...context, companyId: "co-b" }, "co-b"), false);
});

test("company action permissions follow the membership role, not global identity", () => {
  const owner = resolveCompanyContext(identity, [a]);
  assert.equal(canPerformCompanyAction(owner, "billing.manage"), true);
  const member = resolveCompanyContext(identity, [b], "co-b");
  assert.equal(canPerformCompanyAction(member, "company.read"), true);
  assert.equal(canPerformCompanyAction(member, "members.manage"), false);
  assert.equal(canPerformCompanyAction(member, "billing.manage"), false);
  assert.equal(canPerformCompanyAction(member, "unknown.action"), false);
});

test("company settings management is limited to owner and admin roles", () => {
  const owner = resolveCompanyContext(identity, [a]);
  const admin = resolveCompanyContext(identity, [{ ...a, role: "admin" }]);
  const manager = resolveCompanyContext(identity, [{ ...a, role: "manager" }]);
  const member = resolveCompanyContext(identity, [{ ...a, role: "member" }]);
  assert.equal(canPerformCompanyAction(owner, "company.settings.manage"), true);
  assert.equal(canPerformCompanyAction(admin, "company.settings.manage"), true);
  assert.equal(canPerformCompanyAction(manager, "company.settings.manage"), false);
  assert.equal(canPerformCompanyAction(member, "company.settings.manage"), false);
});
