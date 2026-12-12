import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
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
  return { id, rpc, creds, token: a.access_token };
}
const owner = await account(),
  member = await account(),
  leader = await account(),
  manager = await account();
const rpc = owner.rpc;
assert.deepEqual(await rpc("workspace_list"), []);
const schedule = {
  work_start: "08:30", work_end: "16:30", break_minutes: 30,
  grace_minutes: 5, allowed_radius_m: 80, latitude: 30, longitude: 31,
};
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
      ...(modules.includes("attendance") ? { attendance: schedule } : {}),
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
assert.deepEqual((await rpc("workspace_context", { c: attendance })).attendance, schedule);
await assert.rejects(rpc("set_company_module", {
  p_company_id: c, p_module: "attendance", p_enabled: true,
}), /400/);
await assert.rejects(member.rpc("workspace_setup", {
  c: attendance, op: "attendance", data: schedule,
}), /403/);
await assert.rejects(rpc("workspace_setup", {
  c: attendance, op: "attendance", data: { ...schedule, latitude: 100 },
}), /400/);
const revised = { ...schedule, work_start: "07:30", allowed_radius_m: 105 };
await rpc("workspace_setup", { c: attendance, op: "attendance", data: revised });
assert.deepEqual((await rpc("workspace_context", { c: attendance })).attendance, revised);
await assert.rejects(rpc("workspace_claim_orphan_uploads"), /40[134]/);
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
for (let n = 0; n < 25; n++) await setup("department", { name: "Fixture " + n });
const directory = await rpc("workspace_directory", { c, kind: "departments" });
assert.equal(directory.items.length, 25);
assert.equal((await rpc("workspace_directory", {
  c, kind: "departments", after_id: directory.next_cursor,
})).items.length, 1);
await assert.rejects(member.rpc("workspace_directory", { c, kind: "members" }), /403/);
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
await assert.rejects(act(member, "submit", 1, null, { memo: "changed" }, null, token), /400/);

