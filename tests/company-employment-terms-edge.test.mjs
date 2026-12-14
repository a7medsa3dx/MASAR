import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../supabase/functions/company-employment-terms/index.ts", import.meta.url), "utf8");

test("employment terms endpoint is disabled by default before database clients are created", () => {
  assert.match(source, /TENANT_EMPLOYMENT_TERMS_ENABLED/);
  assert.ok(source.indexOf("TENANT_EMPLOYMENT_TERMS_ENABLED") < source.indexOf("createClient("));
});

test("employment terms endpoint authenticates and resolves trusted tenant identity", () => {
  assert.match(source, /authClient\.auth\.getUser/);
  assert.match(source, /resolveTenantActor\(/);
  assert.match(source, /resolution\.actor/);
  assert.doesNotMatch(source, /body\.role|body\.user_id/);
});

test("employee access is restricted to active same-company member records", () => {
  assert.match(source, /\.eq\("company_id", actor\.companyId\)/);
  assert.match(source, /\.eq\("user_id", employeeId\)/);
  assert.match(source, /\.eq\("status", "active"\)/);
  assert.match(source, /target\.role !== "member"/);
});

test("users may read their own record while cross-user access stays limited to ordinary employees", () => {
  assert.match(source, /const selfRead = actor\.userId === employeeId/);
  assert.match(source, /!selfRead && target\.role !== "member"/);
});

test("managers and team leaders use explicit least-privilege authorization", () => {
  assert.match(source, /requireTenantRole\(actor, \["owner", "admin", "manager"\]\)/);
  assert.match(source, /resolveActiveCompanyTeamIds\(admin, actor\.companyId, actor\.userId\)/);
  assert.match(source, /resolveActiveCompanyTeamIds\(admin, actor\.companyId, employeeId\)/);
  assert.match(source, /actorTeams\.some\(\(teamId\) => targetSet\.has\(teamId\)\)/);
});

test("all employment data reads are constrained by company and employee identifiers", () => {
  assert.match(source, /from\("employee_employment_terms"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("employee_id", employeeId\)/);
  assert.match(source, /from\("employee_employment_acknowledgements"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("employee_id", employeeId\)/);
  assert.match(source, /from\("employee_employment_responses"\)[\s\S]*?\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("employee_id", employeeId\)/);
});

test("signature links are generated server-side only after tenant authorization and are short-lived", () => {
  assert.match(source, /admin\.storage[\s\S]*?from\("employee-signatures"\)/);
  assert.match(source, /createSignedUrl\(signature_path, 300\)/);
  assert.match(source, /const \{ signature_path, \.\.\.safeAcknowledgement \} = ack/);
  assert.match(source, /signature_url: signedFile\.signedUrl/);
});

test("employee profile lookup and privileged draft RPC happen only after authorization", () => {
  const authorization = source.indexOf('if (!authorized) return respond');
  const profileLookup = source.indexOf('admin.from("profiles")');
  const mutationRpc = source.indexOf('admin.rpc("save_company_employment_terms_draft"');
  assert.ok(authorization >= 0 && profileLookup > authorization && mutationRpc > profileLookup);
  assert.match(source, /EMPLOYMENT_TERMS_SAVE_FAILED/);
});

test("employment term mutations require manager scope and same-company target membership", () => {
  assert.match(source, /action !== "read" && !canManage/);
  assert.match(source, /\.eq\("company_id", actor\.companyId\)\.eq\("employee_id", employeeId\)/);
  assert.match(source, /action === "save_draft"/);
  assert.match(source, /action === "publish_draft" \|\| action === "delete_draft"/);
});

test("employee acknowledgement and response actions are self-only and tied to a published same-company agreement", () => {
  assert.match(source, /action === "acknowledge" \|\| action === "respond"/);
  assert.match(source, /!selfRead \|\| actor\.userId !== employeeId/);
  assert.match(source, /\.eq\("id", termsId\)\.eq\("company_id", actor\.companyId\)/);
  assert.match(source, /\.eq\("employee_id", employeeId\)\.eq\("status", "published"\)/);
  assert.match(source, /responseType !== "objection" && responseType !== "rejected"/);
  assert.match(source, /SIGNER_NAME_MISMATCH/);
});

test("employee acknowledgement and response writes use the atomic lifecycle RPC", () => {
  assert.match(source, /admin\.rpc\("record_company_employment_terms_employee_action"/);
  assert.match(source, /p_action: "acknowledge"/);
  assert.match(source, /p_action: "respond"/);
});

test("employee agreement acknowledgement and response are mutually exclusive and duplicate-safe", () => {
  assert.match(source, /existingAckResult, existingResponseResult/);
  assert.match(source, /existingAckResult\.data \|\| existingResponseResult\.data/);
  assert.match(source, /EMPLOYMENT_TERMS_ALREADY_RESPONDED/);
});

test("employee signature uploads use server-issued signed upload tokens for self-owned agreement paths", () => {
  assert.match(source, /action === "prepare_signature_upload"/);
  assert.match(source, /createSignedUploadUrl\(signaturePath, \{ upsert: false \}\)/);
  assert.match(source, /signature_upload: \{ path: upload\.path, token: upload\.token \}/);
  assert.match(source, /crypto\.randomUUID\(\)/);
});

test("employee signature acknowledgement verifies the uploaded object path before recording it", () => {
  assert.match(source, /new RegExp\("\^" \+ employeeId \+ "\/" \+ termsId/);
  assert.match(source, /admin\.storage[\s\S]*?\.list\(folder, \{ search: fileName \}\)/);
  assert.match(source, /p_company_id: actor\.companyId/);
  assert.match(source, /p_employee_id: employeeId/);
  assert.match(source, /p_terms_id: termsId/);
});

test("draft payload validates bounded text, nonnegative numeric values, and date/time formats", () => {
  assert.match(source, /value < 0/);
  assert.match(source, /value > 100/);
  assert.match(source, /body\.additional_terms\.length > 4000/);
  assert.match(source, /body\.weekly_day_off\.length > 80/);
  assert.match(source, /work_start.*work_end/);
  assert.match(source, /effective_from/);
});

test("draft creation delegates version allocation to the atomic database RPC", () => {
  assert.match(source, /admin\.rpc\("save_company_employment_terms_draft"/);
  assert.match(source, /p_company_id: actor\.companyId/);
  assert.match(source, /p_employee_id: employeeId/);
  assert.match(source, /p_actor_id: actor\.userId/);
});

test("publish and delete use compare-and-set draft status scoped to the selected company", () => {
  assert.match(source, /\.update\(\{ status: "published" \}\)[\s\S]*?\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("status", "draft"\)/);
  assert.match(source, /\.delete\(\)[\s\S]*?\.eq\("company_id", actor\.companyId\)[\s\S]*?\.eq\("status", "draft"\)/);
});

test("employment endpoint rejects oversized and malformed JSON", () => {
  assert.match(source, /readLimitedRequestBody\(req, 8192\)/);
  assert.match(source, /REQUEST_TOO_LARGE/);
  assert.match(source, /JSON\.parse\(rawBody\)/);
  assert.match(source, /Array\.isArray\(parsed\)/);
  assert.doesNotMatch(source, /req\.json\(\)/);
});
