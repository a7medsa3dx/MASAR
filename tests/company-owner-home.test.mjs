import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const controller = source.slice(source.indexOf("function ownerHomeHeader()"), source.indexOf("// حارس أخطاء لوحة المدير:"));
function harness(load, loadCompanyHomeSales = async () => ({
  summary:{total_sales:140,plus_sales:100,triple_zero_sales:40,company_target:200,achievement_percentage:50},
  employees:[{full_name:"&lt;Seller&gt;",total_sales:140,achievement_percentage:null}],
  isCurrent:() => true
})) {
  const active = {id:"company-a"};
  const gate = {decision:"open_dashboard",role:"owner"};
  const box = {innerHTML:"",replaceChildren(){this.innerHTML="";}};
  const sales = {innerHTML:""}, reports = {innerHTML:""};
  const listeners = {};
  const queries = [];
  const snapshot = {enabled:true,userId:"owner-fixture",company:{active},gate};
  const provider = {enabled:true,getSnapshot:() => snapshot};
  const window = {
    teamHubCompanyContextProviderReady: Promise.resolve(provider),
    addEventListener(type, cb){listeners[type] = cb;}
  };
  const scope = {
    window, Owner:{}, A:{activeNav:"home",isOwner:true,profile:{id:"owner-fixture"}}, $: id => id === "homeWidgets" ? box : id === "homeCompanySales" ? sales : id === "homeCompanyReports" ? reports : null,
    db:{from: table => {queries.push(table); throw Error("Unexpected legacy query");}},
    document:{documentElement:{lang:"en"}}, cairoToday:() => "2026-12-11",
    getAppLocale:() => "en", num:String, esc: String, console:{warn(){}}
  };
  vm.runInNewContext(controller.replace('import("./platform/company-attendance-report-client.mjs")',
    'Promise.resolve({loadCompanyAttendanceReport: load})').replace('import("./platform/company-home-sales-client.mjs")',
     'Promise.resolve({loadCompanyHomeSales: salesLoad})').replace('import("./platform/company-home-reports-client.mjs")',
    'Promise.resolve({loadCompanyHomeReports: reportsLoad})'), {...scope,load,salesLoad:loadCompanyHomeSales,
    reportsLoad:async () => ({campaign:{title:"Campaign B"},sent:[{full_name:"Submitted staff"}],pending:[],isCurrent:() => true}),
    loadCompanyAdminEmployeeChoices(){}});
  return {box, sales, reports, snapshot, queries, render:scope.Owner.renderHome,
    change: () => listeners["teamhub:company-context-change"]({detail:snapshot})};
}
const result = name => ({
  employees:[{id:"staff",employee_code:"1",full_name:name}],
  records:[{employee_id:"staff",check_in:"2026-12-11T08:00:00Z",attendance_type:"offsite"}],
  daysOff:[],isCurrent:() => true
});

test("company home displays actual company attendance and shows scoped sales and omits legacy actions", async () => {
  const h = harness(async () => result("Company A staff"));
  await h.render();
  assert.match(h.box.innerHTML,/Company A staff/);
  assert.match(h.box.innerHTML,/Offsite Mission/);
  assert.match(h.box.innerHTML,/Campaign and daily reports/);
  assert.match(h.reports.innerHTML,/Campaign B/);
  assert.match(h.reports.innerHTML,/Submitted staff/);
  assert.match(h.reports.innerHTML,/Not yet submitted \(0\)/);
  assert.match(h.sales.innerHTML,/Total sales: 140/);
  assert.match(h.sales.innerHTML,/Target achievement: 50%/);
  assert.match(h.sales.innerHTML,/—/);
  assert.doesNotMatch(h.box.innerHTML,/homeOpenCamp|data-cs=/);
  assert.deepEqual(h.queries,[]);
});

test("company switch clears old results and only the latest response replaces the board", async () => {
  const requests = [];
  const h = harness(() => new Promise(resolve => requests.push(resolve)));
  const older = h.render();
  await new Promise(setImmediate);
  assert.equal(requests.length,1);
  h.snapshot.company.active = {id:"company-b"};
  h.change();
  await new Promise(setImmediate);
  assert.equal(requests.length,2);
  requests[1](result("Company B staff"));
  await new Promise(setImmediate);
  requests[0](result("Company A staff"));
  await older;
  assert.match(h.box.innerHTML,/Company B staff/);
  assert.doesNotMatch(h.box.innerHTML,/Company A staff/);
  h.snapshot.gate = {decision:"select_company"};
  h.change();
  assert.equal(h.box.innerHTML,"");
  assert.deepEqual(h.queries,[]);
});

test("scoped attendance failure does not fall back to legacy queries", async () => {
  const h = harness(async () => {throw Error("Network unavailable");});
  await h.render();
  assert.match(h.box.innerHTML,/Company attendance could not load/);
  assert.doesNotMatch(h.box.innerHTML,/Network unavailable/);
  assert.deepEqual(h.queries,[]);
});

test("sales failure keeps company attendance visible and does not read legacy views", async () => {
  const h = harness(async () => result("Company A staff"), async () => {throw Error("Network unavailable");});
  await h.render();
  assert.match(h.box.innerHTML,/Company A staff/);
  assert.match(h.sales.innerHTML,/Company sales could not load/);
  assert.deepEqual(h.queries,[]);
});
test("sales pending from a previous company cannot update the new view", async () => {
  const requests = [];
  const h = harness(async () => result("Staff"), () => new Promise(resolve => requests.push(resolve)));
  const pending = h.render();
  await new Promise(setImmediate);
  h.snapshot.company.active = {id:"company-b"};
  h.change();
  await new Promise(setImmediate);
  const payload = total_sales => ({summary:{total_sales},employees:[],isCurrent:() => true});
  requests[1](payload(222));
  await new Promise(setImmediate);
  requests[0](payload(111));
  await pending;
  assert.match(h.sales.innerHTML,/Total sales: 222/);
  assert.doesNotMatch(h.sales.innerHTML,/Total sales: 111/);
});
