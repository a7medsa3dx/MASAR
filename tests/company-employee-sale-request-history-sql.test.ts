// deno test --allow-read tests/company-employee-sale-request-history-sql.test.ts
import assert from "node:assert/strict";
import { PGlite } from "npm:@electric-sql/pglite@0.6.3";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [north, south, employee, other, manager] = [1, 2, 3, 4, 5].map(id);

Deno.test("employee history SQL authorizes the signed-in employee and projects statuses only", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create function auth.uid() returns uuid stable language sql as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      create function auth.jwt() returns jsonb stable language sql as
        $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
      create table public.profiles (id uuid primary key, active boolean, account_status text);
      create table public.companies (id uuid primary key, status text);
      create table public.company_memberships (company_id uuid, user_id uuid, role text, status text);
      create table public.employee_sale_requests (
        id bigint generated always as identity primary key, company_id uuid, employee_id uuid,
        sale_date date, sale_type text, status text, customer_phone text, commission numeric
      );
      insert into public.profiles values
        ('${employee}', true, 'active'), ('${other}', true, 'active'), ('${manager}', true, 'active');
      insert into public.companies values ('${north}', 'active'), ('${south}', 'active');
      insert into public.company_memberships values
        ('${north}', '${employee}', 'member', 'active'), ('${south}', '${employee}', 'member', 'active'),
        ('${north}', '${other}', 'member', 'active'), ('${south}', '${manager}', 'admin', 'active');
      insert into public.employee_sale_requests (company_id, employee_id, sale_date, sale_type, status, customer_phone, commission) values
        ('${north}', '${employee}', '2026-12-10', 'plus', 'pending', 'fixture phone', 33),
        ('${north}', '${employee}', '2026-12-11', 'triple_zero', 'recorded', 'fixture phone', 44),
        ('${north}', '${employee}', '2026-12-12', 'plus', 'rejected', 'fixture phone', 55),
        ('${south}', '${employee}', '2026-12-13', 'plus', 'pending', 'fixture phone', 66),
        ('${north}', '${other}', '2026-12-14', 'plus', 'recorded', 'fixture phone', 77),
        ('${north}', '${employee}', '2026-12-15', 'plus', 'withdrawn', 'fixture phone', 88);
    `);
    const draft = new URL("../supabase/drafts/20261211_company_employee_sale_request_history.sql.draft", import.meta.url);
    await db.exec(await Deno.readTextFile(draft));
    const signature="public.get_company_employee_sale_request_history(uuid,integer)";
    for(const role of ["anon","authenticated","service_role"]){
      const {rows}=await db.query("select has_function_privilege($1,$2,'execute') as allowed",[role,signature]);
      assert.deepEqual(rows,[{allowed:false}]);
    }
    await db.exec(`grant execute on function ${signature} to authenticated`); // Disposable fixture only.


    const read = (actor: string, company: string, page = 0, anonymous = false,
      role: "anon" | "authenticated" = "authenticated") => db.transaction(async transaction => {
      const claims = JSON.stringify({is_anonymous: anonymous});
      await transaction.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)",
        [actor, claims]);
      await transaction.exec("set local role " + role);
      return (await transaction.query<{company_id: string; employee_id: string; status: string}>(
        "select * from public.get_company_employee_sale_request_history($1, $2)", [company, page],
      )).rows;
    });

    const northRows = await read(employee, north);
    assert.deepEqual(northRows.map(row => row.status), ["rejected", "recorded", "pending"]);
    assert.ok(northRows.every(row => row.employee_id === employee && row.company_id === north));
    assert.deepEqual(Object.keys(northRows[0]), ["company_id", "employee_id", "request_id", "sale_date", "sale_type", "status"]);
    assert.deepEqual((await read(employee, south)).map(row => row.status), ["pending"]);
    assert.deepEqual(await read(employee, north, 1), []);
    await assert.rejects(read(employee, north, 1000), /Invalid sale request history page/);
    await assert.rejects(read(other, south), /not available in this workspace/);
    await assert.rejects(read(manager, south), /not available in this workspace/);
    await assert.rejects(read(employee, north, 0, true), /not available in this workspace/);
    await assert.rejects(read(employee, north, 0, false, "anon"), /permission denied/);

    await db.query("update public.profiles set active = false where id = $1", [employee]);
    await assert.rejects(read(employee, north), /not available in this workspace/);
  } finally {
    await db.close();
  }
});
