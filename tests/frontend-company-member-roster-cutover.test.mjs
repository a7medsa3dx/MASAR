import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
const start=html.indexOf("async function loadCompanyAdminEmployeeChoices");
const end=html.indexOf("\nasync function loadSmartMessageEmployees",start);
const loader=html.slice(start,end);
const saveStart=html.indexOf("const id = $('empEditCard').dataset.id, name = $('empEditName').value.trim();");
const saveEnd=html.indexOf("toast('تم حفظ بيانات الموظف.'",saveStart);
const save=html.slice(saveStart,saveEnd);
test("shared employee roster uses the selected company only when the provider is explicitly enabled",()=>{assert.ok(start>=0&&end>start);assert.match(loader,/companyContextProvider\?\.enabled === true/);assert.match(loader,/loadCompanyMemberAdminRoster/);assert.match(loader,/toLegacyCompanyEmployees/);assert.match(loader,/from\(["']profiles["']\)/);});
test("tenant roster errors do not fall back to global profiles",()=>{const branch=loader.slice(loader.indexOf("if (companyContextProvider?.enabled === true)"),loader.indexOf("  } else {"));assert.doesNotMatch(branch,/catch|profiles|fallback/i);assert.match(branch,/loadCompanyMemberAdminRoster/);});
test("employee edit routes through tenant membership update when context is enabled",()=>{assert.ok(saveStart>=0&&saveEnd>saveStart);assert.match(save,/companyContextProvider\?\.enabled === true/);assert.match(save,/updateCompanyMemberProfile/);assert.match(save,/employeeId: id/);assert.match(save,/status|active:/);assert.match(save,/else\s*\{\s*const r = await db\.from\('profiles'\)\.update/);});

test("company context bootstrap exposes a readiness promise and remains hard-disabled",()=>{assert.match(html,/teamHubCompanyContextProviderReady = import\("\.\/platform\/legacy-company-context-bootstrap\.mjs"\)/);assert.match(html,/const teamHubCompanyContextEnabled = false/);assert.match(html,/await window\.teamHubCompanyContextProviderReady/);});

test("password reset passes the trusted selected company to the tenant endpoint",()=>{const start=html.indexOf('passwordButton.onclick = async () => {');const end=html.indexOf('previewButton.onclick =',start);const block=html.slice(start,end);assert.ok(start>=0&&end>start);assert.match(block,/await window\.teamHubCompanyContextProviderReady/);assert.match(block,/gate\?\.allowed !== true/);assert.match(block,/company_id: companyId/);assert.match(block,/admin-reset-employee-password/);});
