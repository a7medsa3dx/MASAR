import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyEmployeePrivateNote} from "../supabase/functions/company-employee-private-note/handler.mjs";

export async function preparePrivateNoteHttp(db){
  await db.query("alter table public.employee_daily_notes add column due_at timestamptz");
  for(const file of ["20261213_company_employee_private_note_create","20261213_company_employee_private_note_gateway"])
    await db.query(await readFile(new URL("../supabase/drafts/"+file+".sql.draft",import.meta.url),"utf8"));
  const fn="public.create_company_employee_private_note(uuid,uuid,text,text)";
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await db.query("select has_function_privilege($1,$2,'execute') as ok",[role,fn])).rows[0].ok,false);
  await db.query("grant execute on function "+fn+" to authenticated"); // Disposable fixture only.
}

export async function checkPrivateNoteHttp({db,restOrigin,authOrigin,sdkModule,north,south,sessions}){
  assert.ok([restOrigin,authOrigin].every(url=>url.startsWith("http://127.0.0.1:")));
  const {createClient}=await import(pathToFileURL(sdkModule));
  const auth=createClient(restOrigin,"fixture-anon-not-a-real-key",{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>{
    const req=new Request(input,init),u=new URL(req.url);
    assert.equal(u.origin,restOrigin);assert.equal(u.pathname,"/auth/v1/user");
    return fetch(new Request(authOrigin+"/user",req),{redirect:"error"});
  }}}).auth;
  const client=bearer=>createClient(restOrigin,"fixture-anon-not-a-real-key",{accessToken:async()=>bearer,global:{fetch:(input,init)=>{
    const req=new Request(input,init),u=new URL(req.url);
    assert.equal(u.origin,restOrigin);assert.equal(u.pathname,"/rest/v1/rpc/create_company_employee_private_note");
    assert.equal(req.headers.get("authorization"),"Bearer "+bearer);
    return fetch(new Request(restOrigin+u.pathname.slice(8),req),{redirect:"error"});
  }}});
  let enabled=false;
  const handler=buildCompanyEmployeePrivateNote({origin:restOrigin,enabled:()=>enabled,getAuth:()=>auth,getUserClient:client});
  const body={company_id:north,request_id:"00000000-0000-4000-8000-000000000519",title:"  عنوان شخصي  ",body:"  مذكرة اختبار خاصة 🦉  "};
  const call=(override={},index=0,origin=restOrigin)=>handler(new Request(restOrigin+"/private-note",{
    method:"POST",headers:{Origin:origin,Authorization:"Bearer "+sessions[index].token,"Content-Type":"application/json"},
    body:JSON.stringify({...body,...override}),
  }));
  assert.equal((await call()).status,403);
  enabled=true;
  assert.equal((await call({},0,"https://another-preview.invalid")).status,403);
  assert.equal((await call({},2)).status,403);
  assert.equal((await call({company_id:south})).status,403);
  assert.equal((await call({visibility:"public"})).status,400);
  assert.equal((await call({body:"\u0000"})).status,400);
  const receipt={company_id:north,note_id:body.request_id,visibility:"private"};
  for(const reply of await Promise.all([call(),call()])){
    assert.equal(reply.status,200,await reply.clone().text());
    assert.deepEqual(await reply.json(),receipt);
  }
  assert.equal((await call({body:"Changed contents"})).status,409);
  const read=async(index,resource)=>{
    const response=await fetch(restOrigin+"/"+resource+"?select=id,title,body&id=eq."+body.request_id,{
      headers:{Authorization:"Bearer "+sessions[index].token}
    });
    assert.equal(response.status,200,await response.clone().text());
    return response.json();
  };
  assert.deepEqual(await read(0,"employee_daily_notes"),[{id:body.request_id,title:body.title.trim(),body:body.body.trim()}]);
  assert.deepEqual(await read(2,"employee_daily_notes"),[]);
  assert.deepEqual(await read(2,"company_team_notes"),[]);
  assert.deepEqual(await read(1,"employee_daily_notes"),[]);
  await db.query("update public.company_memberships set status='inactive' where company_id=$1 and user_id=$2",[north,sessions[0].userId]);
  assert.equal((await call()).status,403);
  assert.deepEqual(await read(0,"employee_daily_notes"),[]);
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[north,sessions[0].userId]);
  console.log("Private note through actual local Auth, SDK, and PostgREST: exact Unicode repeat, same-company manager and other tenant blind, revoked author denied, no text in receipt.");
}
