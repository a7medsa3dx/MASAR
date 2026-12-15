import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {buildCompanyEmployeeTaskCompletion} from "../supabase/functions/company-employee-task-completion/handler.mjs";

const stamp="2026-12-11T09:11:12.123456+00:00";
const [northTask,southTask,northNote]=[81,82,83].map(n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"));
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");

export async function prepareTaskCompletionFixture(db,{north,south,northEmployee,southEmployee,northOwner,southOwner}){
  // Only a disposable schema projection: this does not claim production DDL parity.
  await db.query(`create table public.employee_daily_notes (
    id uuid primary key, company_id uuid not null, employee_id uuid not null, kind text not null,
    is_shared boolean,share_all boolean,share_scope text,is_completed boolean,created_at timestamptz not null,
    updated_at timestamptz,body text not null);
    alter table public.employee_daily_notes enable row level security;
    grant select on public.employee_daily_notes to authenticated;
    create policy fixture_notebook_own_read on public.employee_daily_notes for select to authenticated
      using(employee_id=(select auth.uid()));`);
  const guards=await draft("20261206_operational_tenant_rls_guards");
  const policy=guards.match(/create policy tenant_guard_employee_daily_notes\b[\s\S]*?;/)?.[0];
  assert.ok(policy,"Repository notebook policy is unavailable");
  await db.query(policy);
  await db.query(`insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by,changed_at) values
    ($1,'tasks',true,$3,pg_catalog.statement_timestamp()),($2,'tasks',true,$4,pg_catalog.statement_timestamp())`,
    [north,south,northOwner,southOwner]);
  await db.query(`insert into public.employee_daily_notes values
    ($1,$4,$6,'task',false,false,'none',false,$8,null,'North task'),
    ($2,$5,$7,'task',false,false,'none',false,$8,null,'South task'),
    ($3,$4,$6,'note',false,false,'none',false,$8,null,'North note')`,
    [northTask,southTask,northNote,north,south,northEmployee,southEmployee,stamp]);
  await db.query(await draft("20261213_company_employee_task_completion"));
}

export async function checkEmployeeTaskWithRest({db,restOrigin,authOrigin,north,south,sessions,fixtureServiceToken}){
  const req=(url,options)=>fetch(url,{redirect:"error",signal:AbortSignal.timeout(2500),...options});
  const handler=buildCompanyEmployeeTaskCompletion({
    origin:restOrigin,enabled:()=>true,
    getAuth:()=>({getUser:async token=>{
      const r=await req(authOrigin+"/user",{headers:{Authorization:"Bearer "+token}});
      const data=await r.json();return r.ok?{data:{user:data}}:{error:data};
    }}),
    getService:()=>({rpc:async(name,args)=>{
      const r=await req(restOrigin+"/rpc/"+name,{method:"POST",headers:{
        Authorization:"Bearer "+fixtureServiceToken,"Content-Type":"application/json"},body:JSON.stringify(args)});
      const data=await r.json();return r.ok?{data}:{error:data};
    }}),
  });
  const own=async(i)=>{
    const result=await req(restOrigin+"/employee_daily_notes?select=id,is_completed,updated_at&order=id&kind=eq.task",
      {headers:{Authorization:"Bearer "+sessions[i].token}});
    assert.equal(result.status,200);
    return result.json();
  };
  const complete=(i,company,task,revision=stamp)=>handler(new Request(restOrigin+"/fixture/task",{
    method:"POST",headers:{Origin:restOrigin,Authorization:"Bearer "+sessions[i].token},
    body:JSON.stringify({company_id:company,task_id:task,expected_updated_at:revision}),
  }));
  assert.deepEqual(await own(0),[{id:northTask,is_completed:false,updated_at:null}]);
  assert.deepEqual(await own(1),[{id:southTask,is_completed:false,updated_at:null}]);
  assert.equal((await complete(0,north,northTask,"2026-12-11T09:11:12.123455+00:00")).status,409);
  assert.equal((await complete(0,north,northNote)).status,403);
  const response=await complete(0,north,northTask);
  assert.equal(response.status,200);
  const receipt=await response.json();
  assert.equal(receipt.completed,true);
  assert.equal(receipt.task_id,northTask);
  const retry=await complete(0,north,northTask);
  assert.equal(retry.status,200);
  assert.deepEqual(await retry.json(),receipt);
  assert.deepEqual(await own(0),[{id:northTask,is_completed:true,updated_at:receipt.updated_at}]);
  assert.deepEqual(await own(1),[{id:southTask,is_completed:false,updated_at:null}]);
  await db.query("update public.company_enabled_modules set enabled=false where company_id=$1 and module_key='tasks'",[south]);
  assert.equal((await complete(1,south,southTask)).status,403);
  assert.deepEqual(await own(1),[{id:southTask,is_completed:false,updated_at:null}]);
  assert.deepEqual((await db.query("select body,is_completed from public.employee_daily_notes where id=$1",[northNote])).rows,
    [{body:"North note",is_completed:false}]);
  console.log("Real Auth, PostgREST and task completion handler: exact retry, stale revision, and employee-scoped readback.");
}
