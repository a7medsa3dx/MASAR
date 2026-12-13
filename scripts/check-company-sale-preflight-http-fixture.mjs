/** Uses actual local Auth/SDK/PostgREST; no sale-request writer is present. */
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {buildCompanyPendingSaleTerms} from "../supabase/functions/company-pending-sale-terms/handler.mjs";
import {loadEmployeeSaleApplications} from "../platform/company-employee-sale-application-catalog.mjs";
import {loadEmployeeSaleCategories,loadEmployeeSaleTerms} from "../platform/company-employee-sale-terms-client.mjs";

export async function prepareSalePreflightHttp(db){
  await db.query(`create table public.application_types(id uuid primary key,name text,active boolean);
    create table public.employee_sale_requests(id uuid primary key);
    create table public.sales_transactions(id uuid primary key,company_id uuid,sale_type text,amount numeric);`);
  for(const name of ["20261211_company_sale_pending_catalog","20261213_company_sale_type_identity",
    "20261213_company_pending_sale_terms","20261213_company_employee_sale_categories"]){
    await db.query(await readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8"));
  }
  for(const signature of ["get_company_employee_sale_pending_catalog(uuid)","read_company_employee_sale_categories(uuid)"]){
    const args=["public."+signature];
    assert.equal((await db.query("select has_function_privilege('authenticated',$1,'execute') as allowed",args)).rows[0].allowed,false);
    await db.query(`grant execute on function public.${signature} to authenticated`);
  }
}

export async function checkSalePreflightHttp({db,north,south,session,appOrigin,options,client,createUserClient}){
  const employee=session.user.id,[appA,appB,typeA,typeB]=Array.from({length:4},()=>randomUUID());
  await db.query("insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by) values($1,'sales',true,$3),($2,'sales',true,$3)",
    [north,south,employee]);
  await db.query("insert into public.application_types values($1,'North App',true),($2,'South App',true)",[appA,appB]);
  await db.query("insert into private.company_sale_pending_application_allowlist values($1,$3,'North App'),($2,$4,'South App')",
    [north,south,appA,appB]);
  await db.query(`insert into private.company_sale_types(company_id,id,code,label)
    values($1,$2,'standard','Retail'),($3,$4,'standard','Direct')`,[north,typeA,south,typeB]);
  const userClient=createUserClient(session);
  const handler=buildCompanyPendingSaleTerms({enabled:()=>true,origin:appOrigin,
    getAuth:()=>options.getAuthClient().auth,getService:()=>client});
  const scope={companyId:north,employeeId:employee,isCurrent:()=>true};
  const sent=[];
  const supabase={auth:{getSession:async()=>({data:{session}})},rpc:userClient.rpc.bind(userClient),
    functions:{invoke:async(name,{headers,body})=>{
      assert.equal(name,"company-pending-sale-terms");
      const response=await handler(new Request(appOrigin+"/fixture/terms",{method:"POST",
        headers:{...headers,Origin:appOrigin,"Content-Type":"application/json"},body:JSON.stringify(body)}));
      sent.push(response.status);
      const data=await response.json();
      return response.ok?{data}:{error:data};
    }},
  };
  assert.deepEqual(await loadEmployeeSaleApplications({supabase,scope}),[{id:appA,label:"North App"}]);
  assert.deepEqual(await loadEmployeeSaleCategories({supabase,scope}),[{id:typeA,label:"Retail"}]);
  assert.deepEqual(await loadEmployeeSaleTerms({supabase,scope,applicationId:appA}),{label:"North App"});
  assert.deepEqual(await loadEmployeeSaleTerms({supabase,scope,applicationId:appA,saleTypeId:typeA}),
    {label:"North App",saleTypeLabel:"Retail"});
  await assert.rejects(loadEmployeeSaleApplications({supabase,scope:{...scope,companyId:south}}));
  await assert.rejects(loadEmployeeSaleCategories({supabase,scope:{...scope,companyId:south}}));
  await assert.rejects(loadEmployeeSaleTerms({supabase,scope,applicationId:appB}));
  await assert.rejects(loadEmployeeSaleTerms({supabase,scope,applicationId:appA,saleTypeId:typeB}));
  await db.query("update private.company_sale_types set active=false where company_id=$1 and id=$2",[north,typeA]);
  assert.deepEqual(await loadEmployeeSaleCategories({supabase,scope}),[]);
  await assert.rejects(loadEmployeeSaleTerms({supabase,scope,applicationId:appA,saleTypeId:typeA}));
  await db.query("update public.company_enabled_modules set enabled=false where company_id=$1 and module_key='sales'",[north]);
  await assert.rejects(loadEmployeeSaleApplications({supabase,scope}));
  await assert.rejects(loadEmployeeSaleCategories({supabase,scope}));
  await assert.rejects(loadEmployeeSaleTerms({supabase,scope,applicationId:appA}));
  assert.deepEqual(sent,[200,200,403,403,403,403]);
  assert.deepEqual((await db.query(`select (select count(*)::int from public.employee_sale_requests) requests,
    (select count(*)::int from public.sales_transactions) sales`)).rows,[{requests:0,sales:0}]);
  console.log("Real Auth and PostgREST sale preflight: scoped application and optional category; no requests or ledger rows written.");
}
