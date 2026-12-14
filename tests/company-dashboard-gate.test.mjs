import test from "node:test";
import assert from "node:assert/strict";
import { resolveCompanyDashboardGate } from "../platform/company-dashboard-gate.mjs";

const ready = {
  authStatus: "authenticated",
  userId: "user-a",
  company: {
    status: "ready",
    active: {
      ok: true,
      actor: { user_id: "user-a", company_id: "co-a", role: "owner" },
      company: { id: "co-a", name: "Alpha" }
    }
  }
};

test("only a server-resolved matching active company opens the dashboard", () => {
  assert.deepEqual(resolveCompanyDashboardGate(ready), {
    decision: "open_dashboard", allowed: true, companyId: "co-a", role: "owner"
  });
});

test("all supported company roles receive only their own resolved company context", () => {
  for (const role of ["owner", "admin", "manager", "team_leader", "member"]) {
    const snapshot = {
      ...ready,
      company: {
        ...ready.company,
        active: {
          ...ready.company.active,
          actor: { ...ready.company.active.actor, role }
        }
      }
    };
    const result = resolveCompanyDashboardGate(snapshot);
    assert.equal(result.allowed, true, role);
    assert.equal(result.companyId, "co-a");
    assert.equal(result.role, role);
  }
});

test("unauthenticated states route to login and never open company data", () => {
  for (const authStatus of ["idle", "unauthenticated", "stopped"]) {
    const result = resolveCompanyDashboardGate({ ...ready, authStatus });
    assert.equal(result.decision, "login");
    assert.equal(result.allowed, false);
    assert.equal(result.companyId, null);
  }
});

test("loading and company selection block dashboard access", () => {
  const loading = resolveCompanyDashboardGate({
    ...ready, company: { status: "loading", active: null }
  });
  assert.equal(loading.decision, "wait");
  assert.equal(loading.allowed, false);

  const selection = resolveCompanyDashboardGate({
    ...ready, company: { status: "selection_required", active: null, companies: [{ id: "co-a" }, { id: "co-b" }] }
  });
  assert.equal(selection.decision, "select_company");
  assert.equal(selection.allowed, false);
});

test("missing company context is blocked instead of waiting forever", () => {
  const result = resolveCompanyDashboardGate({ ...ready, company: null });
  assert.deepEqual(result, {
    decision: "blocked",
    allowed: false,
    reason: "company_context_unavailable",
    companyId: null,
    role: null
  });
});

test("errors and unknown states fail closed", () => {
  for (const company of [
    { status: "error", reason: "account_inactive", active: null },
    { status: "unexpected", active: { ok: true } },
    null
  ]) {
    const result = resolveCompanyDashboardGate({ ...ready, company });
    assert.equal(result.allowed, false);
    assert.equal(result.decision, "blocked");
    assert.equal(result.companyId, null);
  }
});

test("identity or company mismatches cannot open another account's dashboard", () => {
  const mismatches = [
    { ...ready, userId: "user-b" },
    { ...ready, company: { ...ready.company, active: { ...ready.company.active, actor: { ...ready.company.active.actor, user_id: "user-b" } } } },
    { ...ready, company: { ...ready.company, active: { ...ready.company.active, actor: { ...ready.company.active.actor, company_id: "co-b" } } } },
    { ...ready, company: { ...ready.company, active: { ...ready.company.active, company: { id: "co-b" } } } },
    { ...ready, company: { ...ready.company, active: { ...ready.company.active, ok: false } } }
  ];
  for (const snapshot of mismatches) {
    const result = resolveCompanyDashboardGate(snapshot);
    assert.equal(result.allowed, false);
    assert.equal(result.reason, "company_context_identity_mismatch");
  }
});

test("missing role is not accepted as a valid company authorization context", () => {
  const snapshot = {
    ...ready,
    company: {
      ...ready.company,
      active: {
        ...ready.company.active,
        actor: { ...ready.company.active.actor, role: "" }
      }
    }
  };
  assert.equal(resolveCompanyDashboardGate(snapshot).allowed, false);
});


test("unknown or privileged-looking role strings cannot open the company dashboard", () => {
  for (const role of ["super_admin", "platform_admin", "root", "", "OWNER"]) {
    const snapshot = {
      ...ready,
      company: {
        ...ready.company,
        active: {
          ...ready.company.active,
          actor: { ...ready.company.active.actor, role }
        }
      }
    };
    const result = resolveCompanyDashboardGate(snapshot);
    assert.equal(result.allowed, false, `role ${role} must be rejected`);
    assert.equal(result.reason, "company_context_identity_mismatch");
  }
});
