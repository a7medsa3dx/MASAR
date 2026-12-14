// Run with Deno and loopback only. All accounts and keys below are synthetic.
import assert from "node:assert/strict";

const id = "00000000-0000-4000-8000-000000000001";
const token = "synthetic-personal-session";
const testOrigin = "https://teamhub-pro.pages.dev";

Deno.test("personal identity entrypoint verifies Auth and reads only its matching profile on loopback", async () => {
  let enabledProfile = true;
  const requests: string[] = [];
  const actualServe = Deno.serve;
  const server = actualServe({ hostname:"127.0.0.1", port:0, onListen(){} }, req => {
    const url = new URL(req.url);
    requests.push(url.pathname);
    if (url.pathname === "/auth/v1/user") {
      assert.equal(req.headers.get("Authorization"), "Bearer "+token);
      assert.equal(req.headers.get("apikey"), "synthetic-anon-key");
      return Response.json({id, email:"fixture@example.invalid", is_anonymous:false,
        email_confirmed_at:"2026-12-12T00:00:00Z"});
    }
    assert.equal(url.pathname,"/rest/v1/profiles");
    assert.equal(req.method,"GET");
    assert.equal(req.headers.get("Authorization"),"Bearer synthetic-service-key");
    assert.equal(url.searchParams.get("id"),"eq."+id);
    assert.equal(url.searchParams.get("select"),"id,active,account_status");
    return Response.json([{id,active:enabledProfile,account_status:enabledProfile?"active":"suspended"}]);
  });
  const changes = {
    SUPABASE_URL:"http://127.0.0.1:"+server.addr.port,
    SUPABASE_ANON_KEY:"synthetic-anon-key",
    SUPABASE_SERVICE_ROLE_KEY:"synthetic-service-key",
    PERSONAL_IDENTITY_ENABLED:"false",
  };
  const before = Object.keys(changes).map(key=>[key,Deno.env.get(key)] as const);
  type Handler = (request:Request)=>Response|Promise<Response>;
  let handler:Handler|undefined;
  try {
    for (const [key,value] of Object.entries(changes))Deno.env.set(key,value);
    Object.assign(Deno,{serve:(entry:Handler)=>{handler=entry;}});
    try { await import("../supabase/functions/personal-identity/index.ts"); }
    finally { Object.assign(Deno,{serve:actualServe}); }

    assert.ok(handler);
    const request=()=>new Request("http://127.0.0.1/personal-identity",{method:"POST",body:"{}",
      headers:{Authorization:"Bearer "+token, Origin:testOrigin}});
    assert.equal((await handler(request())).status,403);
    assert.deepEqual(requests,[]);
    Deno.env.set("PERSONAL_IDENTITY_ENABLED","true");
    const reply=await handler(request());
    assert.equal(reply.status,200);
    assert.deepEqual(await reply.json(),{success:true,identity:{
      userId:id,accountStatus:"active",emailVerified:true,anonymous:false,
    }});
    enabledProfile=false;
    const denied=await handler(request());
    assert.equal(denied.status,403);
    assert.deepEqual(await denied.json(),{code:"PERSONAL_IDENTITY_UNAVAILABLE"});
    assert.deepEqual(requests,["/auth/v1/user","/rest/v1/profiles","/auth/v1/user","/rest/v1/profiles"]);
  } finally {
    for (const [key,value] of before) value===undefined?Deno.env.delete(key):Deno.env.set(key,value);
    await server.shutdown();
  }
});
