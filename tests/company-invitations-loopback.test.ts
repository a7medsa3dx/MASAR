// deno test --allow-read --allow-env --allow-net=127.0.0.1 tests/company-invitations-loopback.test.ts
import assert from "node:assert/strict";
import { PGlite } from "npm:@electric-sql/pglite@0.6.3";
import { createAuthenticatedCompanySession } from "../platform/company-session-runtime.mjs";
import { buildCompanySelectionViewModel } from "../platform/company-selection-view-model.mjs";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const north = id(10), south = id(20);
const owner = { id: id(1), email: "owner@example.invalid", employee: "owner" };
const invitee = { id: id(2), email: "invitee@example.invalid", employee: "employee" };
const other = { id: id(3), email: "other@example.invalid", employee: "employee" };
const accounts = new Map([owner, invitee, other].map(account => ["Bearer synthetic-" + account.id, account]));
const bearer = (account: typeof invitee) => "Bearer synthetic-" + account.id;

type Handler = (request: Request) => Response | Promise<Response>;

async function captureHandler(load: () => Promise<unknown>) {
  const serve = Deno.serve;
  let handler: Handler | undefined;
  try {
    Object.assign(Deno, { serve: (value: Handler) => { handler = value; } });
    await load();
  } finally {
    Object.assign(Deno, { serve });
  }
  assert.ok(handler, "Edge handler was registered");
  return handler as Handler;
}

