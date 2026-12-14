import test from "node:test";
import assert from "node:assert/strict";
import { createCompanySessionController } from "../platform/company-session-controller.mjs";

const companies = [
  { id: "co-a", name: "Alpha", role: "owner", slug: "alpha" },
  { id: "co-b", name: "Beta", role: "member", slug: "beta" }
];

function selected(company) {
  return {
    success: true,
    actor: { user_id: "user-1", company_id: company.id, role: company.role, employee_code: null },
    company,
    available_companies: companies,
    company_settings: { timezone: "Africa/Cairo" }
  };
}

test("loads a single server-resolved company into in-memory active session", async () => {
  const controller = createCompanySessionController({
    invoke: async (_name, options) => ({ data: selected(companies[0]), error: null })
  });
  const state = await controller.load();
  assert.equal(state.status, "ready");
  assert.equal(state.active.company.id, "co-a");
  assert.equal(state.active.actor.role, "owner");
  assert.equal(state.companies.length, 2);
});

test("requires explicit selection when the server reports multiple companies", async () => {
  const controller = createCompanySessionController({
    invoke: async () => ({
      data: {
        code: "COMPANY_SELECTION_REQUIRED",
        requires_company_selection: true,
        companies
      },
      error: null
    })
  });
  const state = await controller.load();
  assert.equal(state.status, "selection_required");
  assert.equal(state.active, null);
  assert.deepEqual(state.companies.map(item => item.id), ["co-a", "co-b"]);
});

test("rejects a company not offered by the server without invoking the endpoint", async () => {
  let calls = 0;
  const controller = createCompanySessionController({
    invoke: async () => {
      calls++;
      return { data: { code: "COMPANY_SELECTION_REQUIRED", requires_company_selection: true, companies }, error: null };
    }
  });
  await controller.load();
  const state = await controller.selectCompany("co-secret");
  assert.equal(state.status, "error");
  assert.equal(state.reason, "company_not_available");
  assert.equal(calls, 1);
});

test("resolves a selected company again through the authenticated server endpoint", async () => {
  const calls = [];
  const controller = createCompanySessionController({
    invoke: async (_name, options) => {
      calls.push(options.body);
      return { data: calls.length === 1
        ? { code: "COMPANY_SELECTION_REQUIRED", requires_company_selection: true, companies }
        : selected(companies[1]), error: null };
    }
  });
  await controller.load();
  const state = await controller.selectCompany("co-b");
  assert.deepEqual(calls, [{}, { company_id: "co-b" }]);
  assert.equal(state.status, "ready");
  assert.equal(state.active.company.id, "co-b");
});

test("reset invalidates in-flight responses and clears active company", async () => {
  let finish;
  const controller = createCompanySessionController({
    invoke: () => new Promise(resolve => { finish = resolve; })
  });
  const pending = controller.load();
  const reset = controller.reset();
  finish({ data: selected(companies[0]), error: null });
  await pending;
  assert.equal(reset.status, "idle");
  assert.equal(controller.getSnapshot().active, null);
});

test("session errors fail closed without retaining the previous company", async () => {
  let count = 0;
  const controller = createCompanySessionController({
    invoke: async () => {
      count++;
      return count === 1
        ? { data: selected(companies[0]), error: null }
        : { data: { code: "ACCOUNT_INACTIVE" }, error: { code: "403" } };
    }
  });
  await controller.load();
  const state = await controller.load();
  assert.equal(state.status, "error");
  assert.equal(state.active, null);
  assert.equal(state.reason, "account_inactive");
});

test("dispose prevents late requests from publishing a new active company", async () => {
  let finish;
  const changes = [];
  const controller = createCompanySessionController({
    onChange: state => changes.push(state.status),
    invoke: () => new Promise(resolve => { finish = resolve; })
  });
  const pending = controller.load();
  controller.dispose();
  finish({ data: selected(companies[0]), error: null });
  await pending;
  assert.equal(controller.getSnapshot().active, null);
  assert.equal(changes.at(-1), "loading");
});