// Independent actors in the same company and in a second company.
const secondTasks = await create(manager, ["tasks"]);
const secondScope = { company: secondTasks, system_key: "tasks" };
await manager.rpc("define_workspace_form", { ...definition, ...secondScope, steps: [] });
const writes = await Promise.all([
  ...Array.from({ length: 8 }, (_, n) => act(member, "submit", 1, null, { memo: "member" + n })),
  ...Array.from({ length: 8 }, (_, n) => act(owner, "submit", 1, null, { memo: "owner" + n, hidden: "own" })),
  ...Array.from({ length: 8 }, (_, n) => manager.rpc("workspace_action", {
    ...secondScope, expected: 1, token: uuid(), action: "submit", payload: { memo: "second" + n, hidden: "own" },
  })),
]);
assert.equal(new Set(writes).size, writes.length);
assert.equal((await form(member)).items.length, 9);
assert.equal((await manager.rpc("workspace_form", secondScope)).items.length, 8);
await assert.rejects(member.rpc("workspace_form", secondScope), /403/);
await setup("rule", { module: "tasks", role: "member", actions: ["read"] });
await assert.rejects(act(member, "submit", 1, null, { memo: "denied" }), /403/);
await setup("rule", { module: "tasks", role: "member", actions: ["read", "add", "edit"] });
sql("update public.company_memberships set status='suspended' where company_id='" + c + "' and user_id='" + member.id + "'");
await assert.rejects(form(member), /403/);
assert.equal((await member.rpc("workspace_context", { c: sales })).admin, true);
sql("update public.company_memberships set status='active' where company_id='" + c + "' and user_id='" + member.id + "'");
sql("update public.profiles set account_status='suspended' where id='" + member.id + "'");
await assert.rejects(form(member), /403/);
await assert.rejects(member.rpc("workspace_context", { c: sales }), /403/);
sql("update public.profiles set account_status='active' where id='" + member.id + "'");
if (process.env.WORKSPACE_FIXTURE_JWT_SECRET) {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = b64({ alg: "HS256", typ: "JWT" }) + "." + b64({
    sub: member.id, role: "authenticated", exp: Math.floor(Date.now() / 1000) - 900,
  });
  const expired = claims + "." + createHmac("sha256", process.env.WORKSPACE_FIXTURE_JWT_SECRET)
    .update(claims).digest("base64url");
  await assert.rejects(post("http://127.0.0.1:13000/rpc/workspace_action", {
    ...scope, token: uuid(), action: "submit", expected: 1, payload: { memo: "expired" },
  }, expired), /401/);
  console.log("Expired session blocked at mutation API");
}
console.log("Concurrent staff and company isolation, changed permissions and suspensions passed");
await assert.rejects(act(manager, "approve", 1, item), /403/);
await assert.rejects(act(member, "approve", 1, item), /403/);
await act(leader, "reject", 1, item, {}, "fix");
await act(member, "resubmit", 2, item, { memo: "second" });
await act(leader, "approve", 3, item);
await assert.rejects(act(leader, "approve", 3, item), /400/);
await act(manager, "approve", 4, item);
const record = (await form(member)).items.find((row) => row.id === item);
assert.equal(record.state, "approved");
assert.equal(record.history.length, 5);
const changeSchema = () => rpc("define_workspace_form", {
  ...definition,
  expected: 1,
  fields: [{ ...field, active: false }],
});
const versions = await Promise.allSettled([changeSchema(), changeSchema()]);
assert.equal(versions.filter((result) => result.status === "fulfilled").length, 1);
assert.match(versions.find((result) => result.status === "rejected").reason.message, /400/);
assert.equal((await form(member)).items.find((row) => row.id === item).values, null);
const historical = (await form(owner)).items.find((row) => row.id === item);
assert.equal(historical.values.memo, "second");
assert.equal(historical.version, 1);
assert.deepEqual(historical.history, record.history);
await assert.rejects(act(member, "edit", 1, writes[0], { memo: "changed" }), /400/);
console.log("Concurrent schema edit and immutable record history passed");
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
const storageUrl = process.env.WORKSPACE_STORAGE_ORIGIN;
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ZkAAAAASUVORK5CYII=", "base64");
async function objectRequest(method, route, token, body, contentType = "application/json") {
  const origin = new URL(storageUrl);
  assert.equal(origin.hostname, "127.0.0.1");
  return fetch(new URL(route, origin), {
    method, redirect: "error",
    headers: { ...(token ? { Authorization: "Bearer " + token } : {}), "Content-Type": contentType },
    body,
  });
}
const upload = (path, account) => objectRequest(
  "POST", "/object/workspace-forms/" + path, account.token, png, "image/png"
);
const download = (path, account) => objectRequest(
  "GET", "/object/authenticated/workspace-forms/" + path, account.token
);
async function denied(response) {
  assert([400, 401, 403, 404].includes(response.status), await response.text());
}
if (storageUrl) {
  await denied(await upload(path, owner));
  const response = await upload(path, member);
  if (!response.ok) assert.fail(await response.text());
  await denied(await download(path, member));
} else asUser(
  member,
  "insert into storage.objects(bucket_id,name) values('workspace-forms','" +
    path +
    "')",
);
const row = await submit();
const count = "select count(*) from storage.objects where name='" + path + "'";
assert.equal(asUser(owner, count).split("\n").pop(), "0");
assert.equal(asUser(member, count).split("\n").pop(), "1");
if (storageUrl) {
  const response = await download(path, member);
  if (!response.ok) assert.fail(await response.text());
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  await denied(await download(path, owner));
  await denied(await objectRequest("GET", "/object/public/workspace-forms/" + path));
  await denied(await objectRequest("GET", "/object/authenticated/workspace-forms/" + path));
  await objectRequest("DELETE", "/object/workspace-forms", member.token, JSON.stringify({ prefixes: [path] }));
  assert.equal((await download(path, member)).ok, true);
}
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
if (storageUrl) {
  const orphan = await member.rpc("workspace_upload", { ...direct, field_key: "receipt" });
  const uploaded = await upload(orphan, member);
  assert(uploaded.ok, await uploaded.text());
  sql("update private.workspace_uploads set expires_at=now()-interval '1 minute' where object_id='" + orphan.split("/")[1] + "'");
  const key = process.env.WORKSPACE_LOCAL_SERVICE_KEY;
  assert(key);
  const serviceRpc = (name, args) => post("http://127.0.0.1:13000/rpc/" + name, args, key);
  const { cleanupWorkspaceOrphans } = await import("./workspace-clean-orphans.mjs");
  assert((await serviceRpc("workspace_claim_orphan_uploads", {})).some((row) => row.path === orphan));
  assert.equal(await serviceRpc("workspace_finish_orphan_upload", { path: orphan }), false);
  const cleanupOptions = { endpoint: process.env.WORKSPACE_LOCAL_URL, key };
  assert.equal(await cleanupWorkspaceOrphans(cleanupOptions), 1);
  assert.equal(await cleanupWorkspaceOrphans(cleanupOptions), 0);
  const credentials = mkdtempSync(join(tmpdir(), "teamhub-fixture-credentials-"));
  try {
    writeFileSync(join(credentials, "service-key"), key, { mode: 0o600 });
    const result = execFileSync(process.execPath, [
      fileURLToPath(new URL("./workspace-clean-orphans.mjs", import.meta.url)),
    ], {
      encoding: "utf8",
      env: {
        CREDENTIALS_DIRECTORY: credentials,
        WORKSPACE_LOCAL_URL: process.env.WORKSPACE_LOCAL_URL,
      },
    });
    assert.match(result, /0 orphan reservations removed/);
  } finally {
    rmSync(credentials, { recursive: true });
  }
  await denied(await download(orphan, { token: key }));
  assert.equal((await download(path, { token: key })).ok, true);
  console.log("Real Storage upload, download, denial and orphan deletion passed");
}
sql(`insert into private.workspace_uploads(c,m,owner_id,object_id,field_key)
 select '${sales}','sales','${member.id}',gen_random_uuid(),'receipt' from generate_series(1,99)`);
