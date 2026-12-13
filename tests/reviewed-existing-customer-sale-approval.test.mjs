import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {buildCompanySaleRequestReview} from "../supabase/functions/company-sale-request-review/handler.mjs";
import {id,at,setupApprovalFixture as setup} from "./helpers/sale-approval-fixture.mjs";
const load=p=>import(pathToFileURL(p).href);
const pglite=process.env.TEAMHUB_PGLITE_MODULE;
const native=process.env.TEAMHUB_APPROVAL_NATIVE_MODULE;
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
