import test from "node:test";
import assert from "node:assert/strict";
import {loadCompanyEmployeeNotes, loadCompanyEmployeeTasks} from "../platform/company-employee-notebook-client.mjs";

const id = n => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [north, south, employee, colleague] = [1,2,3,4].map(id);
const stamp = "2026-12-11T09:00:00Z";
const due = "2026-12-12T09:00:00Z";
const row = (n, fields = {}) => ({
  id:id(n), company_id:north, employee_id:employee, kind:"note", title:null, body:"Synthetic note",
  created_at:stamp, updated_at:stamp, share_all:false, share_scope:"none", is_shared:false, ...fields,
});
const companyNote = {share_all:true, share_scope:"all", is_shared:false};
const northPrivate = row(11);
const northShared = row(12, companyNote);
const southShared = row(13, {...companyNote, company_id:south});
const northTask = row(14, {kind:"task", due_at:due, is_completed:true, updated_at:null, ...companyNote});
const southTask = row(15, {kind:"task", company_id:south, due_at:null, is_completed:false});
const otherPrivate = row(16, {employee_id:colleague});
const fixtures = [northPrivate,northShared,southShared,northTask,southTask,otherPrivate];

function harness(response) {
  const calls = [];
  const state = {};
  const provider = {enabled:true, getSnapshot:() => state};
  function choose(companyId, userId = employee, role = "member") {
    Object.assign(state, {
      authStatus:"authenticated", userId,
      gate:{allowed:true, decision:"open_dashboard", role, companyId},
      company:{active:{company:{id:companyId}, actor:{user_id:userId, company_id:companyId, role}}},
    });
  }
  choose(north);
  const supabase = {
    from(table) {
      const filters = {};
      const entry = {table, filters, order:[]};
      calls.push(entry);
      return {
        select(fields) { entry.fields = fields.split(","); return this; },
        eq(key, value) { filters[key] = value; return this; },
        order(key, options) { entry.order.push([key, options]); return this; },
        limit(count) {
          entry.limit = count;
          return response ? response(filters) : Promise.resolve({
            data:fixtures.filter(value => Object.entries(filters).every(([key, expected]) => value[key] === expected)),
          });
        },
      };
    },
  };
  const options = {supabase, provider, employeeId:employee};
  return {calls, state, options, choose};
}

test("personal note and task reads use separate exact company, employee and kind filters", async () => {
  const {calls, options, choose} = harness();
  const notes = await loadCompanyEmployeeNotes(options);
  const tasks = await loadCompanyEmployeeTasks(options);
  assert.deepEqual(notes.rows.map(({id, visibility}) => [id, visibility]), [
    [northPrivate.id,"private"], [northShared.id,"company"],
  ]);
  assert.deepEqual(tasks.rows, [{
    id:northTask.id, title:null, body:northTask.body, updatedAt:stamp, visibility:"private", dueAt:due, completed:true,
  }]);

  choose(south);
  assert.equal(notes.isCurrent(), false);
  assert.equal(tasks.isCurrent(), false);
  assert.deepEqual((await loadCompanyEmployeeNotes(options)).rows.map(value => value.id), [southShared.id]);
  assert.deepEqual((await loadCompanyEmployeeTasks(options)).rows.map(value => value.id), [southTask.id]);
  assert.deepEqual(calls.map(({table, filters, limit}) => [table, filters, limit]), [
    ["employee_daily_notes",{company_id:north,employee_id:employee,kind:"note"},100],
    ["employee_daily_notes",{company_id:north,employee_id:employee,kind:"task"},100],
    ["employee_daily_notes",{company_id:south,employee_id:employee,kind:"note"},100],
    ["employee_daily_notes",{company_id:south,employee_id:employee,kind:"task"},100],
  ]);
  assert.deepEqual(calls[0].fields.slice(-3), ["share_all","share_scope","is_shared"]);
  assert.deepEqual(calls[1].fields.slice(-2), ["due_at","is_completed"]);
});

test("legacy and contradictory sharing flags never mark notes company-visible", async () => {
  const rows = [
    row(21, {share_all:true}),
    row(22, {share_scope:"all"}),
    row(23, {...companyNote, is_shared:true}),
    row(24, {share_all:null, share_scope:null, is_shared:null}),
    row(25, {share_scope:"selected", is_shared:true}),
  ];
  const result = await loadCompanyEmployeeNotes(harness(async () => ({data:rows})).options);
  assert.deepEqual(result.rows.map(({visibility}) => visibility), rows.map(() => "private"));
  assert.ok(result.rows.every(value => !Object.hasOwn(value, "share_scope")));
});

test("disallowed, unauthenticated and mismatched workspaces make no requests", async () => {
  for (const patch of [
    h => { h.options.provider.enabled = false; },
    h => { h.state.authStatus = "unauthenticated"; },
    h => { h.choose(north, colleague); },
    h => { h.choose(north, employee, "admin"); },
    h => { h.state.company.active.actor.company_id = south; },
  ]) {
    const h = harness();
    patch(h);
    await assert.rejects(loadCompanyEmployeeTasks(h.options), /workspace|signed-in employee/);
    assert.deepEqual(h.calls, []);
  }
});

test("foreign company, private colleague, wrong kind and duplicate rows fail closed", async () => {
  for (const data of [[southShared], [otherPrivate], [northTask], [northPrivate,northPrivate]]) {
    await assert.rejects(loadCompanyEmployeeNotes(harness(async () => ({data})).options), /workspace/);
  }
  const invalidTask = {...northTask, is_completed:"false"};
  await assert.rejects(loadCompanyEmployeeTasks(harness(async () => ({data:[invalidTask]})).options), /task state/);
});

test("old responses are discarded after a company switch or sign-out", async () => {
  for (const reject of [false,true]) {
    const deferred = Promise.withResolvers();
    const h = harness(() => deferred.promise);
    const pending = loadCompanyEmployeeNotes(h.options);
    if (reject) {
      h.state.authStatus = "unauthenticated";
      deferred.reject(new Error("Old request failed"));
    } else {
      h.choose(south);
      deferred.resolve({data:[northPrivate]});
    }
    assert.equal(await pending, null);
  }
  const error = new Error("Read failed");
  await assert.rejects(loadCompanyEmployeeNotes(harness(async () => ({error})).options), error);
});
