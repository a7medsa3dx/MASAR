import test from "node:test";
import assert from "node:assert/strict";
import { createAuthenticatedCompanySession } from "../platform/company-session-runtime.mjs";

const company = { id: "co-a", name: "Alpha", role: "owner" };
const response = {
  success: true,
  actor: { user_id: "user-a", company_id: "co-a", role: "owner" },
  company,
  available_companies: [company]
};

function mockSupabase({ session = null, invoke } = {}) {
  let authListener;
  let unsubscribeCalls = 0;
  const calls = [];
  const client = {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      onAuthStateChange: callback => {
        authListener = callback;
        return { data: { subscription: { unsubscribe: () => { unsubscribeCalls++; } } } };
      }
    },
    functions: {
      invoke: async (name, options) => {
        calls.push({ name, options });
        return invoke ? invoke(name, options) : { data: response, error: null };
      }
    }
  };
  return {
    client,
    calls,
    emit: (event, nextSession) => authListener?.(event, nextSession),
    unsubscribeCount: () => unsubscribeCalls
  };
}

test("resolves company context only after an authenticated session is found", async () => {
  const mock = mockSupabase({ session: { user: { id: "user-a" } } });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  const state = await runtime.start();
  assert.equal(state.authStatus, "authenticated");
  assert.equal(state.userId, "user-a");
  assert.equal(state.company.status, "ready");
  assert.equal(state.company.active.company.id, "co-a");
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].name, "company-context");
});

test("start is safe to call repeatedly or as a detached method", async () => {
  const mock = mockSupabase({ session: { user: { id: "user-a" } } });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  const start = runtime.start;
  await start();
  await runtime.start();
  assert.equal(mock.calls.length, 1);
});

test("does not call company context for an unauthenticated visitor", async () => {
  const mock = mockSupabase();
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  const state = await runtime.start();
  assert.equal(state.authStatus, "unauthenticated");
  assert.equal(state.company.active, null);
  assert.equal(mock.calls.length, 0);
});

