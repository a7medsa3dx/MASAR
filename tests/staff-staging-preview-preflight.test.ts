// Exercise actual worker handlers without opening a network connection.
// deno test --allow-env --allow-read=supabase/functions,platform tests/staff-staging-preview-preflight.test.ts
import assert from "node:assert/strict";

Deno.test("staff preflights allow one configured preview on exactly its staging backend", async () => {
  const stage = "https://abcdefghijklmnopqrst.supabase.co";
  const preview = "https://teamhub-staging-fixture.pages.dev";
  const live = "https://xksqddhhnrpmutkxjjaj.supabase.co";
  const state = {
    TEAMHUB_STAGING_PREVIEW_ORIGIN: preview,
    TEAMHUB_STAGING_SUPABASE_ORIGIN: stage,
    SUPABASE_URL: stage,
  };
  const saved = Object.keys(state).map(name => [name, Deno.env.get(name)] as const);
  const realServe = Deno.serve;
  type Handler = (req: Request) => Response | Promise<Response>;
  let handler: Handler | undefined;
  const check = async (cb: Handler, origin: string, expected: string | null) => {
    const result = await cb(new Request("http://127.0.0.1/staff", { method: "OPTIONS", headers: { Origin: origin } }));
    assert.ok(result.ok);
    assert.equal(result.headers.get("Access-Control-Allow-Origin"), expected);
    assert.match(result.headers.get("vary") ?? "", /Origin/i);
  };
  try {
    for (const [name,value] of Object.entries(state)) Deno.env.set(name,value);
    Object.assign(Deno, { serve: (fn: Handler) => { handler = fn; } });
    for (const name of [
      "employee-login", "company-context", "company-member-admin-directory", "admin-update-company-member",
      "company-member-leave-settings", "company-employee-leave-requests", "company-leave-request-review",
    ]) {
      handler = undefined;
      Deno.env.set("SUPABASE_URL", stage);
      await import(new URL(`../supabase/functions/${name}/index.ts?fixture=stage`, import.meta.url).href);
      assert.ok(handler, name);
      await check(handler, preview, preview);
      await check(handler, "https://other-staging.pages.dev", null);
      await check(handler, "https://teamhub-pro.pages.dev", "https://teamhub-pro.pages.dev");

      handler = undefined;
      Deno.env.set("SUPABASE_URL", live);
      await import(new URL(`../supabase/functions/${name}/index.ts?fixture=production`, import.meta.url).href);
      assert.ok(handler, name);
      await check(handler, preview, null);
      await check(handler, "https://teamhub-pro.pages.dev", "https://teamhub-pro.pages.dev");
    }
  } finally {
    Object.assign(Deno, { serve: realServe });
    for (const [name,value] of saved) value === undefined ? Deno.env.delete(name) : Deno.env.set(name,value);
  }
});
