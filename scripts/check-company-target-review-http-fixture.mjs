/** Real fixture Auth + user SDK + PostgREST; no target writer or production connection. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {buildCompanyMonthlyTargetSave} from "../supabase/functions/company-monthly-target-save/handler.mjs";
import {buildCompanyMonthlyTargetReview} from "../supabase/functions/company-monthly-target-review/handler.mjs";
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");

export async function prepareCompanyTargetReviewHttp(db){
  await db.query(`alter table public.company_memberships add column display_name text;
    create table public.monthly_company_targets(company_id uuid,month_start date,
    target_amount numeric not null,primary key(company_id,month_start));
    create table public.monthly_employee_targets(company_id uuid,employee_id uuid,month_start date,
      target_amount numeric not null,primary key(company_id,employee_id,month_start));`);
  const sql=await draft("20261206_tenant_aware_views");
  const helper=sql.slice(sql.indexOf("create or replace function public.get_company_employee_task_setting"),
    sql.indexOf("create or replace view public.monthly_employee_sales_performance"));
  assert.match(helper,/create or replace function public.get_company_employee_task_setting/);
  await db.query(helper);
  for(const name of ["20261211_company_monthly_target_mutations","20261213_reviewed_company_monthly_target",
    "20261213_company_monthly_target_review_gateway","20261213_company_target_review_members","20261213_company_target_review_members_gateway","20261213_company_monthly_target_save_gateway"])await db.query(await draft(name));
  const signature="public.read_reviewed_company_monthly_target(uuid,date,uuid)";
  const picker="public.list_reviewed_company_target_members(uuid,date,uuid)";
  const saver="public.save_reviewed_company_target(uuid,date,uuid,text,text,boolean)";
  for(const role of ["anon","authenticated","service_role"])
    for(const fn of [signature,picker,saver,"private.save_reviewed_company_monthly_target(uuid,date,uuid,numeric,numeric)"])
      assert.equal((await db.query("select has_function_privilege($1,$2,'execute') as allowed",[role,fn])).rows[0].allowed,false);
  for(const role of ["anon","authenticated","service_role"]){
    assert.equal((await db.query("select has_table_privilege($1,'private.company_target_change_audit','select,insert,update,delete') as allowed",[role])).rows[0].allowed,false);
  }
  await db.query(`grant execute on function ${signature},${picker},${saver} to authenticated`); // Disposable fixture only.
}

export async function checkCompanyTargetReviewHttp({db,north,south,owners,session,appOrigin,options,createUserClient}){
  const testMonth="2027-01-01",employee=owners[1].user.id;
  const body={company_id:north,month:testMonth};
  await db.query("insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by) values($1,'targets',true,$2)",[north,owners[0].user.id]);
  await db.query("insert into public.monthly_company_targets values($1,$2,999999999999.99),($3,$2,200.25)",[north,testMonth,south]);
  await db.query("insert into public.company_memberships(company_id,user_id,role,status,joined_at,display_name) values($1,$2,'member','active',now(),'Fixture target staff')",[north,employee]);
  await db.query("insert into public.monthly_employee_targets values($1,$2,$3,123.45)",[north,employee,testMonth]);
  let enabled=true,membersEnabled=false;
  const handler=buildCompanyMonthlyTargetReview({origin:appOrigin,enabled:()=>enabled,membersEnabled:()=>membersEnabled,
    getAuth:()=>options.getAuthClient().auth,getUserClient:access_token=>createUserClient({access_token})});
  const call=async(actor,wanted=body)=> {
    const response=await handler(new Request(appOrigin+"/fixture/targets",{method:"POST",
      headers:{Origin:appOrigin,...(actor?{Authorization:"Bearer "+actor.access_token}:{})},
      body:JSON.stringify(wanted)}));
    return [response.status,await response.json()];
  };
  try{
    const list={...body,action:"list_members",after:null};
    assert.equal((await call(owners[0],list))[0],403);
    membersEnabled=true;
    assert.deepEqual(await call(owners[0],list),[200,{...body,after:null,state:"ready",
      members:[{id:employee,label:"Fixture target staff"}],next_after:null}]);
    assert.deepEqual(await call(owners[0],{...list,after:employee}),[200,{...body,after:employee,state:"ready",members:[],next_after:null}]);
    assert.equal((await call(owners[1],list))[0],403);
    assert.equal((await call(owners[0],{...list,company_id:south}))[0],403);
    assert.equal((await call(null,list))[0],401);
    assert.equal((await call(owners[0],{...list,employee_id:employee}))[0],400);
    assert.deepEqual(await call(owners[0]),[200,{...body,employee_id:null,state:"ready",amount:"999999999999.99"}]);
    assert.deepEqual(await call(owners[0],{...body,employee_id:employee}),[200,{...body,employee_id:employee,state:"ready",amount:"123.45"}]);
    assert.deepEqual(await call(owners[0],{...body,month:"2027-02-01"}),[200,{...body,month:"2027-02-01",employee_id:null,state:"unset",amount:null}]);
    assert.equal((await call(owners[1]))[0],403); // Member in North, owner elsewhere.
    assert.equal((await call(owners[0],{...body,company_id:south}))[0],403);
    assert.equal((await call(session))[0],403);
    assert.equal((await call(null))[0],401);
    assert.equal((await call(owners[0],{...body,amount:"500.00"}))[0],400);
    await db.query("insert into private.company_commission_periods(company_id,month_start,closed_by,report_rows) values($1,$2,$3,'[]')",
      [north,testMonth,owners[0].user.id]);
    assert.deepEqual(await call(owners[0]),[200,{...body,employee_id:null,state:"closed",amount:null}]);
    assert.deepEqual(await call(owners[0],list),[200,{...body,after:null,state:"closed",members:[],next_after:null}]);
    await db.query("delete from private.company_commission_periods where company_id=$1 and month_start=$2",[north,testMonth]);
    enabled=false;
    assert.equal((await call(owners[0]))[0],403);
    assert.deepEqual((await db.query("select target_amount::text as amount from public.monthly_company_targets order by target_amount")).rows,
      [{amount:"200.25"},{amount:"999999999999.99"}]);
    let saveEnabled=false;
    const save=buildCompanyMonthlyTargetSave({origin:appOrigin,enabled:()=>saveEnabled,
      getAuth:()=>options.getAuthClient().auth,getUserClient:access_token=>createUserClient({access_token})});
    const submit=async(actor,wanted)=> {
      const response=await save(new Request(appOrigin+"/fixture/target-save",{method:"POST",
        headers:{Origin:appOrigin,...(actor?{Authorization:"Bearer "+actor.access_token}:{})},
        body:JSON.stringify(wanted)}));
      return [response.status,await response.json()];
    };
    const saveMonth="2027-03-01",newTarget={company_id:north,month:saveMonth,employee_id:null,
      expected_amount:null,proposed_amount:"8000.01",confirmed:true};
    assert.equal((await submit(owners[0],newTarget))[0],403);
    saveEnabled=true;
    assert.equal((await submit(null,newTarget))[0],401);
    assert.equal((await submit(owners[1],newTarget))[0],403);
    assert.equal((await submit(owners[0],{...newTarget,company_id:south}))[0],403);
    assert.equal((await submit(owners[0],{...newTarget,confirmed:false}))[0],400);
    assert.equal((await submit(owners[0],{...newTarget,proposed_amount:8000.01}))[0],400);
    assert.deepEqual(await submit(owners[0],newTarget),[200,{company_id:north,month:saveMonth,
      employee_id:null,amount:"8000.01",changed:true}]);
    assert.equal((await submit(owners[0],newTarget))[0],409);
    assert.deepEqual(await submit(owners[0],{...newTarget,expected_amount:"8000.01"}),
      [200,{company_id:north,month:saveMonth,employee_id:null,amount:"8000.01",changed:false}]);
    const updates=await Promise.all(["8000.02","8000.03"].map(proposed_amount=>
      submit(owners[0],{...newTarget,expected_amount:"8000.01",proposed_amount})));
    assert.deepEqual(updates.map(([status])=>status).sort(),[200,409]);
    const [accepted]=updates.filter(([status])=>status===200);
    const newEmployee={...newTarget,month:testMonth,employee_id:employee,expected_amount:"123.45",proposed_amount:"124.46"};
    assert.deepEqual(await submit(owners[0],newEmployee),[200,{company_id:north,month:testMonth,
      employee_id:employee,amount:"124.46",changed:true}]);
    await db.query("insert into private.company_commission_periods(company_id,month_start,closed_by,report_rows) values($1,$2,$3,'[]')",
      [north,saveMonth,owners[0].user.id]);
    assert.equal((await submit(owners[0],{...newTarget,expected_amount:accepted[1].amount}))[0],409);
    await db.query("delete from private.company_commission_periods where company_id=$1 and month_start=$2",[north,saveMonth]);
    assert.deepEqual((await db.query("select target_amount::text as amount from public.monthly_company_targets where company_id=$1 and month_start=$2",
      [north,saveMonth])).rows,[{amount:accepted[1].amount}]);
    const projectedAudit=()=>db.query(`select company_id,employee_id,month_start::text as month,changed_by,
      previous_amount::text as previous,new_amount::text as new from private.company_target_change_audit
      order by changed_at,id`).then(res=>res.rows);
    const entries=await projectedAudit();
    assert.deepEqual(entries,[
      {company_id:north,employee_id:null,month:saveMonth,changed_by:owners[0].user.id,previous:null,new:"8000.01"},
      {company_id:north,employee_id:null,month:saveMonth,changed_by:owners[0].user.id,previous:"8000.01",new:accepted[1].amount},
      {company_id:north,employee_id:employee,month:testMonth,changed_by:owners[0].user.id,previous:"123.45",new:"124.46"},
    ]);
    for(const stmt of ["update private.company_target_change_audit set new_amount=1",
      "delete from private.company_target_change_audit","truncate table private.company_target_change_audit"])
      await assert.rejects(db.query(stmt),{code:"42501"});
    await db.query(`create function private.reject_test_target_audit() returns trigger language plpgsql as $$
      begin raise exception 'fixture audit failure'; end; $$;
      create trigger reject_fixture_audit before insert on private.company_target_change_audit
        for each row execute function private.reject_test_target_audit();`);
    try{
      assert.equal((await submit(owners[0],{...newTarget,expected_amount:accepted[1].amount,proposed_amount:"9090.09"}))[0],503);
      assert.deepEqual((await db.query("select target_amount::text as amount from public.monthly_company_targets where company_id=$1 and month_start=$2",
        [north,saveMonth])).rows,[{amount:accepted[1].amount}]);
      assert.deepEqual(await projectedAudit(),entries);
    }finally{
      await db.query("drop trigger reject_fixture_audit on private.company_target_change_audit; drop function private.reject_test_target_audit()");
    }
    console.log("Private target audit: one entry per real change, no rewrite, no grants; audit failure rolls back the target.");
    console.log("Real local user bearer target save: one concurrent reviewed write, stale and closed denied, exact cents, and no cross-company changes.");
  }finally{
    await db.query("delete from public.company_memberships where company_id=$1 and user_id=$2",[north,employee]);
    await db.query("delete from public.company_enabled_modules where company_id=$1 and module_key='targets'",[north]);
  }
  console.log("Actual Auth bearer, SDK and PostgREST target review: decimal amount, exact company and staff, minimal employee picker and closed/missing states; no writes.");
}
