import test from "node:test";
import assert from "node:assert/strict";
import { loadCompanyEmploymentTerms, mutateCompanyEmploymentTerms } from "../platform/company-employment-terms-client.mjs";

const companyId = "11111111-1111-4111-8111-111111111111";
const employeeId = "22222222-2222-4222-8222-222222222222";

function contextProvider({ enabled = true, allowed = true, company = companyId } = {}) {
  return {
    enabled,
    getSnapshot: () => ({ gate: { allowed, companyId: company } }),
  };
}

test("employment terms client sends the selected company and employee to the Edge Function", async () => {
  let call;
  const supabase = { functions: { invoke: async (...args) => {
    call = args;
    return { data: { success: true, company_id: companyId, terms: [], acknowledgements: [], responses: [] }, error: null };
  } } };
  const result = await loadCompanyEmploymentTerms({ supabase, contextProvider: contextProvider(), employeeId });
  assert.deepEqual(call, ["company-employment-terms", { body: { company_id: companyId, employee_id: employeeId } }]);
  assert.equal(result.companyId, companyId);
  assert.deepEqual(result.terms, []);
});

test("employment terms client rejects disabled or unauthorized company context before invoking", async () => {
  let invoked = false;
  const supabase = { functions: { invoke: async () => { invoked = true; return {}; } } };
  await assert.rejects(loadCompanyEmploymentTerms({ supabase, contextProvider: contextProvider({ enabled: false }), employeeId }), /not enabled/i);
  await assert.rejects(loadCompanyEmploymentTerms({ supabase, contextProvider: contextProvider({ allowed: false }), employeeId }), /active company context/i);
  assert.equal(invoked, false);
});

test("employment terms client rejects cross-company or malformed responses", async () => {
  const supabase = { functions: { invoke: async () => ({
    data: { success: true, company_id: "33333333-3333-4333-8333-333333333333", terms: [], acknowledgements: [], responses: [] },
    error: null,
  }) } };
  await assert.rejects(loadCompanyEmploymentTerms({ supabase, contextProvider: contextProvider(), employeeId }), /Unable to load/i);
  await assert.rejects(loadCompanyEmploymentTerms({
    supabase: { functions: { invoke: async () => ({ data: { success: true, company_id: companyId, terms: {}, acknowledgements: [], responses: [] }, error: null }) } },
    contextProvider: contextProvider(), employeeId,
  }), /Invalid company employment terms response/i);
});


test("employment terms mutation client sends action and selected company in one server request", async () => {
  let call;
  const supabase = { functions: { invoke: async (...args) => {
    call = args;
    return { data: { success: true, company_id: companyId, terms: { id: "draft-1", version_number: 2 } }, error: null };
  } } };
  const result = await mutateCompanyEmploymentTerms({
    supabase, contextProvider: contextProvider(), employeeId, action: "save_draft",
    payload: { monthly_salary: 12000, tier1_total_sales_rate: 0.5 },
  });
  assert.deepEqual(call, ["company-employment-terms", { body: {
    monthly_salary: 12000, tier1_total_sales_rate: 0.5,
    action: "save_draft", company_id: companyId, employee_id: employeeId,
  } }]);
  assert.equal(result.terms.version_number, 2);
});

test("employment terms client supports employee acknowledgement and response actions", async () => {
  const calls = [];
  const supabase = { functions: { invoke: async (...args) => {
    calls.push(args);
    const action = args[1].body.action;
    return { data: {
      success: true, company_id: companyId,
      acknowledgement: action === "acknowledge" ? { id: "ack-1" } : null,
      response: action === "respond" ? { id: "response-1" } : null,
    }, error: null };
  } } };
  const ack = await mutateCompanyEmploymentTerms({
    supabase, contextProvider: contextProvider(), employeeId, action: "acknowledge",
    payload: { terms_id: "33333333-3333-4333-8333-333333333333" },
  });
  const response = await mutateCompanyEmploymentTerms({
    supabase, contextProvider: contextProvider(), employeeId, action: "respond",
    payload: { terms_id: "33333333-3333-4333-8333-333333333333", response_type: "objection" },
  });
  assert.equal(ack.acknowledgement.id, "ack-1");
  assert.equal(response.response.id, "response-1");
  assert.equal(calls.length, 2);
});

test("employment terms client returns the server-authorized signature upload session", async () => {
  const supabase = { functions: { invoke: async () => ({
    data: { success: true, company_id: companyId, signature_upload: { path: employeeId + "/33333333-3333-4333-8333-333333333333/44444444-4444-4444-8444-444444444444.png", token: "signed-token" } },
    error: null,
  }) } };
  const result = await mutateCompanyEmploymentTerms({
    supabase, contextProvider: contextProvider(), employeeId,
    action: "prepare_signature_upload",
    payload: { terms_id: "33333333-3333-4333-8333-333333333333" },
  });
  assert.equal(result.signatureUpload.token, "signed-token");
});

test("employment terms mutation client blocks disabled context and unsupported actions", async () => {
  let invoked = false;
  const supabase = { functions: { invoke: async () => { invoked = true; return {}; } } };
  await assert.rejects(mutateCompanyEmploymentTerms({
    supabase, contextProvider: contextProvider({ enabled: false }), employeeId, action: "delete_draft",
  }), /not enabled/i);
  await assert.rejects(mutateCompanyEmploymentTerms({
    supabase, contextProvider: contextProvider(), employeeId, action: "read",
  }), /Unsupported/i);
  assert.equal(invoked, false);
});

test("employment terms mutation client rejects cross-company and malformed success responses", async () => {
  const supabase = { functions: { invoke: async () => ({
    data: { success: true, company_id: "33333333-3333-4333-8333-333333333333", terms: {} }, error: null,
  }) } };
  await assert.rejects(mutateCompanyEmploymentTerms({
    supabase, contextProvider: contextProvider(), employeeId, action: "save_draft",
  }), /Unable to update/i);
});
