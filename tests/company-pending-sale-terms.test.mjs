import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyPendingSaleTerms} from "../supabase/functions/company-pending-sale-terms/handler.mjs";
const modulePath=process.env.TEAMHUB_PGLITE_MODULE;
test("pending sale selection uses exact company, approved app and optional active type without a write",{
  skip:!modulePath&&"Set TEAMHUB_PGLITE_MODULE to the isolated PostgreSQL package",
},async()=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=new PGlite();
  const [north,south,employee,other,owner,northApp,southApp,northType,southType]=
    Array.from({length:9},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
  const origin="http://127.0.0.1:8000",draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
  const sql="select public.preview_company_pending_sale_terms($1,$2,$3,$4) as result";
  let enabled=false;
  const edge=buildCompanyPendingSaleTerms({enabled:()=>enabled,origin,
    getAuth:()=>({getUser:async token=>({data:{user:{id:token,is_anonymous:false,email_confirmed_at:"2026-12-13T00:00:00Z"}}})}),
    getService:()=>({rpc:async(name,args)=>{
      assert.equal(name,"preview_company_pending_sale_terms");
      await db.exec("set role service_role");
      try{return {data:(await db.query(sql,[args.p_actor,args.p_company,args.p_application,args.p_sale_type])).rows[0].result};}
      catch(error){return {error:{code:error.code}};}
      finally{await db.exec("reset role");}
    }}),
  });
  const call=async(body,actor=employee)=>{
    const response=await edge(new Request(origin+"/fixture/terms",{method:"POST",headers:{
      Origin:origin,Authorization:"Bearer "+actor},body:JSON.stringify(body)}));
    return [response.status,await response.json()];
  };
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema private;create schema auth;
      create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
      create function auth.jwt() returns jsonb language sql as $$ select '{}'::jsonb $$;
      create table public.companies(id uuid primary key,status text);
      create table public.profiles(id uuid primary key,active boolean,account_status text);
      create table public.company_memberships(company_id uuid,user_id uuid,role text,status text);
      create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
      create table public.application_types(id uuid primary key,name text,active boolean);
      create table public.employee_sale_requests(id uuid);
      create table public.sales_transactions(id int primary key,company_id uuid,sale_type text,amount numeric);`);
    await db.query("insert into public.companies values ($1,'active'),($2,'active')",[north,south]);
    await db.query("insert into public.profiles values ($1,true,'active'),($2,true,'active'),($3,true,'active')",[employee,other,owner]);
    await db.query(`insert into public.company_memberships values
      ($1,$3,'member','active'),($2,$4,'member','active'),($1,$5,'owner','active')`,[north,south,employee,other,owner]);
    await db.query("insert into public.company_enabled_modules values($1,'sales',true),($2,'sales',true)",[north,south]);
    await db.query("insert into public.application_types values($1,'North App',true),($2,'South App',true)",[northApp,southApp]);
    await db.exec(await draft("20261211_company_sale_pending_catalog"));
    await db.exec(await draft("20261213_company_sale_type_identity"));
    await db.exec(await draft("20261213_company_pending_sale_terms"));
    // Reuse the exact workspace role helper, and mirror only the module lookup table fixture.
    const roles=await draft("20261205_workspace_membership_rls");
    await db.exec(roles.slice(roles.indexOf("create or replace function private.has_company_role"),
      roles.indexOf("revoke all on function private.has_active_company_membership")));
    const modules=await draft("20261212_company_enabled_modules");
    await db.exec(modules.slice(modules.indexOf("create function private.company_module_enabled"),
      modules.indexOf("create function public.set_company_module")));
    await db.exec(await draft("20261213_company_employee_sale_categories"));
    const readTypes=async(actor,company)=>{
      await db.query("select set_config('fixture.actor',$1,false)",[actor]);
      await db.exec("set role authenticated");
      try{return (await db.query("select public.read_company_employee_sale_categories($1) as catalog",[company])).rows[0].catalog;}
      finally{await db.exec("reset role");}
    };
    await assert.rejects(readTypes(employee,north),{code:"42501"});
    await db.exec("grant execute on function public.read_company_employee_sale_categories(uuid) to authenticated");
    assert.deepEqual(await readTypes(employee,north),{company_id:north,categories:[]});
    await db.query("insert into private.company_sale_pending_application_allowlist values($1,$3,'North App'),($2,$4,'South App')",
      [north,south,northApp,southApp]);
    await db.query(`insert into private.company_sale_types(company_id,id,code,label)
      values($1,$2,'regular','Retail'),($3,$4,'regular','Direct')`,[north,northType,south,southType]);
    assert.deepEqual(await readTypes(employee,north),{company_id:north,categories:[{id:northType,label:"Retail"}]});
    assert.deepEqual(await readTypes(other,south),{company_id:south,categories:[{id:southType,label:"Direct"}]});
    await assert.rejects(readTypes(employee,south),{code:"42501"});
    await assert.rejects(readTypes(owner,north),{code:"42501"});
    const first={company_id:north,application_id:northApp,sale_type_id:null};
    assert.equal((await call(first))[0],403);
    enabled=true;
    assert.deepEqual(await call(first),[200,{company_id:north,application:{id:northApp,label:"North App"},sale_type:null}]);
    assert.deepEqual(await call({...first,sale_type_id:northType}),[200,{
      company_id:north,application:{id:northApp,label:"North App"},sale_type:{id:northType,label:"Retail"}}]);
    assert.deepEqual(await call({company_id:south,application_id:southApp,sale_type_id:southType},other),[200,{
      company_id:south,application:{id:southApp,label:"South App"},sale_type:{id:southType,label:"Direct"}}]);
    assert.equal((await call(first,owner))[0],403);
    assert.equal((await call({...first,application_id:southApp}))[0],403);
    assert.equal((await call({...first,sale_type_id:southType}))[0],403);
    assert.equal((await call({...first,amount:100}))[0],400);
    await db.query("update private.company_sale_types set active=false where id=$1",[northType]);
    assert.deepEqual(await readTypes(employee,north),{company_id:north,categories:[]});
    assert.equal((await call({...first,sale_type_id:northType}))[0],403);
    await db.query("update public.application_types set name='Renamed outside allowlist' where id=$1",[northApp]);
    assert.equal((await call(first))[0],403);
    await db.query("update public.company_enabled_modules set enabled=false where company_id=$1",[south]);
    await assert.rejects(readTypes(other,south),{code:"42501"});
    assert.equal((await call({company_id:south,application_id:southApp,sale_type_id:null},other))[0],403);
    assert.deepEqual((await db.query("select (select count(*)::int from public.employee_sale_requests) requests,(select count(*)::int from public.sales_transactions) sales")).rows,
      [{requests:0,sales:0}]);
    await db.exec("set role authenticated");
    await assert.rejects(db.query(sql,[employee,north,northApp,null]),{code:"42501"});
  }finally{await db.close();}
});
