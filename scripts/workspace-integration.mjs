import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
const db = process.argv[2];
const uuid = () => crypto.randomUUID();
const sql = (q) =>
  execFileSync("docker", ["exec", db, "psql", "-U", "postgres", "-Atc", q], {
    encoding: "utf8",
  }).trim();
async function post(url, body, jwt) {
  const r = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(jwt ? { Authorization: "Bearer " + jwt } : {}),
    },
    body: JSON.stringify(body),
  });
  const s = await r.text();
  if (!r.ok) throw Error(r.status + " " + s);
  return s ? JSON.parse(s) : null;
}
const auth = (path, data, jwt) =>
  post("http://127.0.0.1:19999/" + path, data, jwt);
async function account() {
  const creds = {
    email: uuid() + "@example.org",
    password: "Fixture9" + uuid(),
  };
  const a = await auth("signup", creds);
  const id = a.user.id;
  assert.match(id, /^[0-9a-f-]{36}$/);
  sql("insert into profiles(id) values('" + id + "')");
  const rpc = (fn, args = {}) =>
    post("http://127.0.0.1:13000/rpc/" + fn, args, a.access_token);
  return { id, rpc, creds };
}
const owner = await account(),
  member = await account(),
  leader = await account(),
  manager = await account();
const rpc = owner.rpc;
assert.deepEqual(await rpc("workspace_list"), []);
const create = (who, modules, slug = uuid()) =>
  who.rpc("onboard_workspace", {
    data: {
      slug,
      name: modules[0],
      activity: "sample",
      country: "EG",
      currency: "EGP",
      timezone: "UTC",
      modules,
    },
  });
const bad = uuid();
await assert.rejects(create(owner, ["tasks", "projects"], bad), /400/);
assert.equal(
  sql("select count(*) from companies where slug='" + bad + "'"),
  "0",
);
const c = await create(owner, ["tasks"]),
  sales = await create(member, ["sales"]),
  attendance = await create(owner, ["attendance"]);
assert.deepEqual((await rpc("workspace_context", { c: attendance })).modules, [
  "attendance",
]);
assert.deepEqual(
  (await member.rpc("workspace_context", { c: sales })).modules,
  ["sales"],
);
await assert.rejects(rpc("workspace_context", { c: sales }), /403/);
for (const [user, role] of [
  [member, "member"],
  [leader, "team_leader"],
  [manager, "manager"],
])
  sql(
    "insert into company_memberships(company_id,user_id,role) values('" +
      c +
      "','" +
      user.id +
      "','" +
      role +
      "')",
  );
assert.equal((await member.rpc("workspace_list")).length, 2);
const setup = (op, data) => rpc("workspace_setup", { c, op, data });
const context = () => rpc("workspace_context", { c });
await setup("department", { name: "Demo" });
await setup("team", {
  name: "One",
  department: (await context()).departments[0].id,
});
const team = (await context()).teams[0].id;
for (const user of [member, leader])
  await setup("assign", { user: user.id, title: "Tester", team });
const scope = { company: c, system_key: "tasks" };
const form = (who) => who.rpc("workspace_form", scope);
const toggle = (p_enabled) => ({
  p_company_id: c,
  p_module: "tasks",
  p_enabled,
});
await assert.rejects(member.rpc("set_company_module", toggle(false)), /403/);
await assert.rejects(form(member), /403/);
for (const role of ["manager", "member", "team_leader"])
  await setup("rule", {
    module: "tasks",
    role,
    actions: role === "member" ? ["read", "add", "edit"] : ["read", "approve"],
  });
const field = {
  key: "memo",
  label: "Memo",
  type: "text",
  required: true,
  active: true,
  view: ["member", "manager", "team_leader"],
  edit: ["member"],
  max: 12,
};
const definition = {
  ...scope,
  expected: 0,
  steps: ["team_leader", "manager"],
  resubmit: true,
  fields: [field, { ...field, key: "hidden", edit: [], view: [] }],
};
await rpc("define_workspace_form", definition);
assert.equal((await form(member)).fields.length, 1);
const act = (
  who,
  action,
  expected,
  item = null,
  payload = {},
  reason = null,
  token = uuid(),
) =>
  who.rpc("workspace_action", {
    ...scope,
    action,
    expected,
    item,
    payload,
    reason,
    token,
  });
for (const payload of [
  {},
  { memo: "ok", hidden: "bad" },
  { memo: "1234567890123" },
])
  await assert.rejects(act(member, "submit", 1, null, payload), /400|403/);
const token = uuid(),
  send = () => act(member, "submit", 1, null, { memo: "first" }, null, token);
