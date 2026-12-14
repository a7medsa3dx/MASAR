// TEAMHUB_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs node tests/company-employee-sale-request-history-browser.mjs
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";

const {chromium} = await import(pathToFileURL(resolve(
  process.env.TEAMHUB_PLAYWRIGHT_MODULE ?? "node_modules/playwright-core/index.mjs",
)).href);
const origin = "http://127.0.0.1:49156";
const html = `<!doctype html><html lang="en"><body>
<section id="employeeDashboardSection"><section class="emp-tab on" data-tab="today"></section></section>
<script type="module">
  import {installEmployeeSaleRequestHistory} from "/platform/company-employee-sale-request-history-view.mjs";
  const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const employeeId = id(3), companies = {north: id(1), south: id(2)};
  let snapshot, hold = false;
  window.APP = {profile: {id: employeeId}};
  window.calls = [];
  window.hold = () => { hold = true; };
  window.select = name => {
    const companyId = companies[name];
    snapshot = {authStatus: "authenticated", userId: employeeId,
      gate: {allowed: true, decision: "open_dashboard", companyId, role: "member"},
      company: {active: {actor: {user_id: employeeId, company_id: companyId}, company: {id: companyId}}}};
    window.dispatchEvent(new Event("teamhub:company-context-change"));
  };
  window.signOut = () => {
    window.APP.profile = null;
    snapshot = {authStatus: "unauthenticated"};
    window.dispatchEvent(new Event("teamhub:company-context-change"));
  };
  window.select("north");
  const provider = {enabled: true, getSnapshot: () => snapshot};
  const makeRow = (company, requestId, date, type, status) => ({
    company_id: company, employee_id: employeeId, request_id: requestId,
    sale_date: date, sale_type: type, status, customer_phone: "fixture private phone", commission: "fixture commission",
  });
  const fixtures = {
    [companies.north]: [
      makeRow(companies.north, "1", "2026-12-11", "plus", "pending"),
      makeRow(companies.north, "2", "2026-12-10", "triple_zero", "recorded"),
      makeRow(companies.north, "3", "2026-12-09", "plus", "rejected"),
    ],
    [companies.south]: [makeRow(companies.south, "4", "2026-12-08", "plus", "recorded")],
  };
  const supabase = {
    auth: {async getSession() {
      return {data: {session: {user: {id: employeeId}, access_token: "synthetic-token"}}};
    }},
    async rpc(name, args) {
      window.calls.push({name, args});
      if (hold) {
        hold = false;
        await new Promise(resolve => { window.release = resolve; });
      }
      return {data: fixtures[args.p_company_id]};
    },
  };
  if (location.search === "?on") window.TEAMHUB_EMPLOYEE_SALE_REQUEST_HISTORY_ENABLED = true;
  installEmployeeSaleRequestHistory({provider, supabase});
  window.fixtureReady = true;
</script></body></html>`;

const browser = await chromium.launch({executablePath: process.env.TEAMHUB_CHROMIUM ?? "/usr/bin/chromium",
  args: ["--no-sandbox", "--disable-background-networking"]});
try {
  const context = await browser.newContext({serviceWorkers: "block"});
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({contentType: "text/html", body: html});
    if (!/^\/platform\/[a-z-]+\.mjs$/.test(url.pathname)) return route.abort();
    const body = await readFile(new URL(".." + url.pathname, import.meta.url), "utf8");
    return route.fulfill({contentType: "text/javascript", body});
  });
  await context.routeWebSocket("**/*", socket => socket.close());
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const panel = page.locator("[data-employee-sale-request-history]");
  await page.goto(origin);
  await page.waitForFunction(() => window.fixtureReady);
  assert.equal(await panel.count(), 0);
  assert.deepEqual(await page.evaluate(() => window.calls), []);

  await page.goto(origin + "/?on");
  await panel.locator("summary").click();
  await panel.getByText("2026-12-09 · Plus · Rejected", {exact: true}).waitFor();
  assert.deepEqual(await panel.locator("li").allTextContents(), [
    "2026-12-11 · Plus · Pending", "2026-12-10 · Triple Zero · Recorded", "2026-12-09 · Plus · Rejected",
  ]);
  assert.doesNotMatch(await panel.textContent(), /fixture private phone|fixture commission/);

  await page.evaluate(() => window.hold());
  await panel.getByRole("button", {name: "Refresh", exact: true}).click();
  await page.waitForFunction(() => typeof window.release === "function");
  await page.evaluate(() => window.select("south"));
  assert.equal(await panel.locator("li").count(), 0);
  assert.equal(await panel.getAttribute("open"), null);
  await panel.locator("summary").click();
  await panel.getByText("2026-12-08 · Plus · Recorded", {exact: true}).waitFor();
  await page.evaluate(async () => {
    window.release();
    await new Promise(resolve => requestAnimationFrame(resolve));
  });
  assert.deepEqual(await panel.locator("li").allTextContents(), ["2026-12-08 · Plus · Recorded"]);
  const calls = await page.evaluate(() => window.calls);
  assert.deepEqual(calls.map(({name, args}) => [name, args.p_company_id.at(-1), args.p_page]), [
    ["get_company_employee_sale_request_history", "1", 0],
    ["get_company_employee_sale_request_history", "1", 0],
    ["get_company_employee_sale_request_history", "2", 0],
  ]);

  await page.evaluate(() => { document.documentElement.lang = "ar"; });
  await panel.getByText("2026-12-08 · Plus · اتسجّل", {exact: true}).waitFor();
  await page.evaluate(() => window.signOut());
  await panel.waitFor({state: "hidden"});
  assert.equal(await panel.locator("li").count(), 0);
  console.log("Employee sale request history Chromium check passed for two fixture companies.");
} finally {
  await browser.close();
}