test("switching companies clears the previous active company before resolving the new one", async () => {
  let call = 0;
  let finishSwitch;
  const controller = createCompanySessionController({
    invoke: (_name, options) => {
      call++;
      if (call === 1) {
        return Promise.resolve({ data: { code: "COMPANY_SELECTION_REQUIRED", requires_company_selection: true, companies }, error: null });
      }
      if (call === 2) {
        assert.deepEqual(options.body, { company_id: "co-a" });
        return Promise.resolve({ data: selected(companies[0]), error: null });
      }
      assert.deepEqual(options.body, { company_id: "co-b" });
      return new Promise(resolve => { finishSwitch = resolve; });
    }
  });
  await controller.load();
  const firstSelection = await controller.selectCompany("co-a");
  assert.equal(firstSelection.status, "ready");
  assert.equal(firstSelection.active.company.id, "co-a");

  const pending = controller.selectCompany("co-b");
  const duringSwitch = controller.getSnapshot();
  assert.equal(duringSwitch.status, "loading");
  assert.equal(duringSwitch.active, null);

  finishSwitch({ data: { code: "COMPANY_CONTEXT_UNAVAILABLE" }, error: { message: "context unavailable" } });
  const failed = await pending;
  assert.equal(failed.status, "error");
  assert.equal(failed.active, null);
});

test("latest company selection wins when an earlier selection resolves later", async () => {
  let call = 0;
  const pendingByCompany = new Map();
  const controller = createCompanySessionController({
    invoke: (_name, options) => {
      call++;
      if (call === 1) {
        return Promise.resolve({ data: { code: "COMPANY_SELECTION_REQUIRED", requires_company_selection: true, companies }, error: null });
      }
      const companyId = options.body.company_id;
      return new Promise(resolve => pendingByCompany.set(companyId, resolve));
    }
  });
  await controller.load();
  const selectA = controller.selectCompany("co-a");
  const selectB = controller.selectCompany("co-b");
  pendingByCompany.get("co-b")({ data: selected(companies[1]), error: null });
  const resultB = await selectB;
  pendingByCompany.get("co-a")({ data: selected(companies[0]), error: null });
  await selectA;
  assert.equal(resultB.active.company.id, "co-b");
  assert.equal(controller.getSnapshot().status, "ready");
  assert.equal(controller.getSnapshot().active.company.id, "co-b");
});


test("rejected company selection invalidates an older pending valid selection", async () => {
  let finishSelection;
  let call = 0;
  const controller = createCompanySessionController({
    invoke: (_name, options) => {
      call++;
      if (call === 1) {
        return Promise.resolve({
          data: { code: "COMPANY_SELECTION_REQUIRED", requires_company_selection: true, companies },
          error: null
        });
      }
      assert.deepEqual(options.body, { company_id: "co-a" });
      return new Promise(resolve => { finishSelection = resolve; });
    }
  });

  await controller.load();
  const pendingValidSelection = controller.selectCompany("co-a");
  assert.equal(controller.getSnapshot().status, "loading");

  const rejectedSelection = await controller.selectCompany("co-secret");
  assert.equal(rejectedSelection.status, "error");
  assert.equal(rejectedSelection.reason, "company_not_available");

  finishSelection({ data: selected(companies[0]), error: null });
  await pendingValidSelection;
  assert.equal(controller.getSnapshot().status, "error");
  assert.equal(controller.getSnapshot().reason, "company_not_available");
  assert.equal(controller.getSnapshot().active, null);
});

test("revalidation coalesces focus and visibility, leaves the open context intact and throttles repeats", async () => {
  let finish, calls = 0;
  const published = [];
  const controller = createCompanySessionController({
    invoke: (_name, { body }) => {
      calls++;
      if (calls === 1) return Promise.resolve({ data: selected(companies[0]) });
      assert.deepEqual(body, { company_id: "co-a" });
      return new Promise(resolve => { finish = resolve; });
    },
    onChange: state => published.push(state.status)
  });
  const initial = await controller.load();
  const first = controller.revalidate();
  assert.equal(controller.revalidate(), first);
  await Promise.resolve();
  assert.equal(controller.getSnapshot().active, initial.active);
  finish({ data: selected(companies[0]) });
  assert.equal((await first).active, initial.active);
  await controller.revalidate();
  assert.equal(calls, 2);
  assert.deepEqual(published, ["loading", "ready"]);
});

test("revalidation preserves the open context on a disconnected request but closes on explicit denial", async () => {
  let calls = 0;
  const controller = createCompanySessionController({ invoke: async () => {
    if (++calls === 1) return { data: selected(companies[0]) };
    if (calls === 2) throw new Error("offline");
    return { data: { code: "COMPANY_ACCESS_DENIED" } };
  }});
  const initial = await controller.load();
  assert.equal((await controller.revalidate()).active, initial.active);
  const blocked = await controller.revalidate({ force: true });
  assert.equal(blocked.active, null);
  assert.equal(blocked.reason, "company_access_denied");
});

