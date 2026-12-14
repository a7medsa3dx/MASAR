import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../supabase/functions/", import.meta.url);
const read = (name) => readFileSync(new URL(name + "/index.ts", root), "utf8");

const login = read("employee-login");
const create = read("admin-create-employee");
const reset = read("admin-reset-employee-password");
const update = read("employee-account-update");
const updateMember = read("admin-update-company-member");
const avatar = read("employee-avatar-update");
const updateSettings = read("admin-update-company-settings");
const tenantAuth = readFileSync(new URL("../supabase/functions/_shared/tenant-auth.ts", import.meta.url), "utf8");
const createCompany = read("company-create");
const ui = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("employee login accepts username only and verifies the Auth identity matches the profile", () => {
  assert.match(login, /\.from\(["']profiles["']\)[\s\S]*?\.select\(["'][^"']*auth_email[^"']*["']\)[\s\S]*?\.eq\(["']username["'],\s*loginName\)/);
  assert.match(login, /data\.user\.id\s*!==\s*profile\.id/);
  assert.match(login, /profile\.active\s*!==\s*true/);
  assert.match(login, /profile\.account_status\s*!==\s*["']active["']/);
  assert.match(login, /TENANT_COMPANY_MEMBERSHIPS_ENFORCED/);
  assert.match(login, /tenantMembershipsEnforced\s*=\s*Deno\.env\.get\(["']TENANT_COMPANY_MEMBERSHIPS_ENFORCED["']\)\s*===\s*["']true["']/);
  assert.match(login, /resolveTenantActor\(admin,\s*profile\.id\)/);
  assert.match(login, /membershipResolution\.code\s*!==\s*["']COMPANY_SELECTION_REQUIRED["']/);
  assert.match(login, /requires_company_selection:/);
  assert.match(login, /membershipResolution\?\.ok/);
  assert.match(login, /resolveTenantActor[\s\S]*?signInWithPassword/);
  assert.doesNotMatch(login, /\.eq\(["']employee_code["'],\s*loginName\)/);
  assert.doesNotMatch(login, /SUPABASE_SERVICE_ROLE_KEY[\s\S]{0,500}return\s+respond\([\s\S]{0,100}serviceKey/);
});

test("Auth email is stable and no longer derived from employee code", () => {
  assert.match(login, /profile\.auth_email/);
  assert.doesNotMatch(login, /employee_code\.toLowerCase\(\)\s*\+/);
  assert.match(create, /crypto\.randomUUID\(\).*login\.teamhub-pro\.example\.com/);
  assert.match(create, /auth_email:\s*authEmail/);
  assert.doesNotMatch(create, /employee_code\.toLowerCase\(\)\s*\+/);
});

test("privileged employee endpoints validate bearer tokens through Supabase Auth", () => {
  for (const [name, source] of [["create", create], ["reset", reset], ["update", update]]) {
    assert.match(source, /Authorization/ , name + " must read Authorization");
    assert.match(source, /Bearer\s+/ , name + " must require a bearer token");
    assert.match(source, /auth\.getUser\(/, name + " must verify the token with Auth");
    assert.match(source, /SUPABASE_SERVICE_ROLE_KEY/, name + " server-side admin access is expected");
  }
});

test("employee creation is scoped to an active owner/admin membership", () => {
  assert.match(create, /resolveTenantActor\([\s\S]*?authData\.user\.id[\s\S]*?company_id/);
  assert.match(create, /requireTenantRole\(actor, \["owner", "admin"\]\)/);
  assert.match(create, /\.eq\(["']company_id["'],\s*actor\.companyId\)/);
  assert.match(create, /company_id:\s*actor\.companyId/);
  assert.match(create, /user_id:\s*created\.user\.id/);
  assert.match(create, /display_name:\s*full_name\.trim\(\)/);
  assert.match(create, /job_title:\s*null/);
  assert.match(create, /role:\s*["']member["']/);
  assert.match(create, /status:\s*["']active["']/);
  assert.doesNotMatch(create, /body\.(role|active|account_status)/);
  assert.equal((create.match(/rollbackCreatedUser\(admin, created\.user\.id\)/g) || []).length, 2);
});

test("employee creation enforces the platform password policy server-side", () => {
  assert.match(create, /import \{ isStrongPassword, requireTenantRole, resolveTenantActor \} from "\.\.\/\_shared\/tenant-auth\.ts"/);
  assert.match(create, /!isStrongPassword\(password\)/);
  assert.match(reset, /!isStrongPassword\(new_password\)/);
  assert.match(reset, /isStrongPassword,/);
  assert.match(tenantAuth, /value\.length >= 8/);
  assert.ok(tenantAuth.includes("/[A-Z]/"));
  assert.ok(tenantAuth.includes("/[0-9]/"));
});

test("employee password reset is authorized by the same active company membership", () => {
  assert.match(reset, /resolveTenantActor\([\s\S]*?authData\.user\.id[\s\S]*?company_id/);
  assert.match(reset, /requireTenantRole\(actor, \["owner", "admin"\]\)/);
  assert.match(reset, /\.eq\(["']company_id["'],\s*actor\.companyId\)/);
  assert.match(reset, /canResetCompanyMemberPassword\(actor, targetMembership\)/);
  assert.match(reset, /targetResolution\.actor\.role\s*!==\s*["']member["']/);
  assert.match(reset, /COMPANY_SELECTION_REQUIRED/);
  assert.doesNotMatch(reset, /body\.(role|active|account_status)/);
});

test("username updates are self-scoped, normalized, and handle unique-index races", () => {
  assert.match(update, /\.eq\(["']id["'],\s*authData\.user\.id\)/);
  assert.match(update, /\.neq\(["']id["'],\s*authData\.user\.id\)/);
  assert.match(update, /23505/);
  assert.match(update, /toLowerCase\(\)/);
  assert.match(update, /resolveTenantActor\([\s\S]*?authData\.user\.id/);
  assert.match(update, /COMPANY_SELECTION_REQUIRED/);
  assert.doesNotMatch(update, /\.select\(["'][^"']*role[^"']*active/);
  assert.doesNotMatch(update, /profile\.role|profile\.active/);
});

test("employee profile edits update only a same-company membership", () => {
  assert.match(updateMember, /auth\.getUser\(/);
  assert.match(updateMember, /resolveTenantActor\([\s\S]*?authData\.user\.id[\s\S]*?company_id/);
  assert.match(updateMember, /requireTenantRole\(actor, \["owner", "admin"\]\)/);
  assert.match(updateMember, /\.eq\(["']company_id["'],\s*actor\.companyId\)/);
  assert.match(updateMember, /\.eq\(["']user_id["'],\s*employee_id\)/);
  assert.match(updateMember, /role !== ["']member["']/);
  assert.match(updateMember, /display_name:\s*display_name\.trim\(\)/);
  assert.match(updateMember, /job_title:/);
  assert.match(updateMember, /status:\s*active \? ["']active["'] : ["']suspended["']/);
  assert.match(updateMember, /targetProfile\.account_status/);
  assert.doesNotMatch(updateMember, /\.from\(["']profiles["']\)\s*\.update/);
  assert.doesNotMatch(updateMember, /body\.(role|account_status)/);
});

test("avatar updates are authenticated, self-scoped and restricted to the user's company-media path", () => {
  assert.match(avatar, /auth\.getUser\(/);
  assert.match(avatar, /authData\.user\.id/);
  assert.match(avatar, /company-media\/profiles\/\$\{authData\.user\.id\}\/avatar\./);
  assert.match(avatar, /profile\.account_status !== ["']active["']/);
  assert.match(avatar, /\.eq\(["']id["'],\s*authData\.user\.id\)/);
  assert.doesNotMatch(avatar, /body\.(user_id|profile_id|role|account_status)/);
  assert.match(ui, /functions\.invoke\(['"]employee-avatar-update['"]/);
  assert.doesNotMatch(ui, /rpc\(['"]set_my_avatar_url['"]/);
  assert.doesNotMatch(ui, /from\(['"]profiles['"]\)\s*\.update\(\{\s*avatar_url/);
});

test("company settings updates are restricted to same-company owner/admin memberships", () => {
  assert.match(updateSettings, /auth\.getUser\(/);
  assert.match(updateSettings, /resolveTenantActor\([\s\S]*?authData\.user\.id[\s\S]*?companyId/);
  assert.match(updateSettings, /requireTenantRole\(resolution\.actor, \["owner", "admin"\]\)/);
  assert.match(updateSettings, /\.eq\(["']company_id["'],\s*resolution\.actor\.companyId\)/);
  assert.match(updateSettings, /ALLOWED_FIELDS/);
  assert.match(updateSettings, /validTimezone/);
  assert.match(updateSettings, /validLogoUrl/);
  assert.match(updateSettings, /effectiveDailyReportEnabled/);
  assert.doesNotMatch(updateSettings, /body\.(role|account_status|company_id)\s*:/);
  assert.doesNotMatch(updateSettings, /\.from\(["']company_settings["']\)/);
});

test("company creation is feature-gated and uses atomic server-side owner bootstrap", () => {
  assert.match(createCompany, /TENANT_COMPANY_CREATION_ENABLED.*!== "true"/);
  assert.match(createCompany, /auth\.getUser\(/);
  assert.match(createCompany, /profile\.account_status !== "active"/);
  assert.match(createCompany, /profile\.active !== true/);
  assert.match(createCompany, /admin\.rpc\("create_company_workspace"/);
  assert.match(createCompany, /p_user_id:\s*authData\.user\.id/);
  assert.match(createCompany, /p_name:\s*name/);
  assert.match(createCompany, /p_slug:\s*slug/);
  assert.match(createCompany, /p_display_name:\s*profile\.full_name/);
  assert.match(createCompany, /bootstrap\.company/);
  assert.match(createCompany, /bootstrap\.membership/);
  assert.doesNotMatch(createCompany, /\.from\("companies"\)\.insert/);
  assert.doesNotMatch(createCompany, /\.from\("company_memberships"\)\.insert/);
  assert.doesNotMatch(createCompany, /\.from\("company_workspace_settings"\)\.insert/);
  assert.doesNotMatch(createCompany, /body\.(role|user_id|account_status)/);
});

test("Edge Functions never send the service-role secret in their response bodies", () => {
  for (const [name, source] of [["login", login], ["create", create], ["reset", reset], ["update", update]]) {
    assert.doesNotMatch(source, /respond\(\{[^}]*serviceKey/i, name + " must not return the service role key");
    assert.doesNotMatch(source, /JSON\.stringify\(\{[^}]*SUPABASE_SERVICE_ROLE_KEY/i, name + " must not serialize service secrets");
  }
});
