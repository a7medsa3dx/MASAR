import test from "node:test";
import assert from "node:assert/strict";
import {readFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {buildCompanySaleRequestReview} from "../supabase/functions/company-sale-request-review/handler.mjs";
const load=p=>import(pathToFileURL(p).href);
const pglite=process.env.TEAMHUB_PGLITE_MODULE;
const native=process.env.TEAMHUB_APPROVAL_NATIVE_MODULE;
const id=n=>`12345678-1234-1234-1234-${String(n).padStart(12,"0")}`,at="2026-12-13T10:00:01.123456Z";
const read=n=>readFile(new URL("../supabase/drafts/20261213_"+n+".sql.draft",import.meta.url),"utf8");
const apply=async(db,n)=>db.query(await read(n));
async function setup(db){
 await db.query(`
 create schema private;
 create role anon; create role authenticated; create role service_role;
 create table companies(id uuid primary key,slug text,status text);
 create table profiles(id uuid primary key,active boolean,account_status text);
 create table company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
 create table company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
 create table application_types(id uuid primary key,name text,active boolean);
 create table private.company_sale_pending_application_allowlist(company_id uuid,application_type_key text,request_label text,
   primary key(company_id,application_type_key));
 create table employee_sale_requests(id uuid primary key,company_id uuid not null,employee_id uuid not null,sale_type text,
   amount numeric not null,sale_date date not null,customer_phone text,whatsapp_username text,updated_at timestamptz not null,
   status text not null,reviewed_by uuid,reviewed_at timestamptz,unique(company_id,id));
 alter table employee_sale_requests enable row level security;
 create table sales_transactions(id uuid primary key,company_id uuid not null,employee_id uuid not null,sale_type text,
   sale_request_id uuid not null unique,sale_date date not null,amount numeric not null,unique(company_id,id),
   foreign key(company_id,sale_request_id) references employee_sale_requests(company_id,id));
 alter table sales_transactions enable row level security;
 create table master_customers(id uuid primary key,company_id uuid not null,phone text,whatsapp_username_normalized text,
   unique(company_id,id),unique(company_id,phone),unique(company_id,whatsapp_username_normalized));
 alter table master_customers enable row level security;
 create table legacy_commission_fixture(company_id uuid primary key,rate numeric);
 insert into companies values('${id(1)}','north','active'),('${id(2)}','south','active'),('${id(3)}','el-lithy-group','active');
 insert into profiles values('${id(4)}',true,'active'),('${id(5)}',true,'active'),('${id(6)}',true,'active'),('${id(7)}',true,'active');
 insert into company_memberships values('${id(1)}','${id(4)}','owner','active'),('${id(2)}','${id(5)}','admin','active'),
 ('${id(3)}','${id(4)}','owner','active'),('${id(1)}','${id(6)}','member','active'),('${id(2)}','${id(7)}','member','active');
 insert into company_enabled_modules values('${id(1)}','sales',true),('${id(2)}','sales',true),('${id(3)}','sales',true);
 insert into application_types values('${id(10)}','North and South app',true);
 insert into private.company_sale_pending_application_allowlist values
 ('${id(1)}','${id(10)}','North and South app'),('${id(2)}','${id(10)}','North and South app');
 insert into master_customers values('${id(20)}','${id(1)}','+15555550199','shared'),('${id(21)}','${id(2)}','+15555550199','shared');
 insert into legacy_commission_fixture values('${id(3)}',0.005);
 `);
 await apply(db,"company_sale_type_identity");
 await apply(db,"pending_sale_request_identities");
 await db.query(`
 alter table employee_sale_requests add unique(company_id,id,application_type_id);
 create table customer_sale_executions(id uuid primary key,company_id uuid not null,
   sale_request_id uuid not null unique,employee_id uuid not null,sales_transaction_id uuid not null unique,
   master_customer_id uuid not null,application_type_id uuid not null,sale_type text,amount numeric not null,sale_date date not null,
   foreign key(company_id,sale_request_id) references employee_sale_requests(company_id,id),
   foreign key(company_id,sale_request_id,application_type_id) references employee_sale_requests(company_id,id,application_type_id),
   foreign key(company_id,sales_transaction_id) references sales_transactions(company_id,id),
   foreign key(company_id,master_customer_id) references master_customers(company_id,id));
 alter table customer_sale_executions enable row level security;
 insert into private.company_sale_types(company_id,id,code,label) values('${id(1)}','${id(11)}','direct','Direct sale');
 insert into employee_sale_requests(id,company_id,employee_id,application_type_id,company_sale_type_id,amount,sale_date,
    updated_at,status,customer_phone,whatsapp_username) values
 ('${id(30)}','${id(1)}','${id(6)}','${id(10)}','${id(11)}',45.25,'2026-12-13','${at}','pending','+15555550199','@shared'),
 ('${id(31)}','${id(2)}','${id(7)}','${id(10)}',null,10,'2026-12-13','${at}','pending','+15555550199','@shared'),
 ('${id(32)}','${id(1)}','${id(6)}','${id(10)}',null,15,'2026-12-13','${at}','pending','+15555550192',null),
 ('${id(33)}','${id(1)}','${id(6)}','${id(10)}',null,80,'2026-12-13','${at}','pending','+15555550199',null);
 `);
 for(const f of ["submit_reviewed_company_pending_sale_request","reviewed_pending_sale_customer_match","reviewed_company_sale_receipt",
   "reviewed_company_sale_downstream_shape","approve_reviewed_existing_customer_sale","reviewed_existing_customer_sale_gateway"]) await apply(db,f);
}
const run=async(db,a=4,c=1,r=30,t=at)=>(await db.query(
  "select private.approve_reviewed_existing_customer_sale($1,$2,$3,$4) approval",[id(a),id(c),id(r),t])).rows[0].approval;
const counts=async(db)=>(await db.query(`select
  (select count(*)::int from sales_transactions) sales,
  (select count(*)::int from customer_sale_executions) executions,
  (select count(*)::int from master_customers) customers,
  (select rate::text from legacy_commission_fixture where company_id='${id(3)}') legacy_rate`)).rows[0];
test("existing-customer approval writes one sale and one execution, replays exactly, and rolls back on an execution failure",{skip:!pglite},async()=>{
 const {PGlite}=await load(pglite), client=new PGlite();
 // The fixture has multi-statement setup/DDL; run those through exec.
 const db={query:(sql,params)=>params||/^select\b/i.test(sql.trim())?client.query(sql,params):client.exec(sql)};
 try{
 await setup(db);
 await assert.rejects(run(db,5,2,30),{code:"42501"});
 await assert.rejects(run(db,6),{code:"42501"});
 await assert.rejects(run(db,4,1,32),{code:"PT409"});
 await assert.rejects(run(db,4,1,30,at.replace("123456","123455")),{code:"PT409"});
 assert.deepEqual(await counts(db),{sales:0,executions:0,customers:2,legacy_rate:"0.005"});
 await db.query("alter table customer_sale_executions add constraint fixture_second_insert_fails check(amount<>80)");
 await assert.rejects(run(db,4,1,33),{code:"23514"});
 assert.deepEqual(await counts(db),{sales:0,executions:0,customers:2,legacy_rate:"0.005"});
 assert.equal((await db.query("select status from employee_sale_requests where id=$1",[id(33)])).rows[0].status,"pending");
 const approval=await run(db);
 assert.equal(approval.status,"recorded");
 assert.deepEqual(await run(db),approval);
 await assert.rejects(run(db,4,1,30,approval.updated_at),{code:"PT409"});
 const other=await run(db,5,2,31);
 assert.notEqual(other.sale_id,approval.sale_id);
 const result=(await db.query("select master_customer_id, sale_type, application_type_id from customer_sale_executions order by company_id")).rows;
 assert.deepEqual(result,[20,21].map(n=>({master_customer_id:id(n),sale_type:null,application_type_id:id(10)})));
 assert.deepEqual(await counts(db),{sales:2,executions:2,customers:2,legacy_rate:"0.005"});
 assert.equal((await db.query("select has_function_privilege('authenticated','private.approve_reviewed_existing_customer_sale(uuid,uuid,uuid,timestamp with time zone)','EXECUTE') ok")).rows[0].ok,false);
 }finally{await client.close();}
});
test("manager gateway approves against the actual synthetic writer only with verified identity, consent and matching company", {skip:!pglite},async()=>{
 const {PGlite}=await load(pglite),client=new PGlite();
 const db={query:(sql,params)=>params||/^select\b/i.test(sql.trim())?client.query(sql,params):client.exec(sql)};
 try{
 await setup(db);
 let enabled=false,authCalls=0,rpcCalls=0,aal="aal1",actor=id(4),verifiedEmail=at,subject=actor;
 const origin="https://teamhub-stage.pages.dev";
 const handler=buildCompanySaleRequestReview({origin,enabled:()=>true,approvalEnabled:()=>enabled,
  getAuth:()=>({
   getUser:async()=>{authCalls++;return {data:{user:{id:actor,is_anonymous:false,email_confirmed_at:verifiedEmail,
      factors:[{status:"verified"}]}}};},
   getClaims:async()=>({data:{claims:{sub:subject,aal}}})
  }),
  getService:()=>({rpc:async(name,p)=>{
   rpcCalls++;
   assert.equal(name,"approve_existing_customer_sale_request_after_review");
   assert.equal(p.p_actor,actor);
   try {return {data:(await db.query(
     "select public.approve_existing_customer_sale_request_after_review($1,$2,$3,$4) result",
     [p.p_actor,p.p_company,p.p_request,p.p_expected_updated_at])).rows[0].result};}
   catch(error){return {error};}
  }})
 });
 const send=(extra={},requestOrigin=origin)=>handler(new Request("https://test.invalid/review",{
    method:"POST",headers:{Origin:requestOrigin,Authorization:"Bearer fake-session","Content-Type":"application/json"},
    body:JSON.stringify({action:"approve",company_id:id(1),request_id:id(30),expected_updated_at:at,confirmed:true,...extra})
 }));
 assert.equal((await send()).status,403);assert.equal(authCalls,0);
 enabled=true;
 assert.equal((await send({confirmed:false})).status,400);
 assert.equal((await send({p_actor:id(4)})).status,400);
 assert.equal((await send({},"https://example.invalid")).status,403);
 assert.equal((await send()).status,403);
 aal="aal2";subject=id(5);
 assert.equal((await send()).status,403);
 subject=actor;verifiedEmail=null;
 assert.equal((await send()).status,401);assert.equal(rpcCalls,0);
 verifiedEmail=at;
 assert.equal((await send({company_id:id(2)})).status,403);
 assert.equal((await send({expected_updated_at:at.replace("123456","123455")})).status,409);
 const result=await send();
 assert.equal(result.status,200);
 const receipt=await result.json();
 assert.deepEqual(Object.keys(receipt).sort(),["company_id","request_id","status","updated_at"]);
 assert.equal(receipt.status,"recorded");
 assert.deepEqual(await (await send()).json(),receipt);
 assert.deepEqual(await counts(db),{sales:1,executions:1,customers:2,legacy_rate:"0.005"});
 assert.equal((await db.query("select has_function_privilege('service_role','public.approve_existing_customer_sale_request_after_review(uuid,uuid,uuid,timestamp with time zone)','EXECUTE') ok")).rows[0].ok,false);
 }finally{await client.close();}
});
test("two native PostgreSQL sessions reviewing the same original revision get one identical receipt",{skip:!native,timeout:30000},async()=>{
 const {default:Embedded}=await load(native),dir=await mkdtemp(join(tmpdir(),"teamhub-two-approvals-"));
 const logs=[];
 const pg=new Embedded({databaseDir:join(dir,"data"),port:19447,user:"postgres",password:"fixture",persistent:true,
    postgresFlags:["-c","listen_addresses=127.0.0.1","-c","unix_socket_directories="],
    onLog:s=>logs.push(s),onError:s=>logs.push(s)});
 const clients=[];
 let started=false;
 try{
 await pg.initialise();
 try {await pg.start();started=true;} catch {throw new Error(logs.join("\n"));}
 for(let n=0;n<3;n++){const c=pg.getPgClient();clients.push(c);await c.connect();}
 const [first,second,observer]=clients;
 await setup(first);
 await first.query("begin");
 const accepted=await run(first);
 const queued=run(second);
 void queued.catch(()=>{});
 let waited=false;
 for(let i=0;i<50&&!waited;i++){
  waited=(await observer.query("select wait_event_type='Lock' waiting from pg_stat_activity where pid=$1",[second.processID])).rows[0]?.waiting===true;
  if(!waited) await new Promise(r=>setTimeout(r,20));
 }
 assert.equal(waited,true);
 await first.query("commit");
 assert.deepEqual(await queued,accepted);
 assert.deepEqual(await counts(second),{sales:1,executions:1,customers:2,legacy_rate:"0.005"});
 }finally{
 if(clients[0]) await clients[0].query("rollback").catch(()=>{});
 await Promise.all(clients.map(c=>c.end().catch(()=>{})));
 if(started) await pg.stop();
 await rm(dir,{recursive:true,force:true});
 }
});
