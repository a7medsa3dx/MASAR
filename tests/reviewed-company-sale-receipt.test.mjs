import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const draft=await readFile(new URL("../supabase/drafts/20261213_reviewed_company_sale_receipt.sql.draft",import.meta.url),"utf8");
const path=process.env.TEAMHUB_PGLITE_MODULE,id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const at="2026-12-13T10:00:01.123456Z";
test("receipt review stays private and cannot change sales, requests, customers or commission policies",()=>{
 assert.match(draft,/stable security invoker/); assert.match(draft,/revoke all on function private/);
 assert.doesNotMatch(draft,/\b(insert into|update public\.|delete from|grant execute|security definer)\b/);
});
test("read-only receipt rejects orphan, duplicate, drift and other-company links", {skip:!path},async()=>{
 const {PGlite}=await import(pathToFileURL(path).href), pg=new PGlite();
 try{
 await pg.exec(`
 create role anon; create role authenticated; create role service_role; create schema private;
 create table companies(id uuid primary key,slug text,status text);
 create table profiles(id uuid primary key,active boolean,account_status text);
 create table company_memberships(company_id uuid,user_id uuid,role text,status text);
 create table company_enabled_modules(company_id uuid,module_key text,enabled boolean);
 create table employee_sale_requests(id uuid primary key,company_id uuid,employee_id uuid,
   application_type_id uuid,company_sale_type_id uuid,amount numeric,sale_date date,
   updated_at timestamptz,status text,reviewed_by uuid,reviewed_at timestamptz);
 create table sales_transactions(id uuid primary key,company_id uuid,sale_request_id uuid,
   employee_id uuid,company_sale_type_id uuid,amount numeric,sale_date date);
 create table customer_sale_executions(id uuid primary key,company_id uuid,sale_request_id uuid,
   sales_transaction_id uuid,employee_id uuid,master_customer_id uuid,amount numeric,sale_date date);
 create table master_customers(id uuid primary key,company_id uuid);
 insert into companies values('${id(1)}','north','active'),('${id(2)}','south','active'),('${id(3)}','el-lithy-group','active');
 insert into profiles values('${id(4)}',true,'active'),('${id(5)}',true,'active'),('${id(6)}',true,'active');
 insert into company_memberships values('${id(1)}','${id(4)}','owner','active'),('${id(2)}','${id(5)}','admin','active'),
 ('${id(3)}','${id(4)}','owner','active'),('${id(1)}','${id(6)}','member','active');
 insert into company_enabled_modules values('${id(1)}','sales',true),('${id(2)}','sales',true),('${id(3)}','sales',true);
 insert into master_customers values('${id(20)}','${id(1)}'),('${id(21)}','${id(2)}');
 insert into employee_sale_requests values
 ('${id(30)}','${id(1)}','${id(6)}','${id(10)}','${id(11)}',45.25,'2026-12-13','${at}','recorded','${id(4)}','${at}'),
 ('${id(31)}','${id(1)}','${id(6)}','${id(10)}',null,45.25,'2026-12-13','${at}','pending',null,null),
 ('${id(32)}','${id(3)}','${id(6)}','${id(10)}',null,45.25,'2026-12-13','${at}','pending',null,null);
 insert into sales_transactions values('${id(40)}','${id(1)}','${id(30)}','${id(6)}','${id(11)}',45.25,'2026-12-13');
 insert into customer_sale_executions values('${id(50)}','${id(1)}','${id(30)}','${id(40)}','${id(6)}','${id(20)}',45.25,'2026-12-13');
 `);
 await pg.exec(draft);
 const solve=async(a=4,c=1,r=30,t=at)=>(await pg.query(
   "select private.review_company_sale_receipt($1,$2,$3,$4) as receipt",[id(a),id(c),id(r),t])).rows[0].receipt;
 const expected={state:"linked_recorded_receipt",sales_transaction_id:id(40),execution_id:id(50)};
 assert.deepEqual(await solve(),expected);
 assert.deepEqual(await solve(),expected);
 assert.deepEqual(await solve(4,1,31),{state:"pending_no_receipt"});
 await assert.rejects(solve(5,2,30),{code:"42501"});
 await assert.rejects(solve(6),{code:"42501"});
 await assert.rejects(solve(4,3,32),{code:"42501"});
 await assert.rejects(solve(4,1,30,at.replace("123456","123455")),{code:"PT409"});
 for(const change of [
  "delete from customer_sale_executions",
  "delete from sales_transactions",
  "update customer_sale_executions set sales_transaction_id=null",
  `update customer_sale_executions set company_id='${id(2)}'`,
  `update customer_sale_executions set master_customer_id='${id(21)}'`,
  `update sales_transactions set employee_id='${id(4)}'`,
  "update customer_sale_executions set amount=45.26",
  "update sales_transactions set company_sale_type_id=null",
  "update employee_sale_requests set reviewed_at=null",
  `insert into sales_transactions select '${id(41)}','${id(2)}',sale_request_id,employee_id,company_sale_type_id,amount,sale_date from sales_transactions`,
  `insert into customer_sale_executions select '${id(51)}',company_id,sale_request_id,sales_transaction_id,employee_id,master_customer_id,amount,sale_date from customer_sale_executions`,
  `insert into customer_sale_executions select '${id(51)}',company_id,'${id(31)}',sales_transaction_id,employee_id,master_customer_id,amount,sale_date from customer_sale_executions`
 ]) {
   await pg.exec("begin");
   try {await pg.exec(change); await assert.rejects(solve(),{code:"PT409"},change);}
   finally {await pg.exec("rollback");}
 }
 await pg.exec(`update sales_transactions set sale_request_id='${id(31)}'`);
 await assert.rejects(solve(4,1,31),{code:"PT409"});
 assert.equal((await pg.query("select has_function_privilege('authenticated','private.review_company_sale_receipt(uuid,uuid,uuid,timestamp with time zone)','EXECUTE') ok")).rows[0].ok,false);
 }finally{await pg.close();}
});
