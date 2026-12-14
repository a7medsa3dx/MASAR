import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { companyInviteOrigin } from "../supabase/functions/company-invitations/invite-origin.mjs";
import { allowStagingPreviewOrigin } from "../supabase/functions/_shared/staging-preview-origin.mjs";
import { readLimitedRequestBody } from "../supabase/functions/_shared/read-limited-request-body.mjs";

const prod = "https://xksqddhhnrpmutkxjjaj.supabase.co";
const primary = "https://teamhub-pro.pages.dev";
const legacy = "https://el-lithy-group.pages.dev";
const stage = "https://abcdefghijklmnopqrst.supabase.co";
const preview = "https://teamhub-staging-fixture.pages.dev";

test("invitation destinations cannot cross production, isolated preview and local environments", () => {
  assert.equal(companyInviteOrigin(prod, undefined, null), primary);
  assert.equal(companyInviteOrigin(prod + "/", legacy + "/", null), legacy);
  assert.equal(companyInviteOrigin(prod, preview, null), null);
  assert.equal(companyInviteOrigin(stage, undefined, preview), preview);
  assert.equal(companyInviteOrigin(stage, primary, preview), null);
  assert.equal(companyInviteOrigin(stage, undefined, null), null);
  assert.equal(companyInviteOrigin(stage, preview, null), null);
  assert.equal(companyInviteOrigin("http://127.0.0.1:54321", "http://127.0.0.1:8788", null), "http://127.0.0.1:8788");
  assert.equal(companyInviteOrigin("http://127.0.0.1:54321", primary, null), null);
  assert.equal(companyInviteOrigin(prod, primary + "/nested", null), null);
});

const source = readFileSync(new URL("../supabase/functions/company-invitations/index.ts", import.meta.url), "utf8");
const body = stripTypeScriptTypes(source.slice(source.indexOf("const ALLOWED_ORIGINS")));
const id = "00000000-0000-4000-8000-000000000010";
function fixture(config, role = "owner") {
  const env = {
    SUPABASE_URL: stage, SUPABASE_ANON_KEY: "fixture-anon", SUPABASE_SERVICE_ROLE_KEY: "fixture-service",
    TENANT_INVITATIONS_ENABLED: "true", ...config,
  };
  const calls = [];
  let inserted;
  let handler;
  const scoped = {eq(){return this;},lt(){return Promise.resolve({error:null});}};
  const client = {
    from(table) {
      assert.equal(table,"company_invitations");
      return {
        update() { calls.push("expire"); return scoped; },
        insert(row) {
          calls.push("insert"); inserted = row;
          return {select(){return this;}, async single(){
            return {data:{id,company_id:row.company_id,email:row.email,invited_role:row.invited_role,status:row.status},error:null};
          }};
        },
      };
    },
  };
  vm.runInNewContext(body, {
    Deno:{env:{get:key=>env[key]},serve:callback=>{handler=callback;}},
    Request,Response,URL,TextEncoder,crypto,
    allowStagingPreviewOrigin,companyInviteOrigin,readLimitedRequestBody,
    createClient(_url,key) {
      return key==="fixture-anon" ? {auth:{async getUser(){return {data:{user:{id}},error:null};}}} : client;
    },
    async resolveTenantActor(_client, userId, companyId) {
      return {ok:true,actor:{role,userId,companyId}};
    },
    canInviteCompanyMember(_actor, role){return role==="member";},
  });
  return {
    calls, get inserted(){return inserted;},
    run:(input={}, origin=preview)=>handler(new Request("http://127.0.0.1/company-invitations",{
      method:"POST",headers:{Authorization:"Bearer fixture",Origin:origin},
      body:JSON.stringify({action:"create",company_id:id,email:"new-member@example.invalid",role:"member",...input}),
    })),
  };
}

test("isolated invitation issuance never writes a row if its app destination is missing or wrong", async () => {
  for (const config of [
    {}, {TEAMHUB_APP_URL:primary},
    {TEAMHUB_STAGING_PREVIEW_ORIGIN:preview,TEAMHUB_STAGING_SUPABASE_ORIGIN:"https://bbbbbbbbbbbbbbbbbbbb.supabase.co"},
    {TEAMHUB_STAGING_PREVIEW_ORIGIN:preview,TEAMHUB_STAGING_SUPABASE_ORIGIN:stage,TEAMHUB_APP_URL:primary},
  ]) {
    const check = fixture(config);
    const result = await check.run();
    assert.equal(result.status,503);
    assert.equal((await result.json()).code,"INVITATION_APP_ORIGIN_UNAVAILABLE");
    assert.deepEqual(check.calls,[]);
  }
});

test("gated local Edge handler returns the isolated invite URL and stores only its hash", async () => {
  const config = {TEAMHUB_STAGING_PREVIEW_ORIGIN:preview,TEAMHUB_STAGING_SUPABASE_ORIGIN:stage};
  const disabled = fixture({...config,TENANT_INVITATIONS_ENABLED:"false"});
  assert.equal((await disabled.run()).status,403);
  assert.deepEqual(disabled.calls,[]);
  const check = fixture(config);
  const result = await check.run();
  assert.equal(result.status,201);
  assert.equal(result.headers.get("Cache-Control"),"no-store");
  const {invite_url,invitation} = await result.json();
  const url = new URL(invite_url);
  assert.equal(url.origin,preview);
  assert.equal(url.pathname,"/invite");
  const token = url.searchParams.get("token");
  assert.match(token,/^[0-9a-f]{64}$/);
  assert.equal(check.inserted.token_hash,Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))).toString("hex"));
  assert.equal(check.inserted.company_id,id);
  assert.equal("token_hash" in invitation,false);
  assert.deepEqual(check.calls,["expire","insert"]);
});

test("employee link issuance verifies actor, role and current app origin before any writes", async () => {
  const config = {TEAMHUB_STAGING_PREVIEW_ORIGIN:preview,TEAMHUB_STAGING_SUPABASE_ORIGIN:stage};
  const input = {action:"create_staff_link", actor_user_id:id, app_origin:preview, team_id:null};
  for (const [actor, overrides, origin, status] of [
    ["manager", {}, preview, 403],
    ["team_leader", {}, preview, 403],
    ["owner", {actor_user_id:"00000000-0000-4000-8000-000000000020"}, preview, 403],
    ["owner", {role:"admin"}, preview, 403],
    ["owner", {team_id:id}, preview, 403],
    ["admin", {app_origin:primary}, preview, 503],
    ["admin", {}, primary, 503],
  ]) {
    const check=fixture(config,actor);
    assert.equal((await check.run({...input,...overrides},origin)).status,status);
    assert.deepEqual(check.calls,[]);
  }
  for (const actor of ["owner","admin"]) {
    const check=fixture(config,actor);
    const response=await check.run(input);
    assert.equal(response.status,201);
    const data=await response.json();
    assert.equal(data.actor_user_id,id);
    assert.equal(data.invitation.company_id,id);
    assert.equal(check.inserted.invited_role,"member");
    assert.equal(check.inserted.team_id,null);
    assert.deepEqual(check.calls,["expire","insert"]);
  }
});
