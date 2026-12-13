import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const base=process.env.TEAMHUB_PGLITE_MODULE;
const draft=await readFile(new URL("../supabase/drafts/20261213_pending_sale_request_identities.sql.draft",import.meta.url),"utf8");
const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const create=`create role anon;create role authenticated;create role service_role;create schema private;
  create table public.application_types(id uuid primary key);
  create table private.company_sale_types(company_id uuid,id uuid,primary key(company_id,id));
  create table public.employee_sale_requests(
    id uuid primary key,company_id uuid not null,employee_id uuid not null,application text not null,
    sale_type text not null constraint fixture_legacy_type check(sale_type in ('plus','triple_zero')),
    status text not null default 'pending'
  );
  alter table public.employee_sale_requests enable row level security;
  create policy fixture_legacy_write on public.employee_sale_requests for all to authenticated,service_role using(true) with check(true);
  grant select,insert,update on public.employee_sale_requests to authenticated,service_role;
  insert into public.application_types values('${id(60)}'),('${id(61)}');
  insert into private.company_sale_types values('${id(10)}','${id(80)}'),('${id(20)}','${id(81)}');
  insert into public.employee_sale_requests(id,company_id,employee_id,application,sale_type)
    values('${id(30)}','${id(10)}','${id(1)}','Fixture app','plus');`;
test("metadata draft keeps legacy labels and introduces no writer, grant or backfill",()=>{
 assert.match(draft,/foreign key\(company_id,company_sale_type_id\) references private\.company_sale_types\(company_id,id\)/);
 assert.match(draft,/after insert or update on public\.employee_sale_requests/);
 assert.doesNotMatch(draft,/grant execute|\bupdate public\.employee_sale_requests|company_sale_pending_application_allowlist|approve_employee_sale_request/i);
});
test("isolated additive rehearsal keeps legacy writes, prevents direct identity assignment and checks optional category by company",{skip:!base},async()=>{
 const {PGlite}=await import(pathToFileURL(base).href),pg=new PGlite();
 try{
   await pg.exec(create);
   await pg.exec(draft);
   const original=(await pg.query("select application,sale_type,application_type_id,company_sale_type_id from public.employee_sale_requests")).rows[0];
   assert.deepEqual(original,{application:"Fixture app",sale_type:"plus",application_type_id:null,company_sale_type_id:null});
   const add=(key,c=10,app=null,type=null)=>pg.query(`insert into public.employee_sale_requests
       (id,company_id,employee_id,application,sale_type,application_type_id,company_sale_type_id)
       values($1,$2,$3,'Fixture app','plus',$4,$5)`,[id(key),id(c),id(1),app&&id(app),type&&id(type)]);
   const deny=(p,code)=>assert.rejects(p,err=>err.code===code);
   await pg.exec("set role authenticated");
   await pg.exec(`insert into public.employee_sale_requests(id,company_id,employee_id,application,sale_type)
      values('${id(31)}','${id(20)}','${id(2)}','Legacy fixture','triple_zero');`);
   await deny(add(32,10,60),"42501");
   await deny(pg.query("update public.employee_sale_requests set application_type_id=$1 where id=$2",[id(60),id(30)]),"42501");
   await pg.exec("reset role;set role service_role");
   await deny(add(33,20,60,81),"42501");
   await pg.exec("reset role");
   await add(34,10,60);
   await add(35,10,60,80);
   await deny(add(36,10,60,81),"23503");
   await deny(add(37,10,null,80),"23514");
   await deny(add(38,10,99,80),"23503");
   await deny(pg.query("update public.employee_sale_requests set company_id=$1 where id=$2",[id(20),id(34)]),"42501");
   await deny(pg.query("update public.employee_sale_requests set company_sale_type_id=null where id=$1",[id(35)]),"42501");
   await deny(pg.query("delete from public.application_types where id=$1",[id(60)]),"23503");
   await pg.query("update public.employee_sale_requests set status='rejected' where id=$1",[id(35)]);
   const rows=(await pg.query("select sale_type,status,company_sale_type_id::text as type from public.employee_sale_requests order by id")).rows;
   assert.deepEqual(rows,[{sale_type:"plus",status:"pending",type:null},{sale_type:"triple_zero",status:"pending",type:null},
     {sale_type:"plus",status:"pending",type:null},{sale_type:"plus",status:"rejected",type:id(80)}]);
 }finally{await pg.close();}
});
test("draft stops on a nonmatching primary key or an already existing identity column before applying either change",{skip:!base},async()=>{
 const {PGlite}=await import(pathToFileURL(base).href),pg=new PGlite();
 try{
   await pg.exec(create);
   await pg.exec("alter table private.company_sale_types drop constraint company_sale_types_pkey;alter table private.company_sale_types add primary key(id,company_id);");
   await assert.rejects(pg.exec(draft),err=>err.code==="PT409");
   await pg.exec("rollback");
   const check=async()=>pg.query(`select column_name from information_schema.columns where table_name='employee_sale_requests'
     and column_name in ('application_type_id','company_sale_type_id') order by 1`);
   assert.deepEqual((await check()).rows,[]);
   await pg.exec(`alter table private.company_sale_types drop constraint company_sale_types_pkey;alter table private.company_sale_types add primary key(company_id,id);
     alter table public.employee_sale_requests add column application_type_id text;`);
   await assert.rejects(pg.exec(draft),err=>err.code==="PT409");
   await pg.exec("rollback");
   assert.deepEqual((await check()).rows,[{column_name:"application_type_id"}]);
 }finally{await pg.close();}
});
