// Run with deno test --allow-env --allow-net=127.0.0.1 tests/company-member-management-loopback.test.ts
import assert from "node:assert/strict";

Deno.test("actual member endpoint saves company-local status and refuses stale confirmations", async () => {
  const actor = "11111111-1111-4111-8111-111111111111";
  const employee = "22222222-2222-4222-8222-222222222222";
  const north = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const south = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const member = { company_id: north, user_id: employee, role: "member",
    status: "active", updated_at: "2026-12-11T10:00:00Z", display_name: "Fixture", job_title: null };
  const other = { ...member, company_id: south };
  let adminRole = "owner", accountActive = true, holdVersion = false, writes = 0, calls = 0;
  const backend = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, async request => {
    calls++;
    const url = new URL(request.url);
    const q = (key: string) => url.searchParams.get(key)?.slice(3);
    if (url.pathname === "/auth/v1/user") {
      assert.equal(request.headers.get("authorization"), "Bearer synthetic-member-admin");
      return Response.json({ id: actor, aud: "authenticated", role: "authenticated" });
    }
    if (url.pathname.endsWith("/profiles")) return Response.json([{ id: q("id"), account_status: "active",
      active: q("id") === actor ? true : accountActive }]);
    if (url.pathname.endsWith("/companies")) return Response.json([{ id: north, status: "active" }]);
    assert.ok(url.pathname.endsWith("/company_memberships"));
    if (q("user_id") === actor) {
      return Response.json(q("company_id") === north ? [{ company_id: north, status: "active", role: adminRole }] : []);
    }
    assert.equal(q("user_id"), employee);
    assert.equal(q("company_id"), north);
    if (request.method !== "PATCH") return Response.json([member]);
    assert.equal(q("role"), "member");
    assert.equal(q("status"), member.status);
    assert.equal(q("updated_at"), member.updated_at);
    const patch = await request.json();
    assert.ok(!("role" in patch) && !("company_id" in patch));
    if (holdVersion) return Response.json(null);
    writes++;
    Object.assign(member, patch);
    return Response.json(member);
  });
  const env = {
    SUPABASE_URL: `http://127.0.0.1:${backend.addr.port}`,
    SUPABASE_ANON_KEY: "synthetic-publishable",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service",
    TENANT_MEMBER_MANAGEMENT_ENABLED: "false",
  };
  const saved = Object.keys(env).map(key => [key, Deno.env.get(key)] as const);
  for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
  try {
    let captured: ((req: Request) => Response | Promise<Response>) | undefined;
    const realServe = Deno.serve;
    try {
      Object.assign(Deno, { serve: (handler: typeof captured) => { captured = handler; } });
      await import("../supabase/functions/admin-update-company-member/index.ts");
    } finally { Object.assign(Deno, { serve: realServe }); }
    assert.ok(captured);
    const request = (company_id: string | undefined, active: boolean, expected_revision?: string) => captured!(new Request("http://127.0.0.1/member", {
      method: "POST",
      headers: { authorization: "Bearer synthetic-member-admin" },
      body: JSON.stringify({ company_id, employee_id: employee, display_name: "Fixture", job_title: null, active, expected_revision }),
    }));
    assert.equal((await request(north, false)).status, 403);
    assert.equal(calls, 0);
    Deno.env.set("TENANT_MEMBER_MANAGEMENT_ENABLED", "true");
    assert.equal((await request(undefined, false)).status, 400);
    assert.equal((await request(south, false)).status, 403);
    adminRole = "member";
    assert.equal((await request(north, false)).status, 403);
    adminRole = "owner";
    const firstRevision=member.updated_at;
    const savedStatus = await request(north, false, firstRevision);
    assert.equal(savedStatus.status, 200);
    assert.equal((await savedStatus.json()).employee.status, "suspended");
    assert.equal(other.status, "active");
    assert.notEqual(member.updated_at,firstRevision);
    assert.equal((await request(north,true,firstRevision)).status,409);
    assert.equal(writes,1);
    accountActive = false;
    assert.equal((await request(north, true)).status, 409);
    accountActive = true;
    const currentRevision=member.updated_at;
    holdVersion = true;
    assert.equal((await request(north, true,currentRevision)).status, 409);
    assert.equal(writes, 1);
    assert.equal(member.status, "suspended");
    holdVersion = false;
    assert.equal((await request(north, true,currentRevision)).status, 200);
    assert.equal(member.status, "active");
    assert.equal(writes, 2);
  } finally {
    for (const [key, value] of saved) value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value);
    await backend.shutdown();
  }
});
