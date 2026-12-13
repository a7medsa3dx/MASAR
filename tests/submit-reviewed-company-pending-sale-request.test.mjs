import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyEmployeePendingSaleSubmit} from "../supabase/functions/company-employee-pending-sale-submit/handler.mjs";
const base=process.env.TEAMHUB_PGLITE_MODULE;
const read=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const identity=await read("20261213_pending_sale_request_identities");
const writer=await read("20261213_submit_reviewed_company_pending_sale_request");
const adapter=await read("20261213_company_pending_sale_submit_gateway");
const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const fixtures=`create role anon;create role authenticated;create role service_role;create schema private;
  create table public.companies(id uuid primary key,slug text not null,status text not null);
  create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
  create table public.profiles(id uuid primary key,active boolean,account_status text);
  create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
  create table public.application_types(id uuid primary key,name text,active boolean);
  create table public.sales_transactions(id uuid primary key,company_id uuid not null);
  create table public.customer_sale_executions(id uuid primary key);
  create table public.master_customers(id uuid primary key);
  create table public.employee_sale_requests(
    id uuid primary key,company_id uuid not null,employee_id uuid not null,application text not null,
    sale_type text, sale_date date not null, amount numeric(14,2) not null, customer_phone text, whatsapp_username text,
    customer_name text,note text,status text not null,updated_at timestamptz,reviewed_by uuid,reviewed_at timestamptz
  );
  alter table public.employee_sale_requests enable row level security;
  insert into public.companies values('${id(10)}','north','active'),('${id(20)}','south','active'),('${id(30)}','el-lithy-group','active');
  insert into public.profiles values('${id(1)}',true,'active'),('${id(2)}',true,'active'),('${id(3)}',true,'active');
  insert into public.company_memberships values('${id(10)}','${id(1)}','member','active'),('${id(20)}','${id(1)}','member','active'),
    ('${id(20)}','${id(2)}','owner','active'),('${id(30)}','${id(1)}','member','active'),
    ('${id(10)}','${id(3)}','member','active');
  insert into public.company_enabled_modules values('${id(10)}','sales',true),('${id(20)}','sales',true),('${id(30)}','sales',true);
  insert into public.application_types values('${id(60)}','North authorized',true),('${id(61)}','South authorized',true);
  insert into public.employee_sale_requests(id,company_id,employee_id,application,sale_type,sale_date,amount,status)
    values('${id(90)}','${id(30)}','${id(1)}','Legacy fixture','plus','2026-12-13',10,'pending');`;
