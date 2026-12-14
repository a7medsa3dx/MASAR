import test from "node:test";
import assert from "node:assert/strict";
import { createAuthenticatedCompanySession } from "../platform/company-session-runtime.mjs";
import { buildCompanySelectionViewModel } from "../platform/company-selection-view-model.mjs";

const companies = [
  { id: "co-a", name: "Alpha", role: "owner" },
  { id: "co-b", name: "Beta", role: "member" }
];

function mockSupabase(invoke) {
  let listener;
  const calls = [];
  return {
    calls,
    client: {
      auth: {
        getSession: async () => ({ data: { session: { user: { id: "user-a" } } }, error: null }),
        onAuthStateChange: callback => {
          listener = callback;
          return { data: { subscription: { unsubscribe() {} } } };
        }
      },
      functions: {
        invoke: async (name, options) => {
          calls.push({ name, options });
          return invoke(name, options);
        }
      }
    },
    emit: (event, session) => listener?.(event, session)
  };
}

test("multi-company login enters selection state and server-verifies the chosen company", async () => {
  const mock = mockSupabase(async (_name, options) => {
    const selectedId = options?.body?.company_id;
    if (!selectedId) {
      return {
        data: {
          code: "COMPANY_SELECTION_REQUIRED",
          requires_company_selection: true,
          companies
        },
        error: { message: "Conflict", status: 409 }
      };
    }
    const selected = companies.find(item => item.id === selectedId);
    if (!selected) {
      return { data: { code: "COMPANY_ACCESS_DENIED" }, error: { message: "Forbidden", status: 403 } };
    }
    return {
      data: {
        success: true,
        actor: { user_id: "user-a", company_id: selected.id, role: selected.role },
        company: selected,
        available_companies: companies,
        company_settings: { timezone: "Africa/Cairo" }
      },
      error: null
    };
  });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  const initial = await runtime.start();

  assert.equal(initial.authStatus, "authenticated");
  assert.equal(initial.company.status, "selection_required");
  const view = buildCompanySelectionViewModel(initial, "en");
  assert.equal(view.visible, true);
  assert.deepEqual(view.companies.map(item => item.id), ["co-a", "co-b"]);

  const selected = await runtime.selectCompany("co-b");
  assert.equal(selected.status, "ready");
  assert.equal(selected.active.actor.company_id, "co-b");
  assert.equal(selected.active.actor.role, "member");
  assert.deepEqual(mock.calls.map(call => call.options.body), [{}, { company_id: "co-b" }]);
  runtime.stop();
});

test("company selection rejects an ID not offered by the server without invoking the endpoint", async () => {
  const mock = mockSupabase(async () => ({
    data: {
      code: "COMPANY_SELECTION_REQUIRED",
      requires_company_selection: true,
      companies
    },
    error: { message: "Conflict", status: 409 }
  }));
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  await runtime.start();
  const before = mock.calls.length;
  const result = await runtime.selectCompany("co-forged");

  assert.equal(result.status, "error");
  assert.equal(result.reason, "company_not_available");
  assert.equal(mock.calls.length, before);
  assert.equal(result.active, null);
  runtime.stop();
});

test("server denial during company selection never establishes an active company", async () => {
  const mock = mockSupabase(async (_name, options) => {
    if (!options?.body?.company_id) {
      return {
        data: { code: "COMPANY_SELECTION_REQUIRED", requires_company_selection: true, companies },
        error: { message: "Conflict", status: 409 }
      };
    }
    return {
      data: { code: "COMPANY_ACCESS_DENIED", error: "Forbidden" },
      error: { message: "Forbidden", status: 403 }
    };
  });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  await runtime.start();
  const denied = await runtime.selectCompany("co-b");

  assert.equal(denied.status, "selection_required");
  assert.equal(denied.reason, "company_access_denied");
  assert.equal(denied.active, null);
  assert.deepEqual(denied.companies.map(company => company.id), ["co-a"]);
  assert.equal(mock.calls.length, 2);
  runtime.stop();
});