test("a pending refresh cannot overwrite a workspace switch or sign out", async () => {
  let finish, hold = false;
  const controller = createCompanySessionController({ invoke: (_name, { body }) => {
    if (hold) return new Promise(resolve => { finish = resolve; });
    return Promise.resolve({ data: selected(body.company_id === "co-b" ? companies[1] : companies[0]) });
  }});
  await controller.load();
  hold = true;
  const first = controller.revalidate();
  await Promise.resolve();
  hold = false;
  await controller.selectCompany("co-b");
  finish({ data: { code: "ACCOUNT_INACTIVE" } });
  assert.equal((await first).active.company.id, "co-b");
  hold = true;
  const second = controller.revalidate();
  await Promise.resolve();
  controller.reset();
  finish({ data: selected(companies[1]) });
  assert.equal((await second).status, "idle");
});

test("revalidation rejects a successful response for a different workspace", async () => {
  let calls = 0;
  const controller = createCompanySessionController({ invoke: async () => ({
    data: selected(companies[calls++])
  })});
  await controller.load();
  const current = await controller.revalidate();
  assert.equal(current.reason, "company_context_mismatch");
  assert.equal(current.active, null);
});

test("selecting a workspace rejects a mismatched successful response before opening a dashboard",async()=>{
  const changes=[];
  let replyWithWrongCompany=true;
  const controller=createCompanySessionController({
    onChange:s=>changes.push(s),
    invoke:async(_name,{body})=>({data:body.company_id
      ? selected(companies[replyWithWrongCompany?0:1])
      : {code:"COMPANY_SELECTION_REQUIRED",requires_company_selection:true,companies},error:null}),
  });
  await controller.load();
  const rejected=await controller.selectCompany("co-b");
  assert.equal(rejected.status,"error");
  assert.equal(rejected.reason,"company_context_mismatch");
  assert.equal(rejected.active,null);
  assert.deepEqual(rejected.companies,[]);
  assert.ok(changes.every(s=>s.active===null));
  replyWithWrongCompany=false;
  await controller.load();
  const recovered=await controller.selectCompany("co-b");
  assert.equal(recovered.active.company.id,"co-b");
});

test("a denied initial workspace leaves remaining offered companies unselected", async()=>{
  const calls=[];
  const controller=createCompanySessionController({invoke:async (_name,{body})=>{
    calls.push(body);
    if(!body.company_id)return {data:{code:"COMPANY_SELECTION_REQUIRED",requires_company_selection:true,companies}};
    if(body.company_id==="co-a")return {error:{context:new Response(JSON.stringify({code:"COMPANY_ACCESS_DENIED"}),{status:403})}};
    return {data:{...selected(companies[1]),available_companies:[companies[1]]}};
  }});
  await controller.load();
  const unavailable=await controller.selectCompany("co-a");
  assert.equal(unavailable.active,null);
  assert.equal(unavailable.status,"selection_required");
  assert.equal(unavailable.reason,"company_access_denied");
  assert.deepEqual(unavailable.companies.map(x=>x.id),["co-b"]);
  assert.deepEqual(calls,[{},{company_id:"co-a"}]);
  assert.equal((await controller.selectCompany("co-b")).active.company.id,"co-b");
  assert.deepEqual(calls,[{},{company_id:"co-a"},{company_id:"co-b"}]);
});

test("workspace choices do not survive a global account suspension or a denied switch from an open company",async()=>{
  for(const mode of ["ACCOUNT_INACTIVE","COMPANY_ACCESS_DENIED"]){
    let count=0;
    const c=createCompanySessionController({invoke:async()=>{
      if(count++===0)return {data:mode==="ACCOUNT_INACTIVE"?
        {code:"COMPANY_SELECTION_REQUIRED",requires_company_selection:true,companies}:selected(companies[0])};
      return {error:{context:new Response(JSON.stringify({code:mode}),{status:403})}};
    }});
    await c.load();
    const r=await c.selectCompany("co-b");
    assert.equal(r.status,"error");assert.equal(r.active,null);assert.deepEqual(r.companies,[]);
  }
});
