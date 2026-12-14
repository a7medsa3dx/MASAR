import test from "node:test";
import assert from "node:assert/strict";
import { bootLegacyCompanySession } from "../platform/legacy-app-company-session.mjs";

const company = { id: "co-a", name: "Alpha", role: "owner" };
const response = {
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
        getSession: async () => ({ data: { session: { user: { id: "user-a" } } }, error: null }),
        onAuthStateChange: callback => {
          listener = callback;
          return { data: { subscription: { unsubscribe() {} } } };
        }
      },
      functions: {
        invoke: async (name, options) => {
          calls.push({ name, options });
          return { data: response, error: null };
        }
      }
    },
    emit: (event, session) => listener?.(event, session)
  };
}

test("legacy bridge is disabled by default and makes no Supabase calls", async () => {
  const mock = fakeSupabase();
  const windowRef = { db: mock.client };
  const bridge = bootLegacyCompanySession({ windowRef });
  assert.equal(bridge.enabled, false);
  assert.equal((await bridge.start()).authStatus, "disabled");
  assert.equal(mock.calls.length, 0);
  assert.equal(windowRef.TEAMHUB_COMPANY_SESSION, undefined);
});

test("opt-in bridge exposes a namespaced server-resolved company snapshot", async () => {
  const mock = fakeSupabase();
  const windowRef = { db: mock.client };
  const observed = [];
  const bridge = bootLegacyCompanySession({
    windowRef,
    enabled: true,
    onChange: snapshot => observed.push(snapshot)
  });
  const state = await bridge.start();
  assert.equal(bridge.enabled, true);
  assert.equal(windowRef.TEAMHUB_COMPANY_SESSION, bridge);
  assert.equal(state.authStatus, "authenticated");
  assert.equal(state.company.status, "ready");
  assert.equal(windowRef.TEAMHUB_COMPANY_SESSION_STATE.company.active.company.id, "co-a");
  assert.ok(observed.length >= 2);
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].name, "company-context");
  assert.equal(windowRef.APP, undefined);
  bridge.stop();
  assert.equal(windowRef.TEAMHUB_COMPANY_SESSION, undefined);
  assert.equal(windowRef.TEAMHUB_COMPANY_SESSION_STATE, undefined);
});

test("opt-in bridge requires the existing app Supabase client", () => {
  assert.throws(() => bootLegacyCompanySession({
    windowRef: {},
    enabled: true
  }), /Supabase client/);
});

test("legacy production entrypoint keeps company context disabled before tenant cutover", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /TEAMHUB_COMPANY_CONTEXT_ENABLED/);
  assert.doesNotMatch(html, /bootLegacyCompanySession/);
  assert.doesNotMatch(html, /TEAMHUB_COMPANY_SESSION/);
  assert.match(html, /const teamHubCompanyContextEnabled = false;/);
});
