import test from "node:test";
import assert from "node:assert/strict";
import { bootLegacyCompanyContext } from "../platform/legacy-company-context-bootstrap.mjs";

test("legacy bootstrap publishes one disabled snapshot without touching Supabase", async () => {
  const events = [];
  const calls = [];
  class FakeCustomEvent {
    constructor(type, init) { this.type = type; this.detail = init?.detail; }
  }
  const windowRef = {
    CustomEvent: FakeCustomEvent,
    dispatchEvent: event => { events.push(event); return true; },
    db: {
      auth: { getSession: async () => { calls.push("auth"); } },
      functions: { invoke: async () => { calls.push("invoke"); } }
    }
  };

  const provider = bootLegacyCompanyContext({ windowRef });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(provider.enabled, false);
  assert.equal(windowRef.teamHubCompanyContextProvider, provider);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "teamhub:company-context-change");
  assert.equal(events[0].detail.gate.decision, "disabled");
  assert.equal(events[0].detail.gate.allowed, false);
  assert.deepEqual(calls, []);
});

test("legacy bootstrap is idempotent and does not replace an existing provider", () => {
  const events = [];
  const windowRef = { dispatchEvent: event => events.push(event) };
  const first = bootLegacyCompanyContext({ windowRef });
  const second = bootLegacyCompanyContext({ windowRef });
  assert.equal(second, first);
  assert.equal(windowRef.teamHubCompanyContextProvider, first);
});
