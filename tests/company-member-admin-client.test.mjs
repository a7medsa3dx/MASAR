import test from "node:test";
import assert from "node:assert/strict";
import { updateCompanyMemberProfile } from "../platform/company-member-admin-client.mjs";

const companyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const employeeId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const userId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const readyProvider = (role = "owner") => ({
  enabled: true,
  getSnapshot: () => ({
    authStatus: "authenticated", userId,
    gate: { decision: "open_dashboard", allowed: true, companyId, role }
  })
});

test("company member updates use only the server-resolved active company context", async () => {
  let invocation;
  const supabase = { functions: { invoke: async (...args) => {
    invocation = args;
    return { data: { success: true, employee: { user_id: employeeId, company_id: companyId, display_name: "Ahmed", job_title: "Sales", status: "active" } }, error: null };
  } } };
  const result = await updateCompanyMemberProfile({
    supabase, contextProvider: readyProvider(), employeeId,
    displayName: "  Ahmed  ", jobTitle: " Sales ", active: true
  });
  assert.equal(result.company_id, companyId);
  assert.equal(invocation[0], "admin-update-company-member");
  assert.deepEqual(invocation[1].body, {
    company_id: companyId, employee_id: employeeId,
    display_name: "Ahmed", job_title: "Sales", active: true
  });
});

test("disabled or missing company context fails closed without invoking the endpoint", async () => {
  let calls = 0;
  const supabase = { functions: { invoke: async () => { calls++; return { data: { success: true } }; } } };
  await assert.rejects(updateCompanyMemberProfile({
    supabase, contextProvider: { enabled: false }, employeeId,
    displayName: "Ahmed", active: true
  }), /Company context is not enabled/);
  await assert.rejects(updateCompanyMemberProfile({
    supabase, contextProvider: { enabled: true, getSnapshot: () => ({ gate: { allowed: false } }) },
    employeeId, displayName: "Ahmed", active: true
  }), /authorized active company owner\/admin context/);
  assert.equal(calls, 0);
});

test("manager, team leader, and member roles cannot use the owner/admin update client", async () => {
  const supabase = { functions: { invoke: async () => { throw new Error("must not invoke"); } } };
  for (const role of ["manager", "team_leader", "member"]) {
    await assert.rejects(updateCompanyMemberProfile({
      supabase, contextProvider: readyProvider(role), employeeId,
      displayName: "Ahmed", active: true
    }), /authorized active company owner\/admin context/);
  }
});

test("invalid member payloads and server errors are surfaced without legacy fallback", async () => {
  let calls = 0;
  const supabase = { functions: { invoke: async () => {
    calls++;
    return { data: { success: false, code: "MEMBER_MANAGEMENT_NOT_ENABLED", error: "Disabled" }, error: null };
  } } };
  await assert.rejects(updateCompanyMemberProfile({
    supabase, contextProvider: readyProvider(), employeeId: "not-a-uuid",
    displayName: "Ahmed", active: true
  }), /Invalid company member profile details/);
  await assert.rejects(updateCompanyMemberProfile({
    supabase, contextProvider: readyProvider(), employeeId,
    displayName: "Ahmed", active: true
  }), error => error.code === "MEMBER_MANAGEMENT_NOT_ENABLED");
  assert.equal(calls, 1);
});

test("member update rejects mismatched receipts and late responses after switching", async () => {
  const initial = readyProvider().getSnapshot();
  const expected = { user_id: employeeId, company_id: companyId, display_name: "Fixture", job_title: null, status: "suspended" };
  for (const change of [{ company_id: userId }, { user_id: userId }, { status: "active" }, { display_name: "Wrong" }]) {
    const supabase = { functions: { invoke: async () => ({ data: { success: true, employee: { ...expected, ...change } } }) } };
    await assert.rejects(updateCompanyMemberProfile({
      supabase, contextProvider: readyProvider(), employeeId, displayName: "Fixture", active: false
    }), { code: "COMPANY_MEMBER_CONFIRMATION_MISMATCH" });
  }
  let snapshot = initial;
  const contextProvider = { enabled: true, getSnapshot: () => snapshot };
  const supabase = { functions: { invoke: async () => {
    snapshot = { ...initial, gate: { ...initial.gate, companyId: userId } };
    return { data: { success: true, employee: expected } };
  }}};
  await assert.rejects(updateCompanyMemberProfile({
    supabase, contextProvider, employeeId, displayName: "Fixture", active: false
  }), { code: "COMPANY_MEMBER_CONTEXT_CHANGED" });
});

test("pinned staff edits carry the explicitly opened company and exact record revision", async () => {
  const revision="2026-12-11T10:00:00.123456+00:00";
  const args = { contextProvider: readyProvider(), employeeId, displayName:"Fixture", active:false,
    expectedRevision:revision, expectedCompanyId:companyId, accessToken:"fixture-session" };
  let calls=0;
  const supabase={functions:{invoke:async (_name,{body,headers})=>{
    calls++;
    assert.equal(body.expected_revision,revision);
    assert.equal(body.company_id,companyId);
    assert.equal(headers.Authorization,"Bearer fixture-session");
    return {data:{success:true,employee:{user_id:employeeId,company_id:companyId,display_name:"Fixture",
      job_title:null,status:"suspended",updated_at:"2026-12-11T10:00:00.124Z"}}};
  }}};
  await assert.rejects(updateCompanyMemberProfile({...args,supabase,expectedCompanyId:userId}),/Refresh/);
  await assert.rejects(updateCompanyMemberProfile({...args,supabase,expectedRevision:null}),/Refresh/);
  await updateCompanyMemberProfile({...args,supabase});
  assert.equal(calls,1);
});

test("stale record conflict tells the pinned editor to refresh instead of retrying",async()=>{
  const supabase={functions:{invoke:async()=>({error:{context:new Response(JSON.stringify({
    code:"MEMBERSHIP_CHANGED"
  }),{status:409})}})}};
  await assert.rejects(updateCompanyMemberProfile({supabase,contextProvider:readyProvider(),employeeId,
    displayName:"Fixture",active:false,expectedRevision:"2026-12-11T10:00:00Z",expectedCompanyId:companyId,accessToken:"fixture"}),
    {code:"MEMBERSHIP_CHANGED"});
});
