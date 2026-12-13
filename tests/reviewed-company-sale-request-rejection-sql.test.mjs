import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const base = process.env.TEAMHUB_PGLITE_MODULE;
const draft = await readFile(new URL("../supabase/drafts/20261213_reviewed_company_sale_request_rejection.sql.draft",import.meta.url),"utf8");
const id = n => `12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const initial="2026-12-13T08:00:00.123456+00:00";

test("reviewed sale rejection draft opens no API or grant and touches no financial tables",()=>{
  assert.match(draft,/create function private\.reject_reviewed_company_sale_request/);
  assert.doesNotMatch(draft,/grant execute|sales_transactions|customer_sale_executions|commission_policies/i);
  assert.match(draft,/revoke all[^;]+from public,anon,authenticated,service_role/);
});

test("Postgres-compatible isolated rejection uses current exact row, roles, settings and known update hooks",{skip:!base},async()=>{
  const {PGlite} = await import(pathToFileURL(base).href);
  const pg = new PGlite();
  try{
    await pg.exec(`create role anon;create role authenticated;create role service_role;create schema private;
      create table public.companies(id uuid primary key,slug text not null,status text);
      create table public.profiles(id uuid primary key,active boolean,account_status text);
      create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
      create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
      create table public.employee_sale_requests(
        id uuid primary key, company_id uuid not null, employee_id uuid not null, status text not null,
        amount numeric not null, manager_comment text, reviewed_by uuid references public.profiles(id),
        reviewed_at timestamptz, updated_at timestamptz not null
      );
      alter table public.employee_sale_requests enable row level security;
      create table public.fixture_finance(request_id uuid primary key, amount numeric);
      insert into public.fixture_finance values('${id(30)}',100);
      insert into public.companies values('${id(10)}','north','active'),('${id(20)}','south','active'),('${id(50)}','el-lithy-group','active');
      insert into public.profiles values('${id(1)}',true,'active'),('${id(2)}',true,'active'),('${id(3)}',true,'active');
      insert into public.company_memberships values('${id(10)}','${id(1)}','owner','active'),
        ('${id(20)}','${id(2)}','admin','active'),('${id(10)}','${id(3)}','member','active'),('${id(50)}','${id(1)}','owner','active');
      insert into public.company_enabled_modules values('${id(10)}','sales',true),('${id(20)}','sales',true),('${id(50)}','sales',true);
      insert into public.employee_sale_requests(id,company_id,employee_id,status,amount,updated_at)
       values ('${id(30)}','${id(10)}','${id(3)}','pending',100,'${initial}'),
        ('${id(31)}','${id(20)}','${id(2)}','pending',200,'${initial}'),
        ('${id(32)}','${id(50)}','${id(1)}','pending',300,'${initial}');
    `);
    await pg.exec(draft);
    const call=(a,c,r,stamp=initial,message="Not accepted")=>pg.query(
      "select private.reject_reviewed_company_sale_request($1,$2,$3,$4,$5) as result",[id(a),id(c),id(r),stamp,message]);
    const denies=(reply,code)=>assert.rejects(reply,error=>error.code===code);
    const grants=await pg.query(`select role,has_function_privilege(role,'private.reject_reviewed_company_sale_request(uuid,uuid,uuid,timestamptz,text)','execute') as allowed
      from (values ('anon'),('authenticated'),('service_role')) roles(role)`);
    assert.deepEqual(grants.rows.map(row=>row.allowed),[false,false,false]);
    await denies(call(1,10,31),"42501");await denies(call(1,20,31),"42501");
    await denies(call(3,10,30),"42501");await denies(call(1,50,32),"42501");
    await pg.exec(`update public.company_enabled_modules set enabled=false where company_id='${id(10)}'`);
    await denies(call(1,10,30),"42501");
    await pg.exec(`update public.company_enabled_modules set enabled=true where company_id='${id(10)}'`);
    await denies(call(1,10,30,initial.replace("123456","123455")),"PT409");
    await denies(call(1,10,30,"infinity"),"22023");
    await pg.exec(`create function public.fixture_side_effect() returns trigger language plpgsql as
      $$begin update public.fixture_finance set amount=0;return new;end$$;
      create trigger uncertain_update before update on public.employee_sale_requests for each row execute function public.fixture_side_effect()`);
    await denies(call(1,10,30),"PT409");
    await pg.exec("drop trigger uncertain_update on public.employee_sale_requests");
    await pg.exec("create rule uncertain_rule as on update to public.employee_sale_requests do also (update public.fixture_finance set amount=0)");
    await denies(call(1,10,30),"PT409");
    await pg.exec("drop rule uncertain_rule on public.employee_sale_requests");
    await pg.exec(`alter table public.employee_sale_requests add unique(id,status);
      create table public.fixture_dependent(id uuid,status text, foreign key(id,status) references public.employee_sale_requests(id,status) on update cascade)`);
    await denies(call(1,10,30),"PT409");
    await pg.exec("drop table public.fixture_dependent");
    const accepted=(await call(1,10,30,initial,"  Needs clarification  ")).rows[0].result;
    assert.equal(accepted.status,"rejected");
    assert.equal(accepted.company_id,id(10));assert.equal(accepted.request_id,id(30));
    assert.notEqual(accepted.updated_at,initial);
    await denies(call(1,10,30),"PT409"); // deliberate re-read, never a second write
    const {rows}=await pg.query("select status,amount::text,manager_comment,reviewed_by::text,reviewed_at=updated_at fixed_revision from public.employee_sale_requests order by id");
    assert.deepEqual(rows,[{status:"rejected",amount:"100",manager_comment:"Needs clarification",reviewed_by:id(1),fixed_revision:true},
      {status:"pending",amount:"200",manager_comment:null,reviewed_by:null,fixed_revision:null},
      {status:"pending",amount:"300",manager_comment:null,reviewed_by:null,fixed_revision:null}]);
    assert.equal((await pg.query("select amount::text from public.fixture_finance")).rows[0].amount,"100");
  }finally{await pg.close();}
});
