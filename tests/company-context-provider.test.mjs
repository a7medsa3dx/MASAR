import test from "node:test";
import assert from "node:assert/strict";
import { createCompanyContextProvider } from "../platform/company-context-provider.mjs";

const company = { id: "co-a", name: "Alpha", role: "owner" };
const context = {
  success: true,
  actor: { user_id: "user-a", company_id: "co-a", role: "owner" },
  company,
  available_companies: [company]
};

function fakeSupabase() {
  let listener;
  const calls = [];
  return {
    calls,
    client: {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: "user-a" } } },
          error: null
        }),
        onAuthStateChange: callback => {
          listener = callback;
          return { data: { subscription: { unsubscribe() {} } } };
        }
      },
      functions: {
        invoke: async (name, options) => {
          calls.push({ name, options });
          return { data: context, error: null };
        }
      }
    },
    emit: (event, session) => listener?.(event, session)
  };
}

test("provider is disabled by default and exposes a closed gate without network calls", async () => {
  const mock = fakeSupabase();
  const provider = createCompanyContextProvider({
    windowRef: { db: mock.client }
  });

  assert.equal(provider.enabled, false);
  const snapshot = await provider.start();
  assert.equal(snapshot.gate.decision, "disabled");
  assert.equal(snapshot.gate.allowed, false);
  assert.equal(mock.calls.length, 0);
});

test("enabled provider publishes the server-resolved company and dashboard gate", async () => {
  const mock = fakeSupabase();
  const windowRef = { db: mock.client };
  const observed = [];
  const provider = createCompanyContextProvider({
    windowRef,
    enabled: true,
    onChange: snapshot => observed.push(snapshot)
  });

  const snapshot = await provider.start();
  assert.equal(snapshot.authStatus, "authenticated");
  assert.equal(snapshot.company.status, "ready");
  assert.equal(snapshot.company.active.company.id, "co-a");
  assert.deepEqual(snapshot.gate, {
    decision: "open_dashboard",
    allowed: true,
    companyId: "co-a",
    role: "owner"
  });
  assert.ok(observed.length >= 2);
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].name, "company-context");
  provider.stop();
  assert.equal(windowRef.TEAMHUB_COMPANY_SESSION, undefined);
});

test("provider rejects company selection while disabled", async () => {
  const provider = createCompanyContextProvider({ windowRef: {} });
  await assert.rejects(provider.selectCompany("co-a"), /disabled/);
});

test("provider cannot restart after stop", async () => {
  const provider = createCompanyContextProvider({ windowRef: {} });
  provider.stop();
  await assert.rejects(provider.start(), /stopped/);
});