const [item, retry] = await Promise.all([send(), send()]);
assert.equal(item, retry);
await assert.rejects(act(manager, "approve", 1, item), /403/);
await assert.rejects(act(member, "approve", 1, item), /403/);
await act(leader, "reject", 1, item, {}, "fix");
await act(member, "resubmit", 2, item, { memo: "second" });
await act(leader, "approve", 3, item);
await assert.rejects(act(leader, "approve", 3, item), /400/);
await act(manager, "approve", 4, item);
const record = (await form(member)).items[0];
assert.equal(record.state, "approved");
assert.equal(record.history.length, 5);
await rpc("define_workspace_form", {
  ...definition,
  expected: 1,
  fields: [{ ...field, active: false }],
});
assert.equal((await form(member)).items[0].values, null);
assert.equal((await form(owner)).items[0].values.memo, "second");
await rpc("set_company_module", toggle(false));
await assert.rejects(form(member), /403/);
const login = await auth("token?grant_type=password", member.creds);
const refreshed = await auth("token?grant_type=refresh_token", {
  refresh_token: login.refresh_token,
});
assert.equal(refreshed.user.id, member.id);
await auth("logout", {}, refreshed.access_token);
await assert.rejects(
  auth("token?grant_type=refresh_token", {
    refresh_token: refreshed.refresh_token,
  }),
  /400/,
);
console.log("Workspace integration passed");
const direct = { company: sales, system_key: "sales" };
const files = [
  { ...field, type: "attachment", key: "receipt" },
  { ...field, type: "amount", key: "amount", max: 200 },
];
await member.rpc("define_workspace_form", {
  ...direct,
  expected: 0,
  steps: [],
  resubmit: false,
  fields: files,
});
const path = await member.rpc("workspace_upload", {
  ...direct,
  field_key: "receipt",
});
assert.match(path, /^[a-f0-9-]{36}\/[a-f0-9-]{36}$/);
const receipt = path.split("/")[1];
const submit = () =>
  member.rpc("workspace_action", {
    ...direct,
    token: uuid(),
    action: "submit",
    expected: 1,
    payload: { receipt, amount: 10.5 },
  });
await assert.rejects(submit(), /400/);
const asUser = (user, q) =>
  sql(
    "set role authenticated;set request.jwt.claims='{" +
      '"sub":"' +
      user.id +
      '"' +
      "}';" +
      q,
  );
asUser(
  member,
  "insert into storage.objects(bucket_id,name) values('workspace-forms','" +
    path +
    "')",
);
const row = await submit();
const count = "select count(*) from storage.objects where name='" + path + "'";
assert.equal(asUser(owner, count).split("\n").pop(), "0");
assert.equal(asUser(member, count).split("\n").pop(), "1");
await member.rpc("workspace_action", {
  ...direct,
  token: uuid(),
  action: "edit",
  item: row,
  expected: 1,
  payload: { amount: 20 },
});
assert.equal(
  (await member.rpc("workspace_form", direct)).items[0].values.amount,
  20,
);
await member.rpc("workspace_action", {
  ...direct,
  token: uuid(),
  action: "delete",
  item: row,
  expected: 2,
});
assert.equal(asUser(member, count).split("\n").pop(), "0");
console.log("Storage policy and direct entry passed");
const employees = { company: c, system_key: "employees" };
const sample = {
  long: "A long comment",
  number: 0,
  date: "2026-12-12",
  time: "14:15",
  select: "One",
  multi: ["One", "Two"],
  boolean: false,
};
await rpc("define_workspace_form", {
  ...employees,
  expected: 0,
  resubmit: false,
  steps: ["manager"],
  fields: Object.keys(sample).map((type) => ({
    key: type,
    type,
    label: type,
    options: ["One", "Two"],
    view: [],
    edit: [],
    active: true,
    required: true,
  })),
});
const submitEmployee = (payload) =>
  rpc("workspace_action", {
    ...employees,
    token: uuid(),
    action: "submit",
    expected: 1,
    payload,
  });
for (const invalid of [
  { date: "2026-02-30" },
  { time: "25:00" },
  { select: "Other" },
  { multi: ["Other"] },
  { boolean: "false" },
  { number: "0" },
]) {
  await assert.rejects(submitEmployee({ ...sample, ...invalid }), /400/);
}
const request = await submitEmployee(sample);
assert.deepEqual(
  (await rpc("workspace_form", employees)).items[0].values,
  sample,
);
await assert.rejects(
  rpc("workspace_action", {
    ...employees,
    token: uuid(),
    action: "approve",
    expected: 1,
    item: request,
  }),
  /403/,
);
console.log("All form types and self-approval denial passed");
