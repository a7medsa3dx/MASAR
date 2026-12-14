import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { readLimitedRequestBody } from "../supabase/functions/_shared/read-limited-request-body.mjs";

const source = readFileSync(new URL("../supabase/functions/company-team-manage/index.ts", import.meta.url), "utf8");

test("team management endpoint authenticates the caller and resolves company membership server-side", () => {
  assert.match(source, /auth\.getUser\(authorization\.slice\(7\)\)/);
  assert.match(source, /resolveTenantActor\(admin, authData\.user\.id, companyId\)/);
  assert.match(source, /resolveActiveCompanyTeamIds\(admin, actor\.companyId, actor\.userId\)/);
  assert.doesNotMatch(source, /body\?\.(actor_id|requester_id|role|actor_team_ids)/);
});

test("team creation is limited to company management and company-scoped", () => {
  assert.match(source, /\["owner", "admin", "manager"\]\.includes\(actor\.role\)/);
  assert.match(source, /insert\(\{ company_id: actor\.companyId, name, description/);
});

test("team membership writes verify active same-company team and target membership", () => {
  assert.match(source, /\.eq\("id", teamId\)\s*\.eq\("company_id", actor\.companyId\)/);
  assert.match(source, /\.eq\("company_id", actor\.companyId\)\s*\.eq\("user_id", targetUserId\)/);
  assert.match(source, /target\.status !== "active"/);
  assert.match(source, /company_id: actor\.companyId,[\s\S]*team_id: teamId,[\s\S]*user_id: targetUserId/);
});

test("team leaders may assign ordinary members only to their own active team", () => {
  assert.match(source, /actor\.role === "team_leader"/);
  assert.match(source, /target\.role === "member"/);
  assert.match(source, /actorTeamIds\.includes\(teamId\)/);
  assert.match(source, /action === "assign_member" \|\| \(action === "remove_member" && targetTeamIds\.includes\(teamId\)\)/);
  assert.match(source, /actor\.role === "team_leader" && target\.role !== "member"/);
});

test("team leader role assignment and cross-company mutations are denied", () => {
  assert.match(source, /allowedRole === "team_leader" && !\["owner", "admin", "manager"\]\.includes\(actor\.role\)/);
  assert.match(source, /target\.role !== "team_leader" && target\.role !== "member"/);
  assert.match(source, /\.eq\("company_id", actor\.companyId\)/);
});

test("team writes fail closed on database errors and return no-store responses", () => {
  assert.match(source, /"Cache-Control": "no-store"/);
  assert.match(source, /Unable to verify team/);
  assert.match(source, /Unable to verify company membership/);
  assert.match(source, /TEAM_ASSIGNMENT_CONFLICT/);
});

test("team management writes stay disabled until the tenant schema is approved", () => {
  assert.match(source, /TENANT_TEAM_MANAGEMENT_ENABLED/);
  assert.match(source, /TEAM_MANAGEMENT_NOT_ENABLED/);
});

test("team membership mutations reject globally inactive target accounts", () => {
  assert.match(source, /from\("profiles"\)[\s\S]*select\("account_status"\)[\s\S]*eq\("id", targetUserId\)/);
  assert.match(source, /targetProfile\.account_status !== "active"/);
  assert.match(source, /TARGET_ACCOUNT_INACTIVE/);
  assert.match(source, /Unable to verify member account status/);
});

test("assignment reactivation uses a compare-and-set status guard and reports concurrent changes", () => {
  assert.match(source, /update\(payload\)[\s\S]*\.eq\("id", existing\.id\)\.eq\("status", existing\.status\)/);
  assert.match(source, /\.maybeSingle\(\)/);
  assert.match(source, /if \(!assignment\)[\s\S]*ASSIGNMENT_CHANGED[\s\S]*409/);
});


test("team assignment cannot elevate or rewrite the company membership role", () => {
  assert.match(source, /const allowedRole = requestedRole === "team_leader" \? "team_leader" : requestedRole === "member" \? "member" : null/);
  assert.match(source, /allowedRole === "team_leader" && !\["owner", "admin", "manager"\]\.includes\(actor\.role\)/);
  assert.match(source, /\(target\.role === "team_leader"\) !== \(allowedRole === "team_leader"\)/);
  assert.match(source, /company_role: target\.role/);
  assert.doesNotMatch(source, /from\("company_memberships"\)[\s\S]*?\.update\(\{[^}]*role:/);
});

test("team action validation narrows unknown JSON values before dispatch", () => {
  assert.match(source, /action !== "create_team" && action !== "assign_member" && action !== "remove_member"/);
});

test("team management bounds untrusted JSON bodies before parsing", () => {
  assert.match(source, /readLimitedRequestBody\(req, 8192\)/);
  assert.match(source, /REQUEST_TOO_LARGE/);
  assert.match(source, /}, 413\)/);
  assert.match(source, /Invalid JSON body/);
  assert.match(source, /Array\.isArray\(parsed\)/);
  assert.match(source, /\.\.\/_shared\/read-limited-request-body\.mjs/);
});

const boundedReader = readFileSync(new URL("../supabase/functions/_shared/read-limited-request-body.mjs", import.meta.url), "utf8");

test("Edge Function request reader is self-contained in the deployable shared directory", () => {
  assert.match(boundedReader, /Number\.isSafeInteger\(maxBytes\)/);
  assert.match(boundedReader, /totalBytes > maxBytes/);
  assert.match(boundedReader, /await reader\.cancel\(\)/);
  assert.match(boundedReader, /reader\.releaseLock\(\)/);
  assert.match(boundedReader, /new TextDecoder\(\)\.decode\(body\)/);
});

test("staff-only removals preserve leadership and company membership", () => {
  const removal=source.slice(source.indexOf("const staffOnly ="));
  assert.match(removal,/body\.team_role !== "member" \|\| target\.role !== "member"/);
  assert.match(removal,/\.update\(\{ status: "left" \}\)\s*\.eq\("company_id", actor\.companyId\)\s*\.eq\("team_id", teamId\)\s*\.eq\("user_id", targetUserId\)\s*\.eq\("status", "active"\)/);
  assert.match(removal,/removal\.eq\("team_role", "member"\)\.eq\("company_role", "member"\)/);
  assert.doesNotMatch(removal,/from\("company_memberships"\)|\.delete\(/);
});

test("runtime staff removal writes only the reviewed ordinary assignment", async () => {
  const uid = n => "00000000-0000-4000-8000-"+String(n).padStart(12,"0");
  const [company,team,employee,actor] = [1,2,3,4].map(uid);
  const module = stripTypeScriptTypes(source.slice(source.indexOf("const ALLOWED_ORIGINS")));
  async function run({enabled=true,targetRole="member",moved=false}={}) {
    let handler;
    const writes=[];
    const rows={
      company_teams:{id:team,company_id:company,status:"active"},
      company_memberships:{user_id:employee,company_id:company,status:"active",role:targetRole},
      profiles:{id:employee,account_status:"active"},
      company_team_memberships:{id:uid(5),company_id:company,team_id:team,user_id:employee,
        status:"active",team_role:moved?"team_leader":"member",company_role:moved?"team_leader":"member"},
    };
    const db={from(table){
      const filters={}; let update;
      return {select(){return this;},eq(k,v){filters[k]=v;return this;},update(value){update=value;return this;},
        async maybeSingle(){
          const row=rows[table];
          if(update)writes.push({table,filters,update:{...update}});
          return {data:Object.entries(filters).every(([k,v])=>row[k]===v)?{...row,...update}:null};
        }
      };
    }};
    runInNewContext(module,{
      Deno:{serve(fn){handler=fn;},env:{get(k){return k==="TENANT_TEAM_MANAGEMENT_ENABLED"?(enabled?"true":"false"):k;}}},
      Request,Response,console,readLimitedRequestBody,
      createClient(_url,key){
        return key==="SUPABASE_ANON_KEY"?{auth:{async getUser(){return {data:{user:{id:actor}}};}}}:db;
      },
      async resolveTenantActor(_db,who,where){
        assert.equal(who,actor);assert.equal(where,company);
        return {ok:true,actor:{companyId:company,userId:actor,role:"owner"}};
      },
      async resolveActiveCompanyTeamIds(){return [];},canManageCompanyMember(){return true;},
    });
    const response=await handler(new Request("http://localhost.invalid/team",{method:"POST",
      headers:{Authorization:"Bearer fixture"},
      body:JSON.stringify({action:"remove_member",company_id:company,team_id:team,user_id:employee,team_role:"member"})}));
    return {status:response.status, data:await response.json(),writes};
  }
  const actual=await run();
  assert.equal(actual.status,200);
  assert.equal(actual.data.assignment.status,"left");
  assert.deepEqual(actual.writes,[{table:"company_team_memberships",filters:{
    company_id:company,team_id:team,user_id:employee,status:"active",team_role:"member",company_role:"member",
  },update:{status:"left"}}]);
  const gated=await run({enabled:false});
  assert.equal(gated.status,403);
  assert.deepEqual(gated.writes,[]);
  const leader=await run({targetRole:"team_leader"});
  assert.equal(leader.status,409);
  assert.deepEqual(leader.writes,[]);
  const changed=await run({moved:true});
  assert.equal(changed.status,409);
  assert.equal(changed.data.code,"ASSIGNMENT_CHANGED");
  assert.equal(changed.data.assignment,undefined);
});