const reserve = () => member.rpc("workspace_upload", { ...direct, field_key: "receipt" });
const reservations = await Promise.allSettled([reserve(), reserve()]);
assert.equal(reservations.filter((result) => result.status === "fulfilled").length, 1);
assert.match(reservations.find((result) => result.status === "rejected").reason.message, /429/);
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
await submitEmployee(sample);
const firstPage = await rpc("workspace_form", { ...employees, page_size: 1 });
const allVisible = (await rpc("workspace_form", employees)).items ?? [];
assert.equal(firstPage.items.length, 1);
assert(firstPage.next_cursor);
if (allVisible.length > 1) {
  const secondPage = await rpc("workspace_form", {
    ...employees, page_size: 1, after_id: firstPage.next_cursor,
  });
  assert.equal(secondPage.items[0].id, allVisible[1].id);
}
await assert.rejects(rpc("workspace_form", { ...employees, page_size: 51 }), /400/);
await assert.rejects(member.rpc("workspace_form_history", {
  company: attendance, system_key: "attendance", item: request, before_revision: 2,
}), /403/);
console.log("All form types and self-approval denial passed");

if (process.env.WORKSPACE_BENCHMARK === "1") {
  // Rows are generated only in the disposable fixture selected above.
  const prefix = "bench-" + uuid();
  sql(`
    with companies as (
      insert into public.companies(name,slug)
      select 'Fixture '||n,'${prefix}-'||n from generate_series(1,30) n
      returning id
    ), people as (
      insert into public.profiles(id)
      select gen_random_uuid() from generate_series(1,6000)
      returning id
    ), indexed_companies as (
      select id,row_number() over(order by id) as n from companies
    ), indexed_people as (
      select id,row_number() over(order by id) as n from people
    )
    insert into public.company_memberships(company_id,user_id,role,status)
    select c.id,p.id,'member','active' from indexed_people p
    join indexed_companies c on c.n=(p.n-1)%30+1;
    insert into public.company_memberships(company_id,user_id,role,status)
    select id,'${manager.id}','owner','active' from public.companies where slug like '${prefix}-%';
    insert into public.company_memberships(company_id,user_id,role,status)
    select '${secondTasks}',user_id,'member','active' from public.company_memberships m
    join public.companies w on w.id=m.company_id where w.slug like '${prefix}-%' and m.role='member';
    insert into private.form_items(c,m,v,author,payload,state)
    select '${secondTasks}','tasks',1,'${manager.id}',jsonb_build_object('memo','Fixture '||n),'approved'
    from generate_series(1,12000) n;
    analyze public.company_memberships;
    analyze private.form_items;
  `);
  const operations = {
    memberships: () => manager.rpc("workspace_list"),
    directory: () => manager.rpc("workspace_directory", { c: secondTasks, kind: "members" }),
    records: () => manager.rpc("workspace_form", secondScope),
  };
  assert.equal((await operations.memberships()).length, 26);
  const staffPage = await operations.directory();
  assert.equal(staffPage.items.length, 25);
  assert.equal((await manager.rpc("workspace_directory", {
    c: secondTasks, kind: "members", after_id: staffPage.next_cursor,
  })).items.length, 25);
  assert.equal((await operations.records()).items.length, 25);
  for (const [name, run] of Object.entries(operations)) {
    const times = [];
    for (let batch = 0; batch < 5; batch++)
      await Promise.all(Array.from({ length: 8 }, async () => {
        const start = performance.now();
        await run();
        times.push(performance.now() - start);
      }));
    times.sort((a, b) => a - b);
    console.log(`Fixture benchmark ${name}: p50 ${times[19].toFixed(1)} ms, p95 ${times[37].toFixed(1)} ms (40 calls, 8 concurrent)`);
  }
}
