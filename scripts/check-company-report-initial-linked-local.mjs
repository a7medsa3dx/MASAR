/** Real unapplied drafts against a disposable PGlite database, synthetic data only. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyEmployeeDailyReportHandler} from "../supabase/functions/company-employee-daily-report/handler.mjs";
import {buildCompanyEmployeeDirectCustomerHandler} from "../supabase/functions/company-employee-direct-customer/handler.mjs";
const {PGlite}=await import(process.env.TEAMHUB_PGLITE_MODULE?
  pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href:"@electric-sql/pglite");
const db=new PGlite(),id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,staff,peer,manager,cn,cs]=Array.from({length:7},(_,i)=>id(i+1));
const draft=name=>readFile(new URL(`../supabase/drafts/${name}.sql.draft`,import.meta.url),"utf8");
const q=async(sql,args=[])=> (await db.query(sql,args)).rows;
const tbl="public.submit_employee_daily_report_initial_with_customers(uuid,uuid,date,uuid,integer,integer,integer,integer,integer,text,jsonb)";
try{
  const [{today}]=await q("select ((statement_timestamp() at time zone 'Africa/Cairo')::date)::text as today");
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private;create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create table public.companies(id uuid primary key,status text,slug text not null default 'fixture-company');
    create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,unique(company_id,user_id));
    create table public.employee_task_settings(company_id uuid,employee_id uuid,setting_key text,setting_value jsonb,effective_from date,updated_at timestamptz default now());
    create table public.ad_campaigns(id uuid primary key,company_id uuid,title text,status text,archived_at timestamptz,starts_on date,ends_on date);
    create table public.daily_reports(id uuid primary key default gen_random_uuid(),company_id uuid,employee_id uuid,report_date date,campaign_id uuid,campaign_title_snapshot text,
      total_messages integer,interested integer,no_reply integer,not_interested integer,with_them integer,notes text,
      unique(company_id,employee_id,report_date),unique(company_id,id));
    create table public.employee_customers(id integer primary key generated always as identity,company_id uuid,employee_id uuid,report_date date,campaign_id uuid,
      source_report_id uuid,source_kind text,phone text,phone_raw text,whatsapp_username text,is_foreign boolean,notes text,unique(company_id,id),
      foreign key(company_id,source_report_id) references public.daily_reports(company_id,id));
    create table public.application_types(id integer primary key,active boolean,name text);
    create table public.employee_customer_apps(company_id uuid,customer_id integer,application_type_id integer references public.application_types(id),amount numeric
      check(amount<>777), foreign key(company_id,customer_id) references public.employee_customers(company_id,id));
    insert into public.companies(id,status) values ('${north}','active'),('${south}','active');
    insert into public.profiles values ('${staff}',true,'active'),('${peer}',true,'active'),('${manager}',true,'active');
    insert into public.company_memberships values ('${north}','${staff}','member','active'),('${south}','${staff}','member','active'),
      ('${north}','${peer}','member','active'),('${north}','${manager}','owner','active');
    insert into public.ad_campaigns values ('${cn}','${north}','North','open',null,'${today}',null),
      ('${cs}','${south}','South','open',null,'${today}',null);
    insert into public.application_types values (1,true,'North Approved'),(2,true,'South Approved'),(3,false,'Inactive');
  `);
  await q("insert into public.company_enabled_modules values ($1,'reports',true)",[north]);
  const viewSql=await draft("20261206_tenant_aware_views");
  await db.exec(viewSql.slice(viewSql.indexOf("create or replace function public.get_company_employee_task_setting"),
    viewSql.indexOf("create or replace view public.monthly_employee_sales_performance")));
  await db.exec(await draft("20261211_company_employee_report_initial_submit"));
  await db.exec(await draft("20261211_company_employee_report_initial_with_customers"));
  await db.exec(await draft("20261211_company_employee_report_initial_with_customers"));
  for(const role of ["anon","authenticated","service_role"]){
    assert.equal((await q("select has_function_privilege($1,$2,'execute') as allowed",[role,tbl]))[0].allowed,false);
  }
  await q("insert into private.company_report_application_allowlist values ($1,'1'),($1,'3'),($2,'2')",[north,south]);
  await db.exec(`grant execute on function ${tbl} to service_role`); // Synthetic fixture only.
  const raw=(app=1,amount=12)=>({phone:"01000000001",whatsapp_username:"@FixtureUser",is_foreign:false,notes:"  synthetic  ",
    apps:[{application_type_id:app,amount}]});
  const call="select report_id,company_id,report_date::text,campaign_id,customer_count from public.submit_employee_daily_report_initial_with_customers($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)";
  async function submit({actor=staff,company=north,campaign=cn,customers=[raw()],count=customers.length,role="service_role"}={}){
    await db.exec("set role "+role);
    try{return await q(call,[actor,company,today,campaign,3+count,1,1,1,count,null,JSON.stringify(customers)]);}
    finally{await db.exec("reset role");}
  }
  const totals=async()=> (await q("select (select count(*)::int from public.daily_reports) reports,(select count(*)::int from public.employee_customers) customers,(select count(*)::int from public.employee_customer_apps) apps"))[0];
  for(const role of ["anon","authenticated"])await assert.rejects(submit({role}),{code:"42501"});
  await assert.rejects(submit({actor:manager}),{code:"42501"});
  await assert.rejects(submit({actor:peer,company:south,campaign:cs}),{code:"42501"});
  await assert.rejects(submit({campaign:cs}),{code:"PT409"});
  await assert.rejects(submit({count:2}),{code:"22023"});
  await assert.rejects(submit({customers:[raw(2)]}),{code:"42501"}); // Other company only.
  await assert.rejects(submit({customers:[raw(3)]}),{code:"42501"}); // Inactive.
  await assert.rejects(submit({customers:[raw(),{...raw(),whatsapp_username:"@different"}]}),{code:"PT409"});
  await assert.rejects(submit({customers:[raw(),{...raw(1,777),phone:"01000000002",whatsapp_username:null}]}),{code:"23514"});
  assert.deepEqual(await totals(),{reports:0,customers:0,apps:0});
  await q("insert into public.employee_task_settings values ($1,$2,'customer_registration_enabled','false',$3,now())",[north,peer,today]);
  await assert.rejects(submit({actor:peer}),{code:"42501"});
  assert.deepEqual(await totals(),{reports:0,customers:0,apps:0});
  const [receipt]=await submit();
  assert.deepEqual(receipt,{report_id:receipt.report_id,company_id:north,report_date:today,campaign_id:cn,customer_count:1});
  await assert.rejects(submit(),{code:"PT409"});
  const southInput={company:south,campaign:cs,customers:[raw(2)]};
  await assert.rejects(submit(southInput),{code:"42501"}); // Reports row missing.
  await q("insert into public.company_enabled_modules values ($1,'reports',false)",[south]);
  await assert.rejects(submit(southInput),{code:"42501"});
  assert.deepEqual(await totals(),{reports:1,customers:1,apps:1}); // Rejection writes nothing.
  await q("update public.company_enabled_modules set enabled=true where company_id=$1 and module_key='reports'",[south]);
  const [other]=await submit(southInput);
  assert.notEqual(other.report_id,receipt.report_id);
  assert.deepEqual(await totals(),{reports:2,customers:2,apps:2});
  assert.deepEqual(await q(`select c.company_id,c.source_report_id,c.whatsapp_username,c.notes,a.application_type_id
    from public.employee_customers c join public.employee_customer_apps a on a.company_id=c.company_id and a.customer_id=c.id
    order by c.company_id`),[
    {company_id:north,source_report_id:receipt.report_id,whatsapp_username:"@fixtureuser",notes:"synthetic",application_type_id:1},
    {company_id:south,source_report_id:other.report_id,whatsapp_username:"@fixtureuser",notes:"synthetic",application_type_id:2},
  ]);
  const catalogFn="public.list_employee_report_company_applications(uuid,uuid)";
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await q("select has_function_privilege($1,$2,'execute') as allowed",[role,catalogFn]))[0].allowed,false);
  await db.exec(`grant execute on function ${catalogFn} to service_role`);
  let edgeActor=staff,linked=false,authCalls=0;
  const handler=buildCompanyEmployeeDailyReportHandler({enabled:()=>true,linkedEnabled:()=>linked,
    getUserClient:()=>({auth:{async getUser(bearer){assert.equal(bearer,"fixture-secret");authCalls++;return {data:{user:{id:edgeActor}}};}}}),
    getServiceClient:()=>({async rpc(name,args){
      assert.equal(args.p_actor,edgeActor);
      await db.exec("set role service_role");
      try{
        if(name==="list_employee_report_company_applications")
          return {data:await q("select * from public.list_employee_report_company_applications($1,$2)",[args.p_actor,args.p_company_id])};
        assert.equal(name,"submit_employee_daily_report_initial_with_customers");
        return {data:await q(call,[args.p_actor,args.p_company_id,args.p_expected_day,args.p_expected_campaign_id,args.p_total,
          args.p_interested,args.p_no_reply,args.p_not_interested,args.p_with_them,args.p_notes,JSON.stringify(args.p_customers)])};
      }catch(error){return {error};}
      finally{await db.exec("reset role");}
    }})
  });
  const request=body=>handler(new Request("http://127.0.0.1/report",{
    method:"POST",headers:{Authorization:"Bearer fixture-secret"},body:JSON.stringify(body)
  }));
  const payload={company_id:north,campaign_id:cn,report_date:today,total_messages:4,interested:1,no_reply:1,
    not_interested:1,with_them:1,notes:null,customers:[raw()]};
  assert.equal((await request({action:"catalog",company_id:north})).status,403);
  assert.equal((await request(payload)).status,403);
  assert.equal(authCalls,0);
  linked=true;
  for(const [company_id,applications] of [[north,[{id:"1",label:"North Approved"}]],[south,[{id:"2",label:"South Approved"}]]]){
    const loaded=await request({action:"catalog",company_id});assert.equal(loaded.status,200);
    assert.deepEqual(await loaded.json(),{success:true,company_id,applications});
  }
  edgeActor=peer;
  assert.equal((await request({action:"catalog",company_id:north})).status,403);
  assert.equal((await request({action:"catalog",company_id:south})).status,403);
  assert.equal((await request({...payload,actor:manager})).status,400);
  await q("delete from public.employee_task_settings where employee_id=$1",[peer]);
  assert.equal((await request({...payload,customers:[raw(2)]})).status,403);
  assert.equal((await request({...payload,customers:[raw(1,777)]})).status,500);
  const created=await request(payload);assert.equal(created.status,201);
  const edgeReceipt=await created.json();assert.equal(edgeReceipt.customer_count,1);assert.equal(edgeReceipt.company_id,north);
  assert.ok(!("customers" in edgeReceipt));
  assert.equal((await request(payload)).status,409);
  assert.deepEqual(await totals(),{reports:3,customers:3,apps:3});
  console.log("Linked report Edge: default-off switches, company-only active catalog, authenticated actor, verified count and no contact echo.");
  console.log("Linked report/local SQL: validated counts/permissions, exact per-company app approval, both tenant links, retry conflicts and rollback of report/customers/apps.");
  const directDraft=await draft("20261211_company_employee_direct_customer_registration");
  await db.exec(directDraft);await db.exec(directDraft);
  const directSig="public.register_company_employee_direct_customer(uuid,uuid,uuid,date,jsonb)";
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await q("select has_function_privilege($1,$2,'execute') as allowed",[role,directSig]))[0].allowed,false);
  await db.exec(`grant execute on function ${directSig} to service_role`); // This fixture only.
  const firstKey=id(71),secondKey=id(72);
  async function direct({actor=staff,company=north,key=firstKey,registrationDay=today,customer=raw(),role="service_role"}={}){
    await db.exec("set role "+role);
    try{return await q("select customer_id,company_id,registration_date::text,request_id,replayed from "+
      "public.register_company_employee_direct_customer($1,$2,$3,$4,$5)",[actor,company,key,registrationDay,JSON.stringify(customer)]);}
    finally{await db.exec("reset role");}
  }
  for(const role of ["anon","authenticated"])await assert.rejects(direct({role}),{code:"42501"});
  await assert.rejects(direct({actor:manager}),{code:"42501"});
  await assert.rejects(direct({actor:peer,company:south,customer:raw(2)}),{code:"42501"});
  await assert.rejects(direct({customer:raw(2)}),{code:"42501"});
  await assert.rejects(direct({customer:raw(1,777)}),{code:"23514"});
  await assert.rejects(direct({registrationDay:"2020-01-01"}),{code:"PT409"});
  assert.equal((await q("select count(*)::int as n from private.company_employee_direct_customer_receipts"))[0].n,0);
  assert.deepEqual(await totals(),{reports:3,customers:3,apps:3});
  const [firstDirect]=await direct();
  assert.deepEqual(firstDirect,{customer_id:firstDirect.customer_id,company_id:north,registration_date:today,request_id:firstKey,replayed:false});
  assert.deepEqual(await direct({customer:{...raw(),whatsapp_username:"@fixtureuser",notes:"synthetic"}}),
    [{...firstDirect,replayed:true}]);
  await assert.rejects(direct({customer:{...raw(),notes:"changed"}}),{code:"PT409"});
  const [otherDirect]=await direct({company:south,customer:raw(2)});
  assert.notEqual(otherDirect.customer_id,firstDirect.customer_id);
  assert.equal(otherDirect.company_id,south);
  const [another]=await direct({key:secondKey}); // A separately confirmed registration is not silently merged.
  assert.notEqual(another.customer_id,firstDirect.customer_id);
  const matches=await q("select company_id,source_report_id,campaign_id from public.employee_customers where source_kind='direct' order by company_id");
  assert.deepEqual(matches,[north,north,south].map(company_id=>({company_id,source_report_id:null,campaign_id:null})));
  assert.deepEqual(await totals(),{reports:3,customers:6,apps:6});
  await q("update public.employee_customers set source_kind='manual' where company_id=$1 and id::text=$2",[north,firstDirect.customer_id]);
  await assert.rejects(direct(),{code:"PT409"}); // A stale receipt must not recreate a different row.
  console.log("Direct customer SQL draft: scoped registration and app rows, exact replay, different company/key isolation, no report or master writes, atomic rollback.");
  const directCatalog="public.list_company_employee_direct_customer_applications(uuid,uuid)";
  for(const role of ["anon","authenticated","service_role"]){
    assert.equal((await q("select has_function_privilege($1,$2,'execute') as allowed",[role,directCatalog]))[0].allowed,false);
  }
  await db.exec(`grant execute on function ${directCatalog} to service_role`); // Synthetic fixture only.
  await q("insert into public.employee_task_settings values ($1,$2,'daily_reports_required','false',$3,now())",[north,staff,today]);
  let enabled=false,anonymous=false,actorId=staff,authCount=0;
  const approvedOrigin="http://127.0.0.1:9000",directKey=id(77);
  const edge=buildCompanyEmployeeDirectCustomerHandler({enabled:()=>enabled,allowedOrigins:[approvedOrigin],
    getUserClient:()=>({auth:{async getUser(token){assert.equal(token,"fixture-secret");authCount++;
      return {data:{user:{id:actorId,is_anonymous:anonymous}}};}}}),
    getServiceClient:()=>({async rpc(name,args){
      try{
        if(name==="list_company_employee_direct_customer_applications"){
          await db.exec("set role service_role");
          try{return {data:await q("select * from public.list_company_employee_direct_customer_applications($1,$2)",
            [args.p_actor,args.p_company])};}finally{await db.exec("reset role");}
        }
        assert.equal(name,"register_company_employee_direct_customer");
        return {data:await direct({actor:args.p_actor,company:args.p_company,key:args.p_request,
          registrationDay:args.p_day,customer:args.p_customer})};
      }catch(error){return {error};}
    }})
  });
  const sendEdge=(data,headers={})=>edge(new Request("http://127.0.0.1/direct",{
    method:"POST",headers:{Authorization:"Bearer fixture-secret","Content-Type":"application/json",Origin:approvedOrigin,...headers},body:JSON.stringify(data)
  }));
  const northList={action:"catalog",company_id:north},southList={action:"catalog",company_id:south};
  const registration={action:"register",company_id:north,registration_date:today,request_id:directKey,customer:raw()};
  assert.equal((await sendEdge(northList)).status,403);
  assert.equal(authCount,0);
  enabled=true;
  assert.equal((await sendEdge(northList,{Origin:"http://127.0.0.1:9001"})).status,403);
  assert.equal((await sendEdge(northList,{Authorization:""})).status,401);
  assert.equal((await sendEdge(northList,{"Content-Type":"text/plain"})).status,415);
  assert.equal((await sendEdge({...registration,customer:{...raw(),notes:"x".repeat(20000)}})).status,413);
  assert.equal((await sendEdge({...registration,registration_date:"2026-02-30"})).status,400);
  assert.equal(authCount,0);
  anonymous=true;assert.equal((await sendEdge(northList)).status,401);anonymous=false;
  edgeActor=staff;
  assert.equal((await request(northList)).status,403); // Reports disabled, direct registration still enabled.
  for(const [query,applications] of [[northList,[{id:"1",label:"North Approved"}]],[southList,[{id:"2",label:"South Approved"}]]]){
    const res=await sendEdge(query);assert.equal(res.status,200);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"),approvedOrigin);
    assert.equal(res.headers.get("Cache-Control"),"private, no-store");
    assert.deepEqual(await res.json(),{success:true,company_id:query.company_id,applications});
  }
  actorId=manager;assert.equal((await sendEdge(northList)).status,403);
  actorId=peer;assert.equal((await sendEdge(southList)).status,403);
  await q("insert into public.employee_task_settings values ($1,$2,'customer_registration_enabled','false',$3,now())",[north,peer,today]);
  assert.equal((await sendEdge(northList)).status,403);
  assert.equal((await sendEdge(registration)).status,403);
  actorId=staff;
  assert.equal((await sendEdge({...registration,customer:raw(2)})).status,403);
  const registered=await sendEdge(registration);assert.equal(registered.status,201);
  const directReceipt=await registered.json();
  assert.deepEqual(directReceipt,{success:true,customer_id:directReceipt.customer_id,company_id:north,
    registration_date:today,request_id:directKey,replayed:false});
  const replayed=await sendEdge(registration);assert.equal(replayed.status,200);
  assert.deepEqual(await replayed.json(),{...directReceipt,replayed:true});
  assert.equal((await sendEdge({...registration,customer:{...raw(),notes:"changed"}})).status,409);
  assert.deepEqual(await totals(),{reports:3,customers:7,apps:7});
  console.log("Direct customer Edge: catalog independent of report settings, verified actor, scoped receipts and no contact echo.");
}finally{await db.close();}
