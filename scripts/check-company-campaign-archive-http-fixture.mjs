import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyCampaignArchive} from "../supabase/functions/company-campaign-archive/handler.mjs";

const [closed,open,other]=[501,502,503].map(n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"));

export async function prepareCampaignArchiveHttp(db,north,south){
  await db.query(`insert into public.ad_campaigns(id,company_id,title,status,starts_on,ends_on)
    values($1,$4,'Retained North campaign','closed','2025-06-01','2025-06-30'),
    ($2,$4,'Future North campaign','open','2025-06-01','2025-06-30'),
    ($3,$5,'Retained South campaign','closed','2025-06-01','2025-06-30')`,
    [closed,open,other,north,south]);
  for(const file of ["20261213_company_campaign_archive","20261213_company_campaign_archive_gateway"])
    await db.query(await readFile(new URL("../supabase/drafts/"+file+".sql.draft",import.meta.url),"utf8"));
  const fn="public.set_reviewed_company_campaign_archive(uuid,uuid,timestamptz,boolean,boolean)";
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await db.query("select has_function_privilege($1,$2,'execute') as ok",[role,fn])).rows[0].ok,false);
  await db.query("grant execute on function "+fn+" to authenticated"); // Disposable fixture only.
}

export async function checkCampaignArchiveHttp({db,restOrigin,authOrigin,sdkModule,north,south,sessions}){
  assert.ok([restOrigin,authOrigin].every(url=>url.startsWith("http://127.0.0.1:")));
  const {createClient}=await import(pathToFileURL(sdkModule));
  const auth=createClient(restOrigin,"fixture-anon-not-a-real-key",{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>{
    const req=new Request(input,init),u=new URL(req.url);
    assert.equal(u.origin,restOrigin);assert.equal(u.pathname,"/auth/v1/user");
    return fetch(new Request(authOrigin+"/user",req),{redirect:"error"});
  }}}).auth;
  const client=bearer=>createClient(restOrigin,"fixture-anon-not-a-real-key",{accessToken:async()=>bearer,global:{fetch:(input,init)=>{
    const req=new Request(input,init),u=new URL(req.url);
    assert.equal(u.origin,restOrigin);assert.equal(u.pathname,"/rest/v1/rpc/set_reviewed_company_campaign_archive");
    assert.equal(req.headers.get("authorization"),"Bearer "+bearer);
    return fetch(new Request(restOrigin+u.pathname.slice(8),req),{redirect:"error"});
  }}});
  let enabled=false;
  const handler=buildCompanyCampaignArchive({origin:restOrigin,enabled:()=>enabled,getAuth:()=>auth,getUserClient:client});
  const body={company_id:north,campaign_id:closed,action:"archive",expected_archived_at:null,confirmed:true};
  const call=(override={},index=2,origin=restOrigin)=>handler(new Request(restOrigin+"/campaign-archive",{
    method:"POST",headers:{Origin:origin,Authorization:"Bearer "+sessions[index].token,"Content-Type":"application/json"},
    body:JSON.stringify({...body,...override}),
  }));
  await db.query("insert into public.company_enabled_modules(company_id,module_key,enabled,changed_by) values($1,'campaigns',true,$3),($2,'campaigns',true,$4)",
    [north,south,sessions[2].userId,sessions[3].userId]);
  const seeded=await db.query(`insert into public.daily_reports(company_id,employee_id,report_date,campaign_id,campaign_title_snapshot)
    values($1,$2,'2025-06-25',$3,'Historical campaign title') returning id`,[north,sessions[0].userId,closed]);
  await db.query(`insert into public.employee_customers(id,company_id,employee_id,report_date,campaign_id,source_report_id,source_kind)
    values(gen_random_uuid(),$1,$2,'2025-06-25',$3,$4,'daily_report')`,[north,sessions[0].userId,closed,seeded.rows[0].id]);
  const history=async()=>[
    (await db.query("select to_jsonb(c)-'archived_at' as row from public.ad_campaigns c order by id")).rows,
    (await db.query("select * from public.daily_reports order by id")).rows,
    (await db.query("select * from public.employee_customers order by id")).rows
  ];
  const before=await history();
  assert.equal((await call()).status,403);
  enabled=true;
  assert.equal((await call({},2,"https://another-preview.invalid")).status,403);
  assert.equal((await call({},0)).status,403);
  assert.equal((await call({company_id:south,campaign_id:other})).status,403);
  assert.equal((await call({campaign_id:open})).status,409);
  assert.equal((await call({action:"restore",expected_archived_at:"2026-02-30T11:00:00.123456Z"})).status,400);
  assert.equal((await call({actor_id:sessions[3].userId})).status,400);
  const started=await call();
  assert.equal(started.status,200,await started.clone().text());
  const archived=await started.json();
  assert.deepEqual(Object.keys(archived).sort(),["company_id","campaign_id","status","archived_at"].sort());
  assert.equal(archived.company_id,north);assert.equal(archived.campaign_id,closed);
  assert.equal(archived.status,"closed");assert.ok(archived.archived_at);
  assert.equal((await call()).status,409);
  await db.query("update public.ad_campaigns set archived_at='2026-01-01T00:00:00.123456Z' where id=$1",[closed]);
  assert.equal((await call({action:"restore",expected_archived_at:"2026-01-01T00:00:00.123Z"})).status,409);
  const restored=await call({action:"restore",expected_archived_at:"2026-01-01T00:00:00.123456Z"});
  assert.equal(restored.status,200,await restored.clone().text());
  assert.deepEqual(await restored.json(),{...archived,archived_at:null});
  assert.deepEqual(await history(),before);
  console.log("Campaign archive through real local Auth, SDK and PostgREST: owner-only, same company and closed campaign, microsecond restore, history unchanged.");
}
