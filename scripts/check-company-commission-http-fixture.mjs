/** Actual Auth bearer + Supabase SDK + PostgREST for the staged finance settings contract. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {projectCommissionSummary} from "../platform/personal-company-commission-summary.mjs";
import {parseCommissionDraft} from "../platform/personal-company-commission-review.mjs";

const readRpc="read_company_commission_policy_summary",writeRpc="append_reviewed_company_commission_policy";
const readSignature="public."+readRpc+"(uuid,date)",writeSignature="public."+writeRpc+"(uuid,date,date,text,numeric,jsonb)";
export async function prepareCompanyCommissionHttp(db){
  await db.query(`create table public.employee_task_settings(id uuid,company_id uuid,employee_id uuid,setting_key text,
    setting_value jsonb,effective_from date,updated_at timestamptz);`);
  for(const name of ["20261212_company_enabled_modules","20261212_company_monthly_commissions",
    "20261213_company_commission_policy_summary","20261213_company_commission_policy_change"]){
    await db.query(await readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8"));
  }
  for(const signature of [readSignature,writeSignature]){
    assert.equal((await db.query("select has_function_privilege('authenticated',$1,'execute') as allowed",[signature])).rows[0].allowed,false);
    await db.query(`grant execute on function ${signature} to authenticated`); // Synthetic database only.
  }
}

export async function checkCompanyCommissionHttp({db,north,south,owners,session,createUserClient}){
  const northClient=createUserClient(owners[0]),southClient=createUserClient(owners[1]),applicant=createUserClient(session);
  await db.query(`insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by)
    values($1,'sales',true,$3),($1,'commissions',true,$3),($2,'sales',true,$4)`,
    [north,south,owners[0].user.id,owners[1].user.id]);
  const january="2027-01-01",february="2027-02-01",march="2027-03-01";
  const read=(client,company,month)=>client.rpc(readRpc,{p_company:company,p_month:month});
  const append=(client,company,month,previous,change)=>client.rpc(writeRpc,
    {p_company:company,p_month:month,p_expected_effective_month:previous,...change});
  const summary=async(client,company,month)=>{
    const r=await read(client,company,month);
    assert.equal(r.error,null,JSON.stringify(r.error));
    return projectCommissionSummary(r.data,company,month);
  };
  const first=await summary(northClient,north,january);
  assert.deepEqual(first,{flags:[true,false,true],policy:"unconfigured"});
  const flat=parseCommissionDraft("flat","1.25","");
  const saved=await append(northClient,north,january,null,flat);
  assert.equal(saved.error,null,JSON.stringify(saved.error));
  assert.deepEqual(saved.data,{company_id:north,effective_month:january,policy:"flat"});

  const current=await summary(northClient,north,february);
  assert.deepEqual(current,{flags:[true,false,true],policy:"flat",effectiveMonth:"2027-01",rate:1.25});
  const tiered=parseCommissionDraft("tiered","","70:1\n90:1.5");
  const updated=await append(northClient,north,february,current.effectiveMonth+"-01",tiered);
  assert.deepEqual(updated.data,{company_id:north,effective_month:february,policy:"tiered"});
  assert.deepEqual(await summary(northClient,north,february),{flags:[true,false,true],policy:"tiered",effectiveMonth:"2027-02",tiers:tiered.p_tiers});

  const stale=await append(northClient,north,march,january,flat);
  assert.equal(stale.status,409);
  assert.equal(stale.error?.code,"PT409");
  for(const client of [southClient,applicant]){
    assert.equal((await read(client,north,january)).status,403);
    assert.equal((await append(client,north,march,february,flat)).status,403);
  }
  assert.deepEqual(await summary(southClient,south,january),{flags:[true,false,false],policy:"disabled"});
  assert.equal((await append(southClient,south,january,null,flat)).status,403);
  assert.deepEqual((await db.query(`select company_id,effective_month::text as month,mode,changed_by
    from public.company_commission_policies order by effective_month`)).rows,[
    {company_id:north,month:january,mode:"flat",changed_by:owners[0].user.id},
    {company_id:north,month:february,mode:"tiered",changed_by:owners[0].user.id},
  ]);
  console.log("Actual Auth bearer/SDK and PostgREST: flat and tier versions saved and read back; stale, other company, applicant, and sales-only writes denied.");
}
