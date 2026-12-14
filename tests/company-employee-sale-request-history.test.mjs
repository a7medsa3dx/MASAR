import test from "node:test";
import assert from "node:assert/strict";
import {
  captureEmployeeSaleRequestHistoryScope,
  loadEmployeeSaleRequestHistory,
} from "../platform/company-employee-sale-request-history-client.mjs";

const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [north, south, employee, other] = [1, 2, 3, 4].map(id);
const row = (company, number, status, owner = employee) => ({
  company_id: company, employee_id: owner, request_id: String(number),
  sale_date: "2026-12-11", sale_type: "plus", status,
  customer_phone: "fixture-only", commission: "fixture-only", amount: "42",
});

function fixture() {
  const northRows = [row(north, 1, "pending"), row(north, 2, "recorded"), row(north, 3, "rejected")];
  const southRows = [row(south, 4, "rejected")];
  let snapshot, sessionUser = employee, anonymous = false;
  const calls = [];
  const options = {
    supabase: {
      auth: {
        async getSession() {
          return {data: {session: {user: {id: sessionUser, is_anonymous: anonymous}, access_token: "fixture"}}};
        },
      },
      async rpc(name, args) {
        calls.push([name, args]);
        return {data: args.p_company_id === north ? northRows : southRows};
      },
    },
  };
  const provider = {enabled: true, getSnapshot: () => snapshot};
  function select(companyId, role = "member") {
    snapshot = {
      userId: employee, authStatus: "authenticated",
      gate: {allowed: true, decision: "open_dashboard", companyId, role},
      company: {active: {actor: {user_id: employee, company_id: companyId}, company: {id: companyId}}},
    };
  }
  function load(overrides = {}) {
    return loadEmployeeSaleRequestHistory({...options,
      scope: captureEmployeeSaleRequestHistoryScope(provider, employee), ...overrides});
  }
  select(north);
  return {load, select, options, provider, calls, northRows, southRows,
    setUser(value) { sessionUser = value; }, setAnonymous() { anonymous = true; }};
}

test("projects only date, type and owned status in the selected company", async () => {
  const fixtureData = fixture();
  assert.deepEqual((await fixtureData.load()).items, ["pending", "recorded", "rejected"].map(status => ({
    date: "2026-12-11", type: "plus", status,
  })));
  fixtureData.select(south);
  assert.deepEqual((await fixtureData.load()).items, [{date: "2026-12-11", type: "plus", status: "rejected"}]);
  assert.deepEqual(fixtureData.calls, [north, south].map(companyId =>
    ["get_company_employee_sale_request_history", {p_company_id: companyId, p_page: 0}]));
});

test("refuses wrong workspace, another employee, duplicate IDs and unexpected statuses", async () => {
  const fixtureData = fixture();
  for (const invalid of [row(south, 2, "pending"), row(north, 2, "pending", other),
    row(north, 1, "pending"), row(north, 4, "withdrawn")]) {
    fixtureData.northRows.splice(1, Infinity, invalid);
    await assert.rejects(fixtureData.load(), /do not match/);
  }
});

test("denies forged identity, manager context and anonymous session before reading", async () => {
  const fixtureData = fixture();
  assert.throws(() => captureEmployeeSaleRequestHistoryScope(fixtureData.provider, other), /signed-in employee/);
  fixtureData.select(north, "admin");
  assert.throws(() => fixtureData.load(), /signed-in employee/);
  fixtureData.select(north);
  fixtureData.setUser(other);
  await assert.rejects(fixtureData.load(), /employee session/);
  fixtureData.setUser(employee);
  fixtureData.setAnonymous();
  await assert.rejects(fixtureData.load(), /employee session/);
  assert.deepEqual(fixtureData.calls, []);
});

test("drops late results after workspace change and verifies paging bounds", async () => {
  const fixtureData = fixture();
  await assert.rejects(fixtureData.load({page: -1}), /Invalid sale request history page/);
  fixtureData.northRows.splice(0, Infinity, ...Array.from({length: 26}, (_, i) => row(north, i + 1, "pending")));
  const page = await fixtureData.load({page: 1});
  assert.equal(page.page, 1);
  assert.equal(page.items.length, 25);
  assert.equal(page.hasNext, true);

  fixtureData.options.supabase.rpc = async () => {
    fixtureData.select(south);
    return {data: fixtureData.northRows};
  };
  assert.equal(await fixtureData.load(), null);
});
