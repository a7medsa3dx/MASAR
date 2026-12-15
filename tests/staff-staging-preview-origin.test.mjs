import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { stagingPreviewOrigin, allowStagingPreviewOrigin } from "../supabase/functions/_shared/staging-preview-origin.mjs";

const app = "https://teamhub-staging-fixture.pages.dev";
const stage = "https://abcdefghijklmnopqrst.supabase.co";
const prod = "https://xksqddhhnrpmutkxjjaj.supabase.co";

test("preview CORS requires the exact expected nonproduction backend", () => {
  assert.equal(stagingPreviewOrigin(app, stage, stage), app);
  for (const runtime of [undefined, prod, stage + "/", "http://127.0.0.1:54321", "https://bbbbbbbbbbbbbbbbbbbb.supabase.co"]) {
    assert.equal(stagingPreviewOrigin(app, stage, runtime), null);
  }
  assert.equal(stagingPreviewOrigin(app, prod, prod), null);
  assert.equal(stagingPreviewOrigin(app, undefined, stage), null);
});

test("configured preview must be an exact canonical staging Pages origin", () => {
  for (const origin of [null, "*", "https://teamhub-pro.pages.dev", "http://teamhub-staging.pages.dev",
    app+"/", app+".unrelated.invalid", "https://staging.pages.dev@unrelated.invalid", app+":443",
    "https://staging-pages.invalid", "https://staging.pages.dev?wrong"]) {
    assert.equal(stagingPreviewOrigin(origin, stage, stage), null);
  }
  const settings = { TEAMHUB_STAGING_PREVIEW_ORIGIN: app, TEAMHUB_STAGING_SUPABASE_ORIGIN: stage, SUPABASE_URL: stage };
  assert.equal(allowStagingPreviewOrigin(name => settings[name]), app);
});

test("staff and leave entrypoints share the same staging selector", () => {
  for (const name of ["employee-login","company-context","company-member-admin-directory","admin-update-company-member",
    "company-member-leave-settings","company-employee-leave-requests","company-leave-request-review",
    "employee-account-update","company-employment-terms","company-create"]) {
    const code=readFileSync(new URL(`../supabase/functions/${name}/index.ts`, import.meta.url), "utf8");
    assert.match(code, /allowStagingPreviewOrigin\(name => Deno\.env\.get\(name\)\)/, name);
  }
});

function isolatedEntrypoint(name, env) {
  const path=new URL(`../supabase/functions/${name}/index.ts`,import.meta.url);
  const source=readFileSync(path,"utf8");
  const from=source.indexOf("const ALLOWED_ORIGINS");
  assert.notEqual(from,-1);
  let handler;
  vm.runInNewContext(stripTypeScriptTypes(source.slice(from)),{
    Deno:{env:{get:key=>env[key]},serve:callback=>{handler=callback;}},
    Request,Response,allowStagingPreviewOrigin,
    createClient(){throw Error("An OPTIONS or disabled route must not contact a backend.");}
  });
  assert.equal(typeof handler,"function");
  return (origin,method="OPTIONS")=>handler(new Request("http://127.0.0.1/test",{method,headers:{Origin:origin}}));
}

for(const [name,disabled] of [
  ["employee-account-update","USERNAME_UPDATE_NOT_ENABLED"],
  ["company-create","COMPANY_CREATION_NOT_ENABLED"],
  ["company-employment-terms","EMPLOYMENT_TERMS_NOT_ENABLED"]
]) {
  test(`${name}: exact isolated preview preflight works without opening business gates`,async()=>{
    const settings={TEAMHUB_STAGING_PREVIEW_ORIGIN:app,TEAMHUB_STAGING_SUPABASE_ORIGIN:stage,SUPABASE_URL:stage};
    const handler=isolatedEntrypoint(name,settings);
    const ready=await handler(app);
    assert.equal(ready.status,200);
    assert.equal(ready.headers.get("Access-Control-Allow-Origin"),app);
    assert.equal(ready.headers.get("Vary"),"Origin");
    const closed=await handler(app,"POST");
    assert.equal(closed.status,403);
    assert.equal(closed.headers.get("Access-Control-Allow-Origin"),app);
    assert.equal((await closed.json()).code,disabled);
    for(const origin of ["https://other-staging.pages.dev",app+".unrelated.invalid"]){
      assert.equal((await handler(origin)).headers.get("Access-Control-Allow-Origin"),null);
    }
    for(const runtime of [prod,stage+"/","https://bbbbbbbbbbbbbbbbbbbb.supabase.co",undefined]){
      const deny=isolatedEntrypoint(name,{...settings,SUPABASE_URL:runtime});
      assert.equal((await deny(app)).headers.get("Access-Control-Allow-Origin"),null);
      assert.equal((await deny("https://teamhub-pro.pages.dev")).headers.get("Access-Control-Allow-Origin"),"https://teamhub-pro.pages.dev");
    }
  });
}