async function loadDrafts(db: PGlite) {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.company_settings (id boolean primary key, company_name text);
    insert into public.company_settings (id, company_name) values (true, 'Fixture Legacy');
    create table public.profiles (
      id uuid primary key, role text not null, active boolean not null,
      employee_code text, full_name text, job_title text, created_at timestamptz not null default now()
    );
  `);
  for (const draft of [
    "20261205_workspace_membership_foundation",
    "20261207_company_teams_foundation",
    "20261207_company_invitations_foundation",
    "20261207_accept_company_invitation",
    "20261212_revoke_pending_staff_invitation",
  ]) {
    await db.exec(await Deno.readTextFile(new URL(`../supabase/drafts/${draft}.sql.draft`, import.meta.url)));
  }
  for (const account of accounts.values()) {
    await db.query("insert into public.profiles (id, role, active) values ($1, $2, true)", [account.id, account.employee]);
  }
  await db.query(`
    insert into public.companies (id, name, slug, created_by)
    values ($1, 'Fixture North', 'fixture-north', $3), ($2, 'Fixture South', 'fixture-south', $3)
  `, [north, south, owner.id]);
  await db.query(`
    insert into public.company_memberships (company_id, user_id, role)
    values ($2, $1, 'owner'), ($3, $4, 'member'), ($3, $5, 'member')
  `, [owner.id, south, north, invitee.id, other.id]);
}

function fixtureBackend(db: PGlite) {
  // A loopback Auth/PostgREST adapter; the Edge handlers and SQL drafts are real.
  return Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, async request => {
    const url = new URL(request.url);
    const auth = request.headers.get("authorization") ?? "";
    if (url.pathname === "/auth/v1/user") {
      const account = accounts.get(auth);
      assert.ok(account, "Auth lookup must use a synthetic account token");
      return Response.json({ id: account.id, email: account.email, email_confirmed_at: "2026-01-01T00:00:00Z" });
    }

    assert.equal(auth, "Bearer synthetic-service-key");
    const equality = (column: string) => {
      const expression = url.searchParams.get(column) ?? "";
      assert.ok(expression.startsWith("eq."), "Expected exact " + column + " filter");
      return expression.slice(3);
    };
    const query = async (sql: string, values: unknown[]) => Response.json((await db.query(sql, values)).rows);
    switch (url.pathname) {
      case "/rest/v1/profiles":
        return query("select active, account_status from public.profiles where id = $1", [equality("id")]);
      case "/rest/v1/company_memberships":
        assert.equal(equality("status"), "active");
        return query(`
          select company_id, role, status, employee_code, display_name, job_title
          from public.company_memberships where user_id = $1 and status = 'active'
          and ($2::uuid is null or company_id = $2) order by company_id
        `, [equality("user_id"), url.searchParams.has("company_id") ? equality("company_id") : null]);
      case "/rest/v1/companies": {
        const ids = url.searchParams.get("id")?.match(/^in\.\(([^()]+)\)$/)?.[1];
        return ids
          ? query("select id, name, slug, status from public.companies where id = any($1::uuid[]) and status = $2",
            [ids.split(","), equality("status")])
          : query("select status from public.companies where id = $1", [equality("id")]);
      }
      case "/rest/v1/company_workspace_settings":
        assert.ok([north, south].includes(equality("company_id")));
        return Response.json([{ timezone: "Africa/Cairo" }]);
      case "/rest/v1/company_invitations":
        if (request.method === "GET") {
          assert.equal(url.searchParams.get("select"), "company_id,id,email,expires_at");
          assert.equal(equality("invited_role"), "member");
          assert.equal(equality("status"), "pending");
          assert.equal(url.searchParams.get("team_id"), "is.null");
          assert.equal(url.searchParams.get("order"), "expires_at.asc,id.asc");
          const expiry = url.searchParams.get("expires_at") ?? "";
          assert.ok(expiry.startsWith("gt."));
          assert.equal(url.searchParams.get("limit"), "26");
          return query(`select company_id,id,email,expires_at from public.company_invitations
            where company_id=$1 and invited_role='member' and team_id is null and status='pending'
            and expires_at>$2 order by expires_at,id limit 26 offset $3`,
            [equality("company_id"), expiry.slice(3), Number(url.searchParams.get("offset"))]);
        }
        if (request.method === "PATCH") {
          const body = await request.json();
          assert.equal(body.status, "expired");
          assert.equal(equality("status"), "pending");
          const expiry = url.searchParams.get("expires_at") ?? "";
          assert.ok(expiry.startsWith("lt."));
          await db.query(`
            update public.company_invitations set status = $1, updated_at = $2
            where company_id = $3 and email = $4 and status = $5 and expires_at < $6
          `, [body.status, body.updated_at, equality("company_id"), equality("email"), equality("status"), expiry.slice(3)]);
          return new Response(null, { status: 204 });
        }
        assert.equal(request.method, "POST");
        {
          const body = await request.json();
          try {
            const { rows } = await db.query(`
              insert into public.company_invitations
                (company_id, invited_by_user_id, email, invited_role, team_id, token_hash, status, expires_at)
              values ($1, $2, $3, $4, $5, $6, $7, $8)
              returning id, company_id, email, invited_role, team_id, status, expires_at
            `, [body.company_id, body.invited_by_user_id, body.email, body.invited_role, body.team_id,
              body.token_hash, body.status, body.expires_at]);
            return Response.json(rows[0], { status: 201 });
          } catch (error) {
            assert.ok(error instanceof Error && "code" in error);
            if (error.code !== "23505") throw error;
            return Response.json({ code: error.code }, { status: 409 });
          }
        }
      case "/rest/v1/rpc/revoke_pending_staff_invitation": {
        const {p_actor_id,p_company_id,p_invitation_id}=await request.json();
        try {
          const result=await db.transaction(async tx=>{
            await tx.exec("set local role service_role");
            return await tx.query("select public.revoke_pending_staff_invitation($1,$2,$3) as response",
              [p_actor_id,p_company_id,p_invitation_id]);
          });
          return Response.json((result.rows[0] as {response: unknown}).response);
        } catch(error) {
          assert.ok(error instanceof Error && "code" in error);
          return Response.json({code:error.code},{status:error.code==="42501"?403:409});
        }
      }
      case "/rest/v1/rpc/accept_company_invitation": {
        const { p_token_hash, p_user_id, p_email } = await request.json();
        try {
          const result = await db.transaction(async transaction => {
            await transaction.exec("set local role service_role");
            const { rows } = await transaction.query<{ membership: unknown }>(
              "select public.accept_company_invitation($1, $2, $3) as membership",
              [p_token_hash, p_user_id, p_email],
            );
            return rows[0].membership;
          });
          return Response.json(result);
        } catch (error) {
          assert.ok(error instanceof Error && "code" in error);
          return Response.json({ code: error.code, message: error.message }, { status: 400 });
        }
      }
      default:
        throw new Error("Unexpected loopback API route: " + url.pathname);
    }
  });
}

function post(handler: Handler, path: string, account: typeof invitee, body: unknown, origin?: string) {
  return handler(new Request(new URL(path, "http://127.0.0.1"), {
    method: "POST",
    headers: { authorization: bearer(account), "content-type": "application/json", ...(origin ? {origin} : {}) },
    body: JSON.stringify(body),
  }));
}

function companySession(handler: Handler, account: typeof invitee) {
  const options = {
    onChange() {},
    supabase: {
      auth: {
        async getSession() { return { data: { session: { user: { id: account.id } } }, error: null }; },
        onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
      },
      functions: {
        async invoke(name: string, options: { body: unknown }) {
          assert.equal(name, "company-context");
          const response = await post(handler, "/" + name, account, options.body);
          return {
            data: await response.json(),
            error: response.ok ? null : { status: response.status, message: response.statusText },
          };
        },
      },
    },
  };
  return createAuthenticatedCompanySession(options);
}

Deno.test("local invitation acceptance, replay and actual workspace selection model", async () => {
  const db = new PGlite();
  const backend = fixtureBackend(db);
  const app = "http://127.0.0.1:" + backend.addr.port;
  const env = {
    SUPABASE_URL: app,
    SUPABASE_ANON_KEY: "synthetic-anon-key",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-service-key",
    TENANT_INVITATIONS_ENABLED: "false",
    TENANT_PENDING_STAFF_INVITATIONS_ENABLED: "false",
    TENANT_REVOKE_PENDING_STAFF_INVITATIONS_ENABLED: "false",
    TEAMHUB_APP_URL: app,
  };
  const saved = Object.keys(env).map(key => [key, Deno.env.get(key)] as const);
  try {
    for (const [key, value] of Object.entries(env)) Deno.env.set(key, value);
    await loadDrafts(db);
    const invitations = await captureHandler(() => import("../supabase/functions/company-invitations/index.ts"));
    const context = await captureHandler(() => import("../supabase/functions/company-context/index.ts"));
    const create = () => post(invitations, "/company-invitations", owner, {
      action: "create", company_id: south, email: invitee.email, role: "member",
    });
    const createStaffLink = (companyId = south) => post(invitations, "/company-invitations", owner, {
      action: "create_staff_link", company_id: companyId, actor_user_id: owner.id, app_origin: app,
      email: invitee.email, role: "member", team_id: null,
    }, app);
    const expectCode = async (response: Response, status: number, code: string) => {
      assert.equal(response.status, status);
      assert.equal((await response.json()).code, code);
    };
    const issue = async () => {
      const response = await create();
      assert.equal(response.status, 201);
      return await response.json() as { invite_url: string; invitation: { id: string } };
    };
    // There is no production /invite loader or token handoff. The test drives
    // the emitted link directly into the actual acceptance action.
    const openLink = (inviteUrl: string, account: typeof invitee) => {
      const link = new URL(inviteUrl);
      assert.equal(link.origin, app);
      assert.equal(link.pathname, "/invite");
      const token = link.searchParams.get("token") ?? "";
      assert.match(token, /^[0-9a-f]{64}$/);
      return post(invitations, "/company-invitations", account, { action: "accept", token });
    };
    const memberships = async (account: typeof invitee) =>
      (await db.query<{ company_id: string; status: string }>(
        "select company_id, status from public.company_memberships where user_id = $1 order by company_id",
        [account.id],
      )).rows;
    const northOnly = [{ company_id: north, status: "active" }];

    await expectCode(await create(), 403, "INVITATIONS_NOT_ENABLED");
    Deno.env.set("TENANT_INVITATIONS_ENABLED", "true");

    const pending = (acting=owner, company=south, page=0) => post(invitations, "/company-invitations", acting, {
      action:"list_pending_staff",company_id:company,actor_user_id:acting.id,page,
    });
    await expectCode(await pending(),403,"INVITATION_LIST_NOT_ENABLED");
    Deno.env.set("TENANT_PENDING_STAFF_INVITATIONS_ENABLED", "true");
    assert.equal((await pending(owner,north)).status,403);
    assert.equal((await pending(invitee,north)).status,403);
    assert.equal((await pending(owner,south,100)).status,400);
    assert.deepEqual(await (await pending()).json(),{
      success:true,company_id:south,actor_user_id:owner.id,invitations:[],has_next:false,
    });

    const before = companySession(context, invitee);
    try {
      const snapshot = await before.start();
      assert.equal(snapshot.company.status, "ready");
      assert.equal(snapshot.company.active.actor.company_id, north);
      assert.equal(buildCompanySelectionViewModel(snapshot, "en").visible, false);
    } finally {
      before.stop();
    }

    const expired = await issue();
    await expectCode(await openLink(expired.invite_url, other), 403, "INVITATION_NOT_ALLOWED");
    assert.deepEqual(await memberships(other), northOnly);

    await db.query("update public.company_invitations set expires_at = now() - interval '1 day' where id = $1",
      [expired.invitation.id]);
    await expectCode(await openLink(expired.invite_url, invitee), 410, "INVITATION_UNAVAILABLE");
    assert.deepEqual(await memberships(invitee), northOnly);

    const issued = await createStaffLink();
    assert.equal(issued.status, 201);
    const valid = await issued.json() as { invite_url: string; invitation: { id: string; company_id: string }; actor_user_id: string };
    assert.equal(valid.actor_user_id, owner.id);
    const listed = await (await pending()).json();
    assert.equal(listed.company_id,south);
    assert.equal(listed.actor_user_id,owner.id);
    assert.equal(listed.has_next,false);
    assert.equal(listed.invitations.length,1,"Expired link is not listed");
    assert.deepEqual(Object.keys(listed.invitations[0]).sort(),["email","expires_at"]);
    assert.equal(listed.invitations[0].email,invitee.email);
    assert.deepEqual((await (await pending(owner,south,1)).json()).invitations,[]);
    assert.equal(valid.invitation.company_id, south);
    await expectCode(await createStaffLink(), 409, "PENDING_INVITATION_EXISTS");
    const accepted = await openLink(valid.invite_url, invitee);
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), {
      success: true,
      membership: { company_id: south, role: "member", team_id: null, status: "accepted" },
    });
    await expectCode(await openLink(valid.invite_url, invitee), 410, "INVITATION_UNAVAILABLE");
    assert.deepEqual(await memberships(invitee), [...northOnly, { company_id: south, status: "active" }]);
    assert.deepEqual((await db.query(
      "select status, accepted_user_id from public.company_invitations where id = $1",
      [valid.invitation.id],
    )).rows, [{ status: "accepted", accepted_user_id: invitee.id }]);

    const after = companySession(context, invitee);
    try {
      const picker = buildCompanySelectionViewModel(await after.start(), "en");
      assert.equal(picker.status, "selection_required");
      assert.deepEqual(picker.companies.map(({ id, name, role }: { id: string; name: string; role: string }) =>
        ({ id, name, role })), [
        { id: north, name: "Fixture North", role: "member" },
        { id: south, name: "Fixture South", role: "member" },
      ]);
      const selected = await after.selectCompany(south);
      assert.equal(selected.status, "ready");
      assert.equal(selected.active.actor.company_id, south);
      assert.equal(selected.active.actor.user_id, invitee.id);
    } finally {
      after.stop();
    }

    const revoke=(invitationId:string, acting=owner, company=south)=>post(invitations,"/company-invitations",acting,{
      action:"revoke_pending_staff",company_id:company,actor_user_id:acting.id,invitation_id:invitationId,
    });
    const newInvite=await post(invitations,"/company-invitations",owner,{
      action:"create",company_id:south,email:other.email,role:"member",
    });
    assert.equal(newInvite.status,201);
    const target=await newInvite.json();
    await expectCode(await revoke(target.invitation.id),403,"STAFF_INVITATION_REVOKE_NOT_ENABLED");
    Deno.env.set("TENANT_REVOKE_PENDING_STAFF_INVITATIONS_ENABLED","true");
    const signature="public.revoke_pending_staff_invitation(uuid,uuid,uuid)";
    for(const role of ["anon","authenticated","service_role"]){
      assert.deepEqual((await db.query("select has_function_privilege($1,$2,'execute') as allowed",[role,signature])).rows,[{allowed:false}]);
    }
    assert.equal((await revoke(target.invitation.id)).status,403,"No draft production grant");
    await db.exec("grant execute on function "+signature+" to service_role"); // Synthetic stage only.
    assert.equal((await revoke(target.invitation.id,invitee,south)).status,403);
    assert.equal((await revoke(target.invitation.id,owner,north)).status,403);
    assert.equal((await revoke(valid.invitation.id)).status,409);
    assert.equal((await revoke(expired.invitation.id)).status,409);
    const team=id(810), teamInvite=id(811), privilegedInvite=id(812);
    await db.query("insert into public.company_teams(id,company_id,name) values ($1,$2,'Fixture team')",[team,south]);
    await db.query(`insert into public.company_invitations(id,company_id,invited_by_user_id,email,invited_role,team_id,token_hash,expires_at)
      values ($1,$4,$5,'team@example.invalid','member',$3,repeat('d',64),now()+interval '1 day'),
             ($2,$4,$5,'admin@example.invalid','admin',null,repeat('e',64),now()+interval '1 day')`,
      [teamInvite,privilegedInvite,team,south,owner.id]);
    assert.equal((await revoke(teamInvite)).status,409);
    assert.equal((await revoke(privilegedInvite)).status,409);
    assert.deepEqual((await db.query("select status from public.company_invitations where id in ($1,$2)",[teamInvite,privilegedInvite])).rows,
      [{status:"pending"},{status:"pending"}]);
    await assert.rejects(db.query("select public.revoke_pending_staff_invitation($1,$2,$3)",[invitee.id,south,target.invitation.id]),
      (error:unknown)=>error instanceof Error && "code" in error && error.code==="42501");
    assert.deepEqual((await (await pending()).json()).invitations.map((row:{id:string})=>row.id),[target.invitation.id]);
    assert.deepEqual(await (await revoke(target.invitation.id)).json(),{
      success:true,company_id:south,actor_user_id:owner.id,invitation_id:target.invitation.id,status:"revoked",
    });
    assert.equal((await revoke(target.invitation.id)).status,409);
    await expectCode(await openLink(target.invite_url,other),410,"INVITATION_UNAVAILABLE");
    assert.deepEqual(await memberships(other),northOnly);
    assert.deepEqual((await (await pending()).json()).invitations,[]);
  } finally {
    for (const [key, value] of saved) value === undefined ? Deno.env.delete(key) : Deno.env.set(key, value);
    await backend.shutdown();
    await db.close();
  }
});
