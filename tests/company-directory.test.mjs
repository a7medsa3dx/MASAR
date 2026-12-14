import test from "node:test";
import assert from "node:assert/strict";
import { buildCompanyDirectory } from "../platform/company-directory.mjs";

const actor = {
  userId: "user-a",
  accountStatus: "active",
  companyId: "company-a",
  membershipStatus: "active",
  role: "owner",
};
const company = { id: "company-a", status: "active" };
const memberships = [
  { user_id: "user-a", company_id: "company-a", status: "active", employee_directory_consent: true, role: "owner", employee_code: "A-001", display_name: "Owner" },
  { user_id: "user-b", company_id: "company-a", status: "active", employee_directory_consent: true, role: "member", employee_code: "A-002", display_name: "Employee B", job_title: "Sales" },
  { user_id: "user-c", company_id: "company-b", status: "active", employee_directory_consent: true, role: "member", employee_code: "B-001" },
  { user_id: "user-d", company_id: "company-a", status: "suspended", employee_directory_consent: true, role: "member", employee_code: "A-004" },
];
const profilesById = {
  "user-a": { id: "user-a", active: true, account_status: "active", username: "owner", full_name: "Global Owner", avatar_url: "https://cdn.example/a.png", employee_code: "LEGACY-A" },
  "user-b": { id: "user-b", active: true, account_status: "active", username: "employee", full_name: "Global B", employee_code: "LEGACY-B" },
  "user-c": { id: "user-c", active: true, account_status: "active", username: "other-company" },
  "user-d": { id: "user-d", active: true, account_status: "active", username: "suspended-member" },
};

test("returns only active members of the actor's selected company", () => {
  const result = buildCompanyDirectory({ actor, company, memberships, profilesById });
  assert.equal(result.ok, true);
  assert.equal(result.company_id, "company-a");
  assert.deepEqual(result.employees.map(row => row.user_id), ["user-b", "user-a"]);
  assert.equal(result.employees[1].employee_code, "A-001");
  assert.equal(result.employees[0].employee_code, "A-002");
});

test("uses membership employment fields and never leaks legacy profile employee fields", () => {
  const result = buildCompanyDirectory({ actor, company, memberships, profilesById });
  const employee = result.employees.find(row => row.user_id === "user-b");
  assert.equal(employee.employee_code, "A-002");
  assert.equal(employee.display_name, "Employee B");
  assert.equal(employee.job_title, "Sales");
  assert.equal("full_name" in employee, false);
});

test("fails closed for inactive actors or a mismatched company", () => {
  assert.equal(buildCompanyDirectory({
    actor: { ...actor, accountStatus: "suspended" }, company, memberships, profilesById
  }).reason, "active_actor_required");
  assert.equal(buildCompanyDirectory({
    actor, company: { ...company, id: "company-b" }, memberships, profilesById
  }).reason, "active_company_required");
});

test("omits identities without an active global account and ignores duplicate memberships", () => {
  const result = buildCompanyDirectory({
    actor, company,
    memberships: [
      ...memberships,
      memberships[1],
      { user_id: "user-e", company_id: "company-a", status: "active", employee_directory_consent: true, role: "member" },
    ],
    profilesById: {
      ...profilesById,
      "user-e": { id: "user-e", active: true, account_status: "suspended", username: "inactive" },
    },
  });
  assert.equal(result.employees.filter(row => row.user_id === "user-b").length, 1);
  assert.equal(result.employees.some(row => row.user_id === "user-e"), false);
});

test("omits globally disabled profiles even if account_status is stale-active", () => {
  const result = buildCompanyDirectory({
    actor, company,
    memberships: [{ user_id: "user-z", company_id: "company-a", status: "active", employee_directory_consent: true, role: "member" }],
    profilesById: { "user-z": { id: "user-z", active: false, account_status: "active", username: "disabled" } },
  });
  assert.deepEqual(result.employees, []);
});

test("rejects malformed source collections", () => {
  assert.equal(buildCompanyDirectory({ actor, company, memberships: null, profilesById }).reason, "directory_source_invalid");
});

test("does not list an employee who has not consented to directory visibility", () => {
  const result = buildCompanyDirectory({
    actor, company,
    memberships: [{ user_id: "user-x", company_id: "company-a", status: "active", role: "member", employee_directory_consent: false }],
    profilesById: { "user-x": { id: "user-x", active: true, account_status: "active", username: "private" } },
  });
  assert.deepEqual(result.employees, []);
});
