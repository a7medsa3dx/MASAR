import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const modulePath=process.env.TEAMHUB_PGLITE_MODULE;
const sql=await readFile(new URL("../supabase/drafts/20261213_reviewed_company_sale_downstream_shape.sql.draft",import.meta.url),"utf8");
test("downstream shape inspection adds no sale or finance write or new grants",()=>{
 assert.match(sql,/pg_catalog\.pg_constraint/);
 assert.doesNotMatch(sql,/\b(insert into|update public\.|delete from|grant execute|security definer)\b/);
});
test("catalog distinguishes exact downstream shape from legacy labels, missing UUIDs, unproved links and active hooks",{skip:!modulePath},async()=>{
 const {PGlite}=await import(pathToFileURL(modulePath).href), db=new PGlite();
 try{
 await db.exec(`
 create role anon; create role authenticated; create role service_role; create schema private;
 create table employee_sale_requests(id uuid primary key,company_id uuid not null,application_type_id uuid,
   unique(company_id,id),unique(company_id,id,application_type_id));
 create table master_customers(id uuid primary key,company_id uuid not null,unique(company_id,id));
 create table sales_transactions(id uuid primary key,company_id uuid not null,
   sale_request_id uuid not null unique, employee_id uuid not null, company_sale_type_id uuid, sale_type text,
   amount numeric not null,sale_date date not null,unique(company_id,id),
   foreign key(company_id,sale_request_id) references employee_sale_requests(company_id,id));
 create table customer_sale_executions(id uuid primary key,company_id uuid not null,
    sale_request_id uuid not null unique, employee_id uuid not null, sales_transaction_id uuid not null unique,
    master_customer_id uuid not null,application_type_id uuid not null,sale_type text,amount numeric not null,sale_date date not null,
    foreign key(company_id,sale_request_id) references employee_sale_requests(company_id,id),
    constraint exact_app foreign key(company_id,sale_request_id,application_type_id)
       references employee_sale_requests(company_id,id,application_type_id),
    foreign key(company_id,sales_transaction_id) references sales_transactions(company_id,id),
    foreign key(company_id,master_customer_id) references master_customers(company_id,id));
 alter table sales_transactions enable row level security;
 alter table customer_sale_executions enable row level security;
 `);
 await db.exec(sql);
 const report=async()=>(await db.query("select private.review_company_sale_downstream_shape() problems")).rows[0].problems;
 assert.deepEqual(await report(),[]);
 for(const [change,shouldInclude] of [
  ["alter table sales_transactions alter column sale_type set not null", "column:sales_transactions.sale_type"],
  ["alter table sales_transactions alter column sale_type set default 'fixture'","column:sales_transactions.sale_type"],
  ["alter table customer_sale_executions add constraint label_check check(sale_type in ('fixture'))","legacy_sale_type_check:customer_sale_executions"],
  ["alter table customer_sale_executions drop constraint exact_app",
   "tenant_fk:customer_sale_executions.company_id,sale_request_id,application_type_id"],
  ["alter table customer_sale_executions drop constraint exact_app; alter table customer_sale_executions drop column application_type_id",
   "column:customer_sale_executions.application_type_id"],
  ["alter table customer_sale_executions drop constraint exact_app; alter table customer_sale_executions add constraint exact_app foreign key(company_id,sale_request_id,application_type_id) references employee_sale_requests(company_id,id,application_type_id) not valid",
   "tenant_fk:customer_sale_executions.company_id,sale_request_id,application_type_id"],
  ["alter table sales_transactions drop constraint sales_transactions_sale_request_id_key; create unique index partial_receipt on sales_transactions(sale_request_id) where sale_type is null","unique_link:sales_transactions.sale_request_id"],
  ["alter table customer_sale_executions add column required_legacy_code text not null","unknown_required_column:customer_sale_executions.required_legacy_code"],
  ["create function fixture_review() returns trigger language plpgsql as $$begin return new;end$$; create trigger fixture_review before insert on customer_sale_executions for each row execute function fixture_review()", "write_hook:customer_sale_executions"],
  ["create rule fixture_review as on insert to sales_transactions do instead nothing", "write_hook:sales_transactions"],
  ["alter table sales_transactions disable row level security","relation:sales_transactions"]
 ]) {
  await db.exec("begin");
  try{await db.exec(change); const result=await report(); assert.ok(result.includes(shouldInclude),JSON.stringify(result));}
  finally{await db.exec("rollback");}
 }
 assert.deepEqual(await report(),[]);
 }finally{await db.close();}
});
