import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const source=readFileSync(new URL("../supabase/functions/company-member-admin-directory/index.ts",import.meta.url),"utf8");
test("admin roster endpoint is feature-gated before database access",()=>{assert.match(source,/TENANT_MEMBER_MANAGEMENT_ENABLED/);assert.ok(source.indexOf("TENANT_MEMBER_MANAGEMENT_ENABLED")<source.indexOf("createClient("));});
test("only authenticated company owners/admins can load the roster",()=>{assert.match(source,/authClient\.auth\.getUser/);assert.match(source,/resolveTenantActor\(admin,authData\.user\.id,requestedCompanyId\)/);assert.match(source,/requireTenantRole\(resolution\.actor,\["owner","admin"\]\)/);});
test("admin roster includes suspended memberships and does not depend on directory consent",()=>{assert.match(source,/\.in\("status",\["active","suspended"\]\)/);assert.match(source,/\.eq\("role","member"\)/);assert.doesNotMatch(source,/employee_directory_consent/);assert.match(source,/buildCompanyMemberAdminRoster\(/);});
test("global account suspension remains excluded and roster is paginated",()=>{assert.match(source,/\.eq\("active",true\)\.eq\("account_status","active"\)/);assert.match(source,/\.range\(offset,offset\+499\)/);});

test("admin roster rejects oversized and non-object JSON bodies before database access",()=>{
 assert.match(source,/readLimitedRequestBody\(req,8192\)/);
 assert.match(source,/REQUEST_TOO_LARGE/);
 assert.match(source,/},413\)/);
 assert.match(source,/JSON\.parse\(rawBody\)/);
 assert.match(source,/Array\.isArray\(parsed\)/);
 assert.doesNotMatch(source,/req\.json\(\)/);
 assert.match(source,/\.\.\/_shared\/read-limited-request-body\.mjs/);
});
