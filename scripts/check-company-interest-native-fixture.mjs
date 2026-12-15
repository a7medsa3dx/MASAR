/** Confirm the two-company interest journey without contacting any real organization. */
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {buildCompanyInterestSubmit} from "../supabase/functions/company-interest-submit/handler.mjs";
import {buildCompanyInterestInbox} from "../supabase/functions/company-interest-inbox/handler.mjs";
import {buildCompanyInterestSharedCv} from "../supabase/functions/company-interest-shared-cv/handler.mjs";

export async function prepareCompanyInterest(db){
  await db.query("alter table public.companies add column slug text unique");
  for(const name of ["public_company_directory","company_interest_submit","company_interest_cv_consent",
    "company_interest_inbox","company_interest_shared_cv_read"]){
    await db.query(await readFile(new URL("../supabase/drafts/20261212_"+name+".sql.draft",import.meta.url),"utf8"));
  }
}

export async function checkCompanyInterest({db,session,fixtureOwner,appOrigin,options,client,cv,call,fields}){
  const applicant=session.user.id, north=randomUUID(), south=randomUUID();
  const owners=await Promise.all([fixtureOwner("north"),fixtureOwner("south")]);
  await db.query("insert into public.companies(id,status,slug) values($1,'active','interest-north'),($2,'active','interest-south')",[north,south]);
  for(const [i,company] of [north,south].entries()){
    await db.query("insert into private.company_public_pages(company_id,name,summary,published) values($1,$2,'Fixture public page',true)",[company,"Fixture "+i]);
    await db.query("insert into public.profiles(id,username,role,active,account_status) values($1,$2,'manager',true,'active')",
      [owners[i].user.id,"fixture-interest-owner-"+i]);
    await db.query("insert into public.company_memberships(company_id,user_id,role,status,joined_at) values($1,$2,'owner','active',now())",
      [company,owners[i].user.id]);
  }
  const setup={enabled:()=>true,origin:appOrigin,getAuth:()=>options.getAuthClient().auth,getService:()=>client};
  const submit=buildCompanyInterestSubmit({...setup,cvEnabled:()=>true}),inbox=buildCompanyInterestInbox(setup);
  const share=buildCompanyInterestSharedCv(setup);
  const as=async(actor,fn,body)=>{
    const r=await fn(new Request(appOrigin+"/fixture/interest",{method:"POST",headers:{
      "Content-Type":"application/json",Origin:appOrigin,Authorization:"Bearer "+actor.access_token,
    },body:JSON.stringify(body)}));
    return [r.status,await r.json()];
  };
  const shared={title:fields.title,skills:fields.skills};
  const request={slug:"interest-north",message:"Interested in operations",reviewed_cv:shared};
  const [status,receipt]=await as(session,submit,request);
  assert.equal(status,200,JSON.stringify(receipt));
  assert.deepEqual(await as(session,submit,request),[200,receipt]);
  assert.equal((await as(session,submit,{slug:"interest-south",message:"Stale review",reviewed_cv:{title:"Old title"}}))[0],412);
  const [otherStatus,otherReceipt]=await as(session,submit,{slug:"interest-south",message:"Message alone"});
  assert.equal(otherStatus,200);
  const replace={action:"save",fields:{...fields,title:"Updated after consent"},public_fields:[],image_public:false};
  assert.equal((await call(cv,replace))[0],200);
  assert.deepEqual(await as(session,submit,request),[200,receipt]);
  assert.equal((await as(session,submit,{...request,reviewed_cv:{title:replace.fields.title}}))[0],409);
  const [inboxStatus,list]=await as(owners[0],inbox,{company_id:north,before:null});
  assert.equal(inboxStatus,200);
  assert.deepEqual(list.entries.map(({request_id,message,...rest})=>[request_id,message,Object.keys(rest)]),
    [[receipt.request_id,request.message,["created_at"]]]);
  const [otherInboxStatus,otherList]=await as(owners[1],inbox,{company_id:south,before:null});
  assert.equal(otherInboxStatus,200);
  assert.deepEqual(otherList.entries.map(row=>row.request_id),[otherReceipt.request_id]);
  const check={company_id:north,request_id:receipt.request_id};
  assert.deepEqual(await as(owners[0],share,check),[200,{...check,fields:shared}]);
  assert.equal((await as(owners[1],inbox,{company_id:north,before:null}))[0],403);
  assert.equal((await as(owners[1],share,check))[0],403);
  assert.equal((await as(session,share,check))[0],403);
  const otherCheck={company_id:south,request_id:otherReceipt.request_id};
  assert.deepEqual(await as(owners[1],share,otherCheck),[200,{...otherCheck,fields:{}}]);
  assert.deepEqual((await db.query("select company_id from public.company_memberships where user_id=$1",[applicant])).rows,[]);
  assert.equal((await db.query("select count(*)::int as n from private.company_interest_requests")).rows[0].n,2);
  assert.equal((await call(cv,{...replace,fields}))[0],200); // Leave the original CV for the invitation rehearsal.
  console.log("Real Auth, PostgREST and interest handlers: message-only or consented snapshot, exact replay, separate two-company inboxes, and no membership.");
  return {north,south,owners};
}
