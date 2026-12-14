import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

function sourceBetween(startMarker, endMarker) {
  const start = html.indexOf(startMarker);
  assert.notEqual(start, -1, `Missing source marker: ${startMarker}`);
  const end = html.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `Missing end marker after: ${startMarker}`);
  return html.slice(start, end);
}

test("tenant employment mutations use the server client and retain only the provider-disabled legacy branch", () => {
  for (const name of ["saveEmploymentTermsDraft", "publishEmploymentTerms", "deleteEmploymentTermsDraft"]) {
    const source = sourceBetween(`async function ${name}(`, "async function");
    assert.match(source, /mutateCompanyEmploymentTerms/);
    assert.match(source, /termsProvider\?\.enabled === true/);
    assert.match(source, /await assertEmploymentTermsTenantCutoverReady\(\)/);
  }
});

test("employment terms legacy workflow cannot be mistaken for an enabled tenant cutover", () => {
  assert.match(html, /const teamHubCompanyContextEnabled = false/);
  assert.match(html, /async function loadCompanyAdminEmployeeChoices/);
  assert.match(html, /loadCompanyMemberAdminRoster/);
});

test("tenant employment-terms read views use the company-scoped Edge Function client", () => {
  assert.match(html, /async function loadTenantEmploymentTermsData/);
  assert.match(html, /loadCompanyEmploymentTerms/);
  for (const name of ["loadEmployeeTerms", "loadManagerEmploymentResponse", "loadEmploymentTermsHistory"]) {
    const start = html.indexOf(`async function ${name}(`);
    const end = html.indexOf("\nasync function ", start + 10);
    const source = html.slice(start, end < 0 ? html.length : end);
    assert.match(source, /loadTenantEmploymentTermsData\(employeeId\)/, `${name} must use tenant-scoped reads`);
  }
});

test("tenant manager response renders only the server-issued signature URL", () => {
  const start = html.indexOf("async function loadManagerEmploymentResponse(");
  const end = html.indexOf("\nasync function ", start + 10);
  const source = html.slice(start, end < 0 ? html.length : end);
  assert.match(source, /tenantData && acknowledgement\.signature_url/);
  assert.match(source, /image\.src = acknowledgement\.signature_url/);
  assert.match(source, /acknowledgement\.signature_path && !tenantData/);
});

test("tenant mutation controls no longer use direct browser table writes in the enabled path", () => {
  for (const name of ["saveEmploymentTermsDraft", "publishEmploymentTerms", "deleteEmploymentTermsDraft"]) {
    const start = html.indexOf(`async function ${name}(`);
    const end = html.indexOf("\nasync function ", start + 10);
    const source = html.slice(start, end < 0 ? html.length : end);
    assert.match(source, /mutateCompanyEmploymentTerms/);
    assert.match(source, /termsProvider\?\.enabled === true/);
  }
});


test("employee employment terms view uses tenant-scoped reads when company context is enabled", () => {
  const source = sourceBetween("async function loadEmployeeEmploymentTerms(", "\n}");
  assert.match(source, /loadTenantEmploymentTermsData\(profile\.id\)/);
  assert.match(source, /termsProvider\?\.enabled === true/);
  assert.match(source, /employee_employment_terms/);
});

test("employment history never relies on a raw storage path in the tenant-enabled view", () => {
  const source = sourceBetween("async function loadEmploymentTermsHistory(", "async function");
  assert.match(source, /tenantData \? ack\.signature_url : ack\.signature_path/);
});

test("employee acceptance and objection/rejection submissions use tenant server actions", () => {
  const acceptStart = html.indexOf('$("acceptEmployeeTermsButton").onclick');
  const responseStart = html.indexOf('$("submitEmployeeTermsResponse").onclick');
  const sectionEnd = html.indexOf("\nfunction showSection", responseStart);
  const acceptSource = html.slice(acceptStart, responseStart);
  const responseSource = html.slice(responseStart, sectionEnd);
  assert.match(acceptSource, /action: "prepare_signature_upload"/);
  assert.match(acceptSource, /uploadToSignedUrl/);
  assert.match(acceptSource, /action: "acknowledge"/);
  assert.match(responseSource, /action: "respond"/);
  assert.match(acceptSource, /termsProvider\?\.enabled === true/);
  assert.match(responseSource, /termsProvider\?\.enabled === true/);
});
