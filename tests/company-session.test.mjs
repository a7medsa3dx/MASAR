import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeCompanyContextResponse,
  requestCompanyContext
} from "../platform/company-session.mjs";

const companyA = { id: "co-a", name: "Company A", slug: "company-a", role: "owner" };
const companyB = { id: "co-b", name: "Company B", slug: "company-b", role: "member" };

const success = {
  success: true,
  actor: { user_id: "user-1", company_id: "co-a", role: "owner", employee_code: "A001" },
  company: companyA,
  company_settings: { timezone: "Africa/Cairo" },
  available_companies: [companyA, companyB]
};

test("normalizes a server-resolved active company session", () => {
  const result = normalizeCompanyContextResponse(success);
  assert.equal(result.ok, true);
  assert.equal(result.actor.company_id, "co-a");
  assert.equal(result.company.role, "owner");
  assert.equal(result.available_companies.length, 2);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.available_companies), true);
});

test("requires explicit selection when server returns multiple memberships", () => {
  const result = normalizeCompanyContextResponse({
    code: "COMPANY_SELECTION_REQUIRED",
    requires_company_selection: true,
    companies: [companyA, companyB]
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "company_selection_required");
  assert.deepEqual(result.companies.map(company => company.id), ["co-a", "co-b"]);
});

test("rejects duplicate or malformed company choices", () => {
  assert.equal(normalizeCompanyContextResponse({
    code: "COMPANY_SELECTION_REQUIRED",
    requires_company_selection: true,
    companies: [companyA, companyA]
  }).reason, "invalid_company_list");
  assert.equal(normalizeCompanyContextResponse({
    code: "COMPANY_SELECTION_REQUIRED",
    requires_company_selection: true,
    companies: [{ id: "co-x" }, companyB]
  }).reason, "invalid_company_list");
});

test("rejects a response whose selected company differs from the actor context", () => {
  const result = normalizeCompanyContextResponse({
    ...success,
    actor: { ...success.actor, company_id: "co-b" }
  });
  assert.equal(result.reason, "company_context_mismatch");
});

test("rejects incomplete or duplicate available-company lists", () => {
  assert.equal(normalizeCompanyContextResponse({
    ...success,
    available_companies: [companyA, companyA]
  }).reason, "invalid_available_companies");
  assert.equal(normalizeCompanyContextResponse({
    ...success,
    available_companies: [companyB]
  }).reason, "invalid_available_companies");
});

test("preserves server authorization failures without inventing a session", () => {
  assert.equal(normalizeCompanyContextResponse({
    code: "NO_ACTIVE_MEMBERSHIP",
    error: "No active membership"
  }).reason, "no_active_membership");
});

test("requests the default company context without a client-selected company", async () => {
  let call;
  const result = await requestCompanyContext(async (...args) => {
    call = args;
    return { data: success, error: null };
  });
  assert.equal(result.ok, true);
  assert.deepEqual(call, ["company-context", { body: {} }]);
});

test("sends explicit company selection to the server for authorization", async () => {
  let call;
  const result = await requestCompanyContext(async (...args) => {
    call = args;
    return { data: success, error: null };
  }, "co-a");
  assert.equal(result.ok, true);
  assert.deepEqual(call, ["company-context", { body: { company_id: "co-a" } }]);
});

test("returns invocation failures as closed errors", async () => {
  const error = Object.assign(new Error("network failed"), { code: "NETWORK_ERROR" });
  const result = await requestCompanyContext(async () => ({ data: null, error }));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "NETWORK_ERROR");
});

test("normalizes the non-2xx 409 company selection response as a valid choice state", async () => {
  const result = await requestCompanyContext(async () => ({
    data: {
      code: "COMPANY_SELECTION_REQUIRED",
      requires_company_selection: true,
      companies: [companyA, companyB]
    },
    error: Object.assign(new Error("Edge Function returned a non-2xx status code"), { context: { status: 409 } })
  }));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "company_selection_required");
  assert.deepEqual(result.companies.map(company => company.id), ["co-a", "co-b"]);
});

test("normalizes known authorization failures but preserves unknown transport codes", async () => {
  const denied = await requestCompanyContext(async () => ({
    data: { code: "COMPANY_ACCESS_DENIED" },
    error: new Error("forbidden")
  }));
  assert.equal(denied.reason, "company_access_denied");
  const network = await requestCompanyContext(async () => ({
    data: null,
    error: Object.assign(new Error("offline"), { code: "NETWORK_ERROR" })
  }));
  assert.equal(network.reason, "NETWORK_ERROR");
});

test("requires an invocation function", async () => {
  await assert.rejects(() => requestCompanyContext(null), /invoke must be a function/);
});
test("normalizes ambiguous active membership as a stable user-facing error", async () => {
  const result = await requestCompanyContext(async () => ({
    data: { code: "COMPANY_MEMBERSHIP_CONFLICT" },
    error: Object.assign(new Error("conflict"), { context: { status: 409 } })
  }));
  assert.equal(result.ok, false);
  assert.equal(result.reason, "company_membership_conflict");
});

test("rejects unsupported company roles including platform super-admin as a tenant membership", () => {
  const selection = normalizeCompanyContextResponse({
    code: "COMPANY_SELECTION_REQUIRED",
    requires_company_selection: true,
    companies: [
      { ...companyA, role: "super_admin" },
      companyB
    ]
  });
  assert.equal(selection.reason, "invalid_company_list");

  const active = normalizeCompanyContextResponse({
    ...success,
    actor: { ...success.actor, role: "super_admin" },
    company: { ...companyA, role: "super_admin" },
    available_companies: [{ ...companyA, role: "super_admin" }, companyB]
  });
  assert.equal(active.reason, "company_context_mismatch");
});

test("real Supabase Functions HTTP errors expose multi-company selection through error.context",async()=>{
  const json={code:"COMPANY_SELECTION_REQUIRED",requires_company_selection:true,companies:[companyA,companyB]};
  const call=async (status,body)=>requestCompanyContext(async()=>({data:null,error:{
    context:new Response(JSON.stringify(body),{status}),code:"FunctionsHttpError",
  }}));
  const selecting=await call(409,json);
  assert.equal(selecting.reason,"company_selection_required");
  assert.equal(selecting.companies.length,2);
  assert.equal((await call(403,json)).companies,undefined);
  assert.equal((await call(409,success)).ok,false);
  assert.equal((await call(403,{code:"COMPANY_ACCESS_DENIED"})).reason,"company_access_denied");
});