test("pending writer remains private and never enables or writes sales and customer ledgers",()=>{
 assert.match(writer,/parsed:=private\.lock_company_pending_sale_terms/);
 assert.match(writer,/expected is distinct from private\.review_pending_sale_request_writer_catalog\(\)/);
 assert.doesNotMatch(writer,/grant execute|approve_employee_sale_request|insert into public\.sales_transactions|insert into private\.pending_sale_writer_catalog_review/i);
});
test("local scoped pending writer pins catalogue, terms and retry identity without any downstream sale",{skip:!base},async()=>{
 const {PGlite}=await import(pathToFileURL(base).href),pg=new PGlite();
 try{
  await pg.exec(fixtures);
  for(const script of [await read("20261213_company_sale_type_identity"),await read("20261211_company_sale_pending_catalog"),
    await read("20261213_company_pending_sale_terms"),identity,writer,adapter]) await pg.exec(script);
  await pg.exec(`insert into private.company_sale_pending_application_allowlist values('${id(10)}','${id(60)}','North authorized'),
    ('${id(20)}','${id(61)}','South authorized'),('${id(30)}','${id(60)}','North authorized');
    insert into private.company_sale_types(company_id,id,code,label) values('${id(10)}','${id(80)}','north','North custom'),
      ('${id(20)}','${id(81)}','south','South custom');`);
  const args={actor:1,company:10,submission:50,app:60,category:80,date:"2026-12-13",amount:"120.40",phone:"+15555550199",whatsapp:null,note:"fixture"};
  const run=async override=>{
   const p={...args,...override};
   return (await pg.query("select private.submit_reviewed_company_pending_sale_request($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result",
    [id(p.actor),id(p.company),id(p.submission),id(p.app),p.category&&id(p.category),p.date,p.amount,p.phone,p.whatsapp,null,p.note])).rows[0].result;
  };
  const denied=(p,code)=>assert.rejects(p,error=>error.code===code);
  const fingerprint=async()=>(await pg.query("select private.review_pending_sale_request_writer_catalog() AS digest")).rows[0].digest;
  const digest=await fingerprint();assert.match(digest,/^[0-9a-f]{64}$/);
  await denied(run(),"PT409"); // installs closed even on an otherwise compatible catalog
  await pg.query("insert into private.pending_sale_writer_catalog_review(catalog_digest) values($1)",[digest]); // fixture-only
  const installed=(await pg.query("select has_function_privilege('service_role','private.submit_reviewed_company_pending_sale_request(uuid,uuid,uuid,uuid,uuid,date,numeric,text,text,text,text)','EXECUTE') allowed")).rows[0];
  assert.equal(installed.allowed,false);
  await denied(run({app:61}),"42501");
  await denied(run({category:81}),"42501");
  await denied(run({actor:2,company:20,app:61,category:null}),"42501");
  await denied(run({company:30,category:null}),"42501");
  await denied(run({amount:"1.001"}),"22023");
  await denied(run({phone:null,whatsapp:null}),"22023");
  const gatewayPriv=(await pg.query("select has_function_privilege('service_role','public.submit_company_pending_sale_after_review(uuid,uuid,uuid,uuid,uuid,date,numeric,text,text,text,text)','EXECUTE') allowed")).rows[0];
  assert.equal(gatewayPriv.allowed,false);
  const origin="https://fixture.invalid";
  const handler=buildCompanyEmployeePendingSaleSubmit({origin,enabled:()=>true,readListsReady:()=>true,getAuth:()=>({
    getUser:async()=>({data:{user:{id:id(1),is_anonymous:false,email_confirmed_at:"2026-12-12T00:00:00Z"}}})
  }),getService:()=>({async rpc(name,p){
    assert.equal(name,"submit_company_pending_sale_after_review");
    try {
      return {data:(await pg.query("select public.submit_company_pending_sale_after_review($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) result",
        [p.p_actor,p.p_company,p.p_submission,p.p_application,p.p_category,p.p_sale_date,p.p_amount,p.p_phone,p.p_whatsapp,p.p_customer_name,p.p_note])).rows[0].result};
    }catch(error){return {error};}
  }})});
  const edge=body=>handler(new Request(origin,{method:"POST",headers:{Origin:origin,Authorization:"Bearer fixture"},body:JSON.stringify({
    company_id:id(10),submission_id:id(50),application_id:id(60),category_id:id(80),sale_date:args.date,
    amount:args.amount,phone:args.phone,whatsapp:null,customer_name:null,note:args.note,confirmed:true,...body
  })}));
  const response=await edge();
  assert.equal(response.status,200);
  const first=await response.json();assert.equal(first.replayed,false);assert.equal(first.submission_id,id(50));
  assert.deepEqual(await (await edge({amount:"120.4",note:"  fixture "})).json(),{...first,replayed:true});
  assert.equal((await edge({application_id:id(61)})).status,403);
  assert.equal((await edge({amount:"120.41"})).status,409);
  await denied(run({amount:"120.41"}),"PT409");
  const second=await run({company:20,app:61,category:null,phone:null,whatsapp:"@fixture"});
  assert.equal(second.replayed,false);assert.notEqual(second.request_id,first.request_id);
  assert.equal((await run({actor:3})).replayed,false);
  await pg.exec(`update public.company_enabled_modules set enabled=false where company_id='${id(20)}' and module_key='sales'`);
  await denied(run({company:20,app:61,category:null}),"42501");
  await pg.exec("alter table public.employee_sale_requests add column new_catalog_change boolean");
  assert.notEqual(await fingerprint(),digest);
  await denied(run({submission:51}),"PT409");
  await pg.exec("alter table public.employee_sale_requests drop column new_catalog_change");
  assert.equal(await fingerprint(),digest);
  const exact=(await pg.query("select pg_get_functiondef('private.guard_pending_sale_request_identity()'::regprocedure) definition")).rows[0].definition;
  await pg.exec(exact.replace("identity cannot be reassigned","identity mutation denied"));
  assert.equal(await fingerprint(),null);
  await denied(run({submission:51}),"PT409");
  await pg.exec(exact);
  await pg.exec("alter table public.employee_sale_requests disable trigger pending_sale_request_identity_guard");
  assert.equal(await fingerprint(),null);
  await denied(run({submission:51}),"PT409");
  assert.equal((await pg.query("select count(*)::int as n from private.reviewed_company_pending_sale_receipts")).rows[0].n,3);
  const rows=(await pg.query("select company_id::text,application,company_sale_type_id::text,sale_type,status from public.employee_sale_requests order by company_id,application")).rows;
  assert.equal(rows.length,4);
  assert.deepEqual(rows[0],{company_id:id(10),application:"North authorized",company_sale_type_id:id(80),sale_type:null,status:"pending"});
  assert.deepEqual(rows[2],{company_id:id(20),application:"South authorized",company_sale_type_id:null,sale_type:null,status:"pending"});
  assert.equal(rows[3].sale_type,"plus");
  for(const table of ["sales_transactions","customer_sale_executions","master_customers"])
   assert.equal((await pg.query(`select count(*)::int n from public.${table}`)).rows[0].n,0);
 }finally{await pg.close();}
});
