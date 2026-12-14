import test from "node:test";
import assert from "node:assert/strict";
import { buildCompanyEmployeeProjection } from "../platform/company-employee-projection.mjs";

const profile = {
  id: "user-1",
  username: "ahmed",
  full_name: "Ahmed Saad",
  avatar_url: "https://example.test/avatar.png",
  employee_code: "LEGACY-001",
  job_title: "Legacy title"
};

const session = {
  status: "ready",
  active: {
    actor: {
      user_id: "user-1",
      company_id: "company-a",
      role: "member",
      employee_code: "A-017"
    },
    company: {
      id: "company-a",
      name: "Alpha",
      role: "member",
      employee_code: "A-017",
      display_name: "Ahmed in Alpha",
      job_title: "Sales"
    }
  }
};

test("keeps global identity separate from selected-company employment fields", () => {
  const result = buildCompanyEmployeeProjection({ globalProfile: profile, companySession: session });
  assert.equal(result.ok, true);
  assert.equal(result.identity.username, "ahmed");
  assert.equal(result.identity.full_name, "Ahmed Saad");
  assert.equal(result.employment.company_id, "company-a");
  assert.equal(result.employment.employee_code, "A-017");
  assert.equal(result.employment.display_name, "Ahmed in Alpha");
  assert.equal(result.employment.job_title, "Sales");
  assert.equal(Object.isFrozen(result), true);
});

test("never falls back to a global employee code or job title for a company membership", () => {
  const membershipWithoutLegacyFields = {
    ...session,
    active: {
      ...session.active,
      actor: { ...session.active.actor, employee_code: null },
      company: { ...session.active.company, employee_code: null, display_name: null, job_title: null }
    }
  };
  const result = buildCompanyEmployeeProjection({
    globalProfile: profile,
    companySession: membershipWithoutLegacyFields
  });
  assert.equal(result.ok, true);
  assert.equal(result.employment.employee_code, null);
  assert.equal(result.employment.display_name, null);
  assert.equal(result.employment.job_title, null);
});

test("rejects a profile that does not match the authenticated company actor", () => {
  const result = buildCompanyEmployeeProjection({
    globalProfile: { ...profile, id: "user-2" },
    companySession: session
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "identity_company_mismatch");
});

test("rejects inconsistent actor and membership employee codes", () => {
  const inconsistent = {
    ...session,
    active: {
      ...session.active,
      company: { ...session.active.company, employee_code: "B-999" }
    }
  };
  const result = buildCompanyEmployeeProjection({ globalProfile: profile, companySession: inconsistent });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "membership_projection_mismatch");
});

test("does not expose employment projection before company selection is complete", () => {
  const result = buildCompanyEmployeeProjection({
    globalProfile: profile,
    companySession: { status: "selection_required", active: null }
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "company_selection_required");
});