test("sign-out clears active company and a later sign-in resolves a fresh context", async () => {
  const mock = mockSupabase({
    session: { user: { id: "user-a" } },
    invoke: async () => ({ data: { ...response, actor: { ...response.actor, user_id: "user-b" } }, error: null })
  });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  await runtime.start();
  mock.emit("SIGNED_OUT", null);
  assert.equal(runtime.getSnapshot().authStatus, "unauthenticated");
  assert.equal(runtime.getSnapshot().company.active, null);
  mock.emit("SIGNED_IN", { user: { id: "user-b" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.getSnapshot().userId, "user-b");
  assert.equal(runtime.getSnapshot().company.status, "ready");
  assert.equal(mock.calls.length, 2);
});

test("same-user token refresh does not issue duplicate company-context requests", async () => {
  const mock = mockSupabase({ session: { user: { id: "user-a" } } });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  await runtime.start();
  mock.emit("TOKEN_REFRESHED", { user: { id: "user-a" } });
  assert.equal(mock.calls.length, 1);
});

test("account switch invalidates the old company and resolves the new account", async () => {
  const mock = mockSupabase({ session: { user: { id: "user-a" } } });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  await runtime.start();
  mock.emit("SIGNED_IN", { user: { id: "user-b" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.getSnapshot().userId, "user-b");
  assert.equal(mock.calls.length, 2);
});

test("company selection is blocked before authentication and after stop", async () => {
  const mock = mockSupabase();
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  await assert.rejects(runtime.selectCompany("co-a"), /authenticated session/);
  await runtime.start();
  runtime.stop();
  await assert.rejects(runtime.selectCompany("co-a"), /stopped/);
  assert.equal(mock.unsubscribeCount(), 1);
});

test("Auth getSession errors fail closed and clear company state", async () => {
  const mock = mockSupabase();
  mock.client.auth.getSession = async () => ({ data: { session: null }, error: new Error("auth unavailable") });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  const state = await runtime.start();
  assert.equal(state.authStatus, "error");
  assert.equal(state.company.active, null);
  assert.equal(mock.calls.length, 0);
});

test("auth event wins over a stale getSession result during startup", async () => {
  let finishGetSession;
  let authListener;
  const calls = [];
  const client = {
    auth: {
      getSession: () => new Promise(resolve => { finishGetSession = resolve; }),
      onAuthStateChange: callback => {
        authListener = callback;
        return { data: { subscription: { unsubscribe() {} } } };
      }
    },
    functions: {
      invoke: async (name, options) => {
        calls.push({ name, options });
        return { data: { ...response, actor: { ...response.actor, user_id: "user-b" } }, error: null };
      }
    }
  };
  const runtime = createAuthenticatedCompanySession({ supabase: client });
  const starting = runtime.start();

  authListener("SIGNED_IN", { user: { id: "user-b" } });
  finishGetSession({ data: { session: { user: { id: "user-a" } } }, error: null });

  const state = await starting;
  assert.equal(state.authStatus, "authenticated");
  assert.equal(state.userId, "user-b");
  assert.equal(state.company.active.company.id, "co-a");
  assert.equal(calls.length, 1);
});

test("sign-out auth event cannot be overwritten by a stale getSession result", async () => {
  let finishGetSession;
  let authListener;
  let contextCalls = 0;
  const client = {
    auth: {
      getSession: () => new Promise(resolve => { finishGetSession = resolve; }),
      onAuthStateChange: callback => {
        authListener = callback;
        return { data: { subscription: { unsubscribe() {} } } };
      }
    },
    functions: {
      invoke: async () => {
        contextCalls++;
        return { data: response, error: null };
      }
    }
  };
  const runtime = createAuthenticatedCompanySession({ supabase: client });
  const starting = runtime.start();

  authListener("SIGNED_OUT", null);
  finishGetSession({ data: { session: { user: { id: "user-a" } } }, error: null });

  const state = await starting;
  assert.equal(state.authStatus, "unauthenticated");
  assert.equal(state.userId, null);
  assert.equal(state.company.active, null);
  assert.equal(contextCalls, 0);
});


test("stop clears the previously active company and offered company list", async () => {
  const mock = mockSupabase({ session: { user: { id: "user-a" } } });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  await runtime.start();
  assert.equal(runtime.getSnapshot().company.active.company.id, "co-a");

  runtime.stop();
  const stopped = runtime.getSnapshot();
  assert.equal(stopped.authStatus, "stopped");
  assert.equal(stopped.userId, null);
  assert.equal(stopped.company.status, "idle");
  assert.equal(stopped.company.active, null);
  assert.deepEqual(stopped.company.companies, []);
  assert.equal(mock.unsubscribeCount(), 1);
});


test("late company-context response cannot restore tenant data after stop", async () => {
  let finishContext;
  const mock = mockSupabase({
    session: { user: { id: "user-a" } },
    invoke: () => new Promise(resolve => { finishContext = resolve; })
  });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  const starting = runtime.start();
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(runtime.getSnapshot().company.status, "loading");
  runtime.stop();
  finishContext({ data: response, error: null });
  await starting;

  const stopped = runtime.getSnapshot();
  assert.equal(stopped.authStatus, "stopped");
  assert.equal(stopped.company.active, null);
  assert.deepEqual(stopped.company.companies, []);
  assert.equal(stopped.company.status, "idle");
});


test("late response from previous account cannot overwrite the newly signed-in account", async () => {
  const pending = [];
  const mock = mockSupabase({
    session: { user: { id: "user-a" } },
    invoke: () => new Promise(resolve => pending.push(resolve))
  });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  const starting = runtime.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(pending.length, 1);

  mock.emit("SIGNED_IN", { user: { id: "user-b" } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.getSnapshot().userId, "user-b");
  assert.equal(pending.length, 2);
  assert.equal(runtime.getSnapshot().company.active, null);

  pending[0]({ data: response, error: null });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.getSnapshot().userId, "user-b");
  assert.equal(runtime.getSnapshot().company.active, null);

  pending[1]({
    data: {
      ...response,
      actor: { ...response.actor, user_id: "user-b" }
    },
    error: null
  });
  await starting;
  await new Promise(resolve => setImmediate(resolve));
  const state = runtime.getSnapshot();
  assert.equal(state.userId, "user-b");
  assert.equal(state.company.status, "ready");
  assert.equal(state.company.active.actor.user_id, "user-b");
});


test("rejects a successful company context carrying another user's actor identity", async () => {
  const mock = mockSupabase({ session: { user: { id: "user-b" } } });
  const runtime = createAuthenticatedCompanySession({ supabase: mock.client });
  const state = await runtime.start();
  assert.equal(state.authStatus, "authenticated");
  assert.equal(state.userId, "user-b");
  assert.equal(state.company.status, "error");
  assert.equal(state.company.reason, "AUTH_CONTEXT_MISMATCH");
  assert.equal(state.company.active, null);
});

test("a rejected startup read cannot erase a session confirmed by a newer auth event", async()=>{
  const pending=Promise.withResolvers();
  const mock=mockSupabase({invoke:async()=>({data:response,error:null})});
  mock.client.auth.getSession=()=>pending.promise;
  const runtime=createAuthenticatedCompanySession({supabase:mock.client});
  const starting=runtime.start();
  mock.emit("SIGNED_IN",{user:{id:"user-a"}});
  pending.reject(new Error("stale startup storage error"));
  const state=await starting;
  assert.equal(state.authStatus,"authenticated");
  assert.equal(state.company.active.company.id,"co-a");
  assert.equal(mock.calls.length,1);
});

test("a sign-out reported during subscription cannot be replaced by startup storage", async()=>{
  const mock=mockSupabase({session:{user:{id:"user-a"}}});
  const subscribe=mock.client.auth.onAuthStateChange;
  mock.client.auth.onAuthStateChange=callback=>{
    const result=subscribe(callback);
    callback("SIGNED_OUT",null);
    return result;
  };
  const runtime=createAuthenticatedCompanySession({supabase:mock.client});
  const state=await runtime.start();
  assert.equal(state.authStatus,"unauthenticated");
  assert.equal(state.company.active,null);
  assert.equal(mock.calls.length,0);
});
