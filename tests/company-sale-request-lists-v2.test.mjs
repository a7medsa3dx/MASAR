import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {companySaleRequestTypeLabel,isCompanySaleRequestType} from "../platform/company-sale-request-type.mjs";
import {loadCompanySaleRequestQueue} from "../platform/company-sale-request-queue-client.mjs";
import {loadEmployeeSaleRequestHistory} from "../platform/company-employee-sale-request-history-client.mjs";

const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`;
const base=process.env.TEAMHUB_PGLITE_MODULE;
const sql=await readFile(new URL("../supabase/drafts/20261213_company_sale_request_lists_v2.sql.draft",import.meta.url),"utf8");
const category="North custom";
const actor=id(1),company=id(10),ticket=id(30);
const sample={company_id:company,id:ticket,sale_type:null,category_label:category,sale_date:"2026-12-13",
 status:"pending",amount:"120.40",employee_name:"Fixture staff"};

test("the v2 lists preserve role-specific projections, retain legacy labels and have no grants or writes",()=>{
 assert.match(sql,/where v.company_id=p_company_id and v.employee_id=actor/);
 assert.doesNotMatch(sql,/customer_|whatsapp|commission|grant (?:execute|select)|\binsert into\b/i);
 const tr=(ar,en)=>en;
 assert.equal(companySaleRequestTypeLabel("triple_zero",null,tr),"Triple Zero");
 assert.equal(companySaleRequestTypeLabel(null,category,tr),category);
 assert.equal(companySaleRequestTypeLabel(null,null,tr),"No category");
 assert.equal(isCompanySaleRequestType("plus",category),false);
 assert.equal(isCompanySaleRequestType(null,"bad\nlabel"),false);
});

test("client opt-in reads only v2 and fails closed on a foreign row, fields or session mismatch",async()=>{
 const active={},calls=[];
 const contextProvider={enabled:true,getSnapshot:()=>({userId:actor,company:{active},
    gate:{companyId:company,role:"admin",decision:"open_dashboard",allowed:true}})};
 let listing=[sample],session=actor;
 const supabase={auth:{getSession:async()=>({data:{session:{user:{id:session},access_token:"fixture"}}})},
   async rpc(name,p){calls.push([name,p]);return {data:listing};},
   from(){throw Error("v2 must not call the old route");}
 };
 const manager={supabase,contextProvider,includeCompanyTypes:true,month:"2026-12"};
 assert.deepEqual((await loadCompanySaleRequestQueue(manager)).rows,[sample]);
 assert.deepEqual(calls[0],["get_company_manager_sale_request_queue_v2",
   {p_company_id:company,p_month:"2026-12-01",p_status:"pending",p_page:0}]);
 const {id:request_id,amount,employee_name,...common}=sample;
 listing=[{...common,request_id,employee_id:actor},{...common,request_id:id(31),employee_id:actor,category_label:null}];
 const employee={supabase,scope:{companyId:company,employeeId:actor,isCurrent:()=>true},includeCompanyTypes:true};
 assert.deepEqual((await loadEmployeeSaleRequestHistory(employee)).items.map(item=>item.categoryLabel),[category,null]);
 assert.equal(calls[1][0],"get_company_employee_sale_request_history_v2");
 listing[0].employee_id=id(9);
 await assert.rejects(loadEmployeeSaleRequestHistory(employee),/do not match/);
 listing=[{...sample,company_id:id(90)}];
 await assert.rejects(loadCompanySaleRequestQueue(manager),/Invalid company sale request response/);
 const {employee_name:omitted,...wrong}=sample;
 listing=[{...wrong,extra_field:"not allowed"}];
 await assert.rejects(loadCompanySaleRequestQueue(manager),/Invalid company sale request response/);
 const before=calls.length;session=id(9);
 await assert.rejects(loadCompanySaleRequestQueue(manager),/manager session/);
 assert.equal(calls.length,before);
});

test("isolated SQL contains both companies and returns only each authorised queue or owned history",{skip:!base},async()=>{
 const {PGlite}=await import(pathToFileURL(base).href),pg=new PGlite();
 try{
  await pg.exec(`create role anon;create role authenticated;create role service_role;create schema private;create schema auth;
    create function auth.uid() returns uuid language sql as $$select nullif(current_setting('fixture.actor',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('is_anonymous',current_setting('fixture.anon',true))$$;
    create table public.companies(id uuid primary key,status text);
    create table public.profiles(id uuid primary key,full_name text,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,display_name text,primary key(company_id,user_id));
    create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
    create table private.company_sale_types(company_id uuid,id uuid,label text,primary key(company_id,id));
    create table public.employee_sale_requests(id uuid primary key,company_id uuid,employee_id uuid,application_type_id uuid,company_sale_type_id uuid,
      sale_date date,sale_type text,status text,amount numeric,customer_phone text);
    insert into public.companies values('${id(10)}','active'),('${id(20)}','active');
    insert into public.profiles values ('${id(1)}','Manager',true,'active'),('${id(2)}','North staff',true,'active'),
       ('${id(3)}','South staff',true,'active'),('${id(4)}','North coworker',true,'active');
    insert into public.company_memberships(company_id,user_id,role,status) values
      ('${id(10)}','${id(1)}','owner','active'),('${id(10)}','${id(2)}','member','active'),
      ('${id(20)}','${id(3)}','member','active'),('${id(10)}','${id(4)}','member','active');
    insert into public.company_enabled_modules values('${id(10)}','sales',true),('${id(20)}','sales',true);
    insert into private.company_sale_types values('${id(10)}','${id(80)}','North custom'),('${id(20)}','${id(80)}','South custom');
    insert into public.employee_sale_requests values
      ('${id(30)}','${id(10)}','${id(2)}','${id(60)}','${id(80)}','2026-12-13',null,'pending',120.40,'sensitive-fixture'),
      ('${id(31)}','${id(10)}','${id(2)}','${id(60)}',null,'2026-12-12',null,'pending',100,'sensitive-fixture'),
      ('${id(32)}','${id(10)}','${id(2)}',null,null,'2026-12-11','plus','pending',100,null),
      ('${id(33)}','${id(20)}','${id(3)}','${id(60)}','${id(80)}','2026-12-13',null,'pending',100,null),
      ('${id(34)}','${id(10)}','${id(4)}','${id(60)}',null,'2026-12-10',null,'pending',80,null);
    set fixture.anon='false';`);
  await pg.exec(sql);
  const caller=async(n,anonymous="false")=>pg.query("select set_config('fixture.actor',$1,false),set_config('fixture.anon',$2,false)",[id(n),anonymous]);
  const queue=async n=>(await pg.query("select * from public.get_company_manager_sale_request_queue_v2($1,'2026-12-01','pending',0)",[id(n)])).rows;
  const history=async n=>(await pg.query("select * from public.get_company_employee_sale_request_history_v2($1,0)",[id(n)])).rows;
  const denies=p=>assert.rejects(p,error=>error.code==="42501");
  await caller(1);
  const records=await queue(10);
  assert.deepEqual(records.map(r=>[r.id,r.sale_type,r.category_label]),[[id(30),null,category],[id(31),null,null],[id(32),"plus",null],[id(34),null,null]]);
  assert.equal(records[0].amount,"120.40");
  assert.doesNotMatch(JSON.stringify(records),/sensitive-fixture|customer_phone/);
  await denies(queue(20));await denies(history(10));
  await caller(2);
  const owned=await history(10);
  assert.deepEqual(owned.map(r=>r.request_id),[id(30),id(31),id(32)]);
  assert.ok(owned.every(r=>!("amount" in r)&&!("employee_name" in r)));
  await denies(history(20));await denies(queue(10));
  await caller(3);
  assert.equal((await history(20))[0].category_label,"South custom");
  await caller(2,"true");await denies(history(10));
  await caller(2);await pg.exec(`update public.company_enabled_modules set enabled=false where company_id='${id(10)}'`);
  await denies(history(10));
  const {rows}=await pg.query(`select has_function_privilege('authenticated','public.get_company_employee_sale_request_history_v2(uuid,integer)','execute') AS allowed`);
  assert.equal(rows[0].allowed,false);
 }finally{await pg.close();}
});
