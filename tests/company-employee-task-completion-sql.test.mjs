import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyEmployeeTaskCompletion} from "../supabase/functions/company-employee-task-completion/handler.mjs";

const modulePath=process.env.TEAMHUB_PGLITE_MODULE;
test("existing private employee task completion is scoped, revision checked, and retry safe",
  {skip:!modulePath&&"Set TEAMHUB_PGLITE_MODULE to the isolated PostgreSQL package"},async()=>{
  const {PGlite}=await import(pathToFileURL(modulePath)),db=new PGlite();
  const [north,south,worker,peer,owner,task,otherTask,note]=Array.from({length:8},(_,i)=>
    "00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
  const origin="http://127.0.0.1:8000",stamp="2026-12-11T11:12:13.123456Z";
  const rpc="select public.complete_company_employee_task($1,$2,$3,$4) as receipt";
  let enabled=false;
  const handler=buildCompanyEmployeeTaskCompletion({origin,enabled:()=>enabled,
    getAuth:()=>({getUser:async token=>({data:{user:{id:token,is_anonymous:false,email_confirmed_at:stamp}}})}),
    getService:()=>({rpc:async(name,args)=>{
      assert.equal(name,"complete_company_employee_task");
      await db.exec("set role service_role");
      try {const r=await db.query(rpc,[args.p_actor,args.p_company,args.p_task,args.p_expected_updated_at]);return {data:r.rows[0].receipt};}
      catch(error){return {error:{code:error.code}};}
      finally{await db.exec("reset role");}
    }}),
  });
  const call=async(change={},actor=worker)=>{
    const response=await handler(new Request(origin+"/fixture/task",{method:"POST",headers:{Origin:origin,Authorization:"Bearer "+actor},
      body:JSON.stringify({company_id:north,task_id:task,expected_updated_at:stamp,...change})}));
    return [response.status,await response.json()];
  };
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create table public.companies(id uuid primary key,status text);
      create table public.profiles(id uuid primary key,active boolean,account_status text);
      create table public.company_memberships(company_id uuid,user_id uuid,role text,status text);
      create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
      create table public.employee_daily_notes(id uuid primary key,company_id uuid,employee_id uuid,kind text,
        is_shared boolean,share_all boolean,share_scope text,is_completed boolean,created_at timestamptz,
        updated_at timestamptz,body text);`);
    await db.query("insert into public.companies values($1,'active'),($2,'active')",[north,south]);
    await db.query("insert into public.profiles values($1,true,'active'),($2,true,'active'),($3,true,'active')",[worker,peer,owner]);
    await db.query(`insert into public.company_memberships values
      ($1,$3,'member','active'),($2,$3,'member','active'),($1,$4,'member','active'),($1,$5,'owner','active')`,
      [north,south,worker,peer,owner]);
    await db.query("insert into public.company_enabled_modules values ($1,'tasks',true),($2,'tasks',true)",[north,south]);
    await db.query(`insert into public.employee_daily_notes values
      ($1,$4,$6,'task',false,false,'none',false,$7,null,'original'),
      ($2,$5,$6,'task',false,false,'none',false,$7,null,'second company'),
      ($3,$4,$6,'note',false,false,'none',false,$7,null,'note')`,[task,otherTask,note,north,south,worker,stamp]);
    await db.exec(await readFile(new URL("../supabase/drafts/20261213_company_employee_task_completion.sql.draft",import.meta.url),"utf8"));
    assert.equal((await call())[0],403);
    enabled=true;
    assert.equal((await call({expected_updated_at:"2026-12-11T11:12:13.123455Z"}))[0],409);
    assert.equal((await call({task_id:otherTask}))[0],403);
    assert.equal((await call({task_id:note}))[0],403);
    assert.equal((await call({},peer))[0],403);
    assert.equal((await call({},owner))[0],403);
    // A simulated schema hook changing another field must not silently commit.
    await db.exec(`create function public.fixture_touch_task() returns trigger language plpgsql as $$
      begin new.body:='Changed by fixture'; return new; end $$;
      create trigger fixture_touch_task before update on public.employee_daily_notes for each row execute function public.fixture_touch_task();`);
    assert.equal((await call())[0],409);
    assert.deepEqual((await db.query("select body,is_completed from public.employee_daily_notes where id=$1",[task])).rows,
      [{body:"original",is_completed:false}]);
    await db.exec("drop trigger fixture_touch_task on public.employee_daily_notes");
    const [status,done]=await call();
    assert.equal(status,200);
    assert.equal(done.task_id,task);
    assert.equal(done.company_id,north);
    assert.equal(done.completed,true);
    assert.deepEqual(await call(),[200,done]);
    assert.deepEqual((await db.query("select body,is_completed from public.employee_daily_notes order by id")).rows,
      [{body:"original",is_completed:true},{body:"second company",is_completed:false},{body:"note",is_completed:false}]);
    await db.query("update public.company_enabled_modules set enabled=false where company_id=$1",[north]);
    assert.equal((await call())[0],403);
    await db.exec("set role authenticated");
    await assert.rejects(db.query(rpc,[worker,north,task,stamp]),{code:"42501"});
  }finally{await db.close();}
});
