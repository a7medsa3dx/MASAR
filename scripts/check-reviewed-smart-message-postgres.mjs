import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,old,owner,other,employee,outside]=[1,2,3,4,5,6,7].map(id);
const db=await createFixtureClient();
const rows=(sql,args)=>db.query(sql,args).then(r=>r.rows);
const sql=await readFile(new URL("../supabase/drafts/20261213_reviewed_company_smart_message.sql.draft",import.meta.url),"utf8");
const gateway=await readFile(new URL("../supabase/drafts/20261213_reviewed_company_smart_message_gateway.sql.draft",import.meta.url),"utf8");
const settings={title:"Fixture title",body:"Fixture body",enabled:true,visual_style:"success",animation:"fade",
  message_size:"large",accent_color:"#119988",sound_enabled:false,sound_type:"soft"};
const save=async({actor=owner,company=north,target=employee,event="check_in",revision=null,data=settings}={})=>
  (await rows("select private.save_reviewed_company_smart_message($1,$2,$3,$4,$5,$6) as receipt",
    [actor,company,target,event,revision,data]))[0].receipt;
const read=async({actor=owner,company=north,target=employee,event="check_in"}={})=>
  (await rows("select public.read_reviewed_company_smart_message($1,$2,$3,$4) as receipt",
    [actor,company,target,event]))[0].receipt;

await db.connect();
try{
  await db.query(`create table public.companies(id uuid primary key,slug text,status text);
    create table public.profiles(id uuid primary key,active bool,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,primary key(company_id,user_id));
    create table public.company_enabled_modules(company_id uuid,module_key text,enabled bool,primary key(company_id,module_key));
    create table public.employee_smart_messages(id uuid primary key,company_id uuid not null,employee_id uuid not null,
      event_key text not null,enabled boolean not null,message_title text not null,message_body text not null,
      visual_style text not null,animation text not null,message_size text not null,accent_color text not null,
      sound_enabled boolean not null,sound_type text not null,created_at timestamptz not null,updated_at timestamptz not null,
      constraint fixture_legacy_writer_key unique(employee_id,event_key),
      unique(company_id,employee_id,event_key));
    alter table public.employee_smart_messages enable row level security;
    insert into public.companies values ('${north}','north-fixture','active'),('${south}','south-fixture','active'),('${old}','el-lithy-group','active');
    insert into public.profiles values ('${owner}',true,'active'),('${other}',true,'active'),('${employee}',true,'active'),('${outside}',true,'active');
    insert into public.company_memberships values
      ('${north}','${owner}','owner','active'),('${south}','${other}','admin','active'),
      ('${north}','${employee}','member','active'),('${south}','${employee}','member','active'),
      ('${south}','${outside}','member','active'),
      ('${old}','${owner}','owner','active'),('${old}','${employee}','member','active');
    insert into public.company_enabled_modules values
      ('${north}','attendance',true),('${south}','attendance',true),('${old}','attendance',true),
      ('${north}','targets',false);`);
  await db.query(sql);
  await db.query(gateway);
  for(const role of ["anon","authenticated","service_role"])
    for(const gatewaySignature of ["public.read_reviewed_company_smart_message(uuid,uuid,uuid,text)",
      "public.save_reviewed_company_smart_message(uuid,uuid,uuid,text,timestamptz,jsonb)"])
      assert.equal((await rows("select has_function_privilege($1,$2,'execute') as allowed",[role,gatewaySignature]))[0].allowed,false);
  assert.deepEqual(await read(),{company_id:north,employee_id:employee,event_key:"check_in",id:null,updated_at:null,settings:null});
  await assert.rejects(read({company:south}),{code:"42501"});
  await assert.rejects(read({target:outside}),{code:"42501"});
  await assert.rejects(read({event:"target_50"}),{code:"42501"});
  const signature="private.save_reviewed_company_smart_message(uuid,uuid,uuid,text,timestamptz,jsonb)";
  for(const role of ["anon","authenticated","service_role"])
    assert.equal((await rows("select has_function_privilege($1,$2,'execute') as allowed",[role,signature]))[0].allowed,false);
  await assert.rejects(save({company:old}),{code:"42501"});
  await assert.rejects(save({actor:employee}),{code:"42501"});
  await assert.rejects(save({company:south}),{code:"42501"});
  await assert.rejects(save({target:outside}),{code:"42501"});
  await assert.rejects(save({event:"target_50"}),{code:"42501"});
  const peer=await createFixtureClient();
  await peer.connect();
  try{
    const race=await Promise.allSettled([
      save({event:"break_start"}),
      peer.query("select private.save_reviewed_company_smart_message($1,$2,$3,$4,$5,$6)",
        [owner,north,employee,"break_start",null,settings]),
    ]);
    assert.equal(race.filter(x=>x.status==="fulfilled").length,1);
    assert.equal(race.find(x=>x.status==="rejected")?.reason?.code,"PT409");
    assert.equal((await rows("select count(*)::int as n from public.employee_smart_messages where event_key='break_start'"))[0].n,1);
    await db.query("delete from public.employee_smart_messages where event_key='break_start'"); // isolated test cleanup
  }finally{await peer.end();}
  await assert.rejects(save({data:{...settings,company_id:south}}),{code:"22023"});
  await assert.rejects(save({data:{...settings,enabled:"true"}}),{code:"22023"});
  const first=await save();
  assert.equal(first.company_id,north);
  assert.equal(first.changed,true);
  assert.deepEqual(Object.keys(first).sort(),["changed","company_id","employee_id","event_key","id","updated_at"]);
  await assert.rejects(save({actor:other,company:south}),{code:"PT409"}); // old key during coexistence
  await db.query("alter table public.employee_smart_messages drop constraint fixture_legacy_writer_key"); // synthetic completed cutover
  const otherSettings={...settings,body:"Different company"};
  const own=(await rows("select public.save_reviewed_company_smart_message($1,$2,$3,$4,$5,$6) as receipt",
    [other,south,employee,"check_in",null,otherSettings]))[0].receipt;
  assert.deepEqual((await read()).settings,settings);
  assert.deepEqual((await read({actor:other,company:south})).settings,otherSettings);
  assert.equal((await read()).updated_at,first.updated_at);
  assert.equal(own.company_id,south);
  assert.notEqual(own.id,first.id);
  await assert.rejects(save({data:{...settings,title:"No review"}}),{code:"PT409"});
  const noop=await save({revision:first.updated_at});
  assert.equal(noop.changed,false);
  assert.equal(noop.updated_at,first.updated_at);
  const edit=await save({revision:first.updated_at,data:{...settings,title:"Changed"}});
  assert.equal(edit.changed,true);
  await assert.rejects(save({revision:first.updated_at,data:{...settings,title:"Stale edit"}}),{code:"PT409"});
  assert.deepEqual(await rows("select company_id,message_title,message_body from public.employee_smart_messages order by company_id"),[
    {company_id:north,message_title:"Changed",message_body:"Fixture body"},
    {company_id:south,message_title:"Fixture title",message_body:"Different company"},
  ]);
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,employee]);
  await assert.rejects(save({revision:edit.updated_at}),{code:"42501"});
  await assert.rejects(read(),{code:"42501"});
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[north,employee]);
  await db.query(`create function public.fixture_smart_hook() returns trigger language plpgsql as $$ begin return new; end $$;
    create trigger fixture_smart_hook before update on public.employee_smart_messages
      for each row execute function public.fixture_smart_hook();`);
  await assert.rejects(save({revision:edit.updated_at}),{code:"PT409"});
  assert.equal((await rows("select count(*)::int as n from public.employee_smart_messages"))[0].n,2);
  await db.query("alter table public.employee_smart_messages drop constraint employee_smart_messages_company_id_employee_id_event_key_key");
  await db.query(`insert into public.employee_smart_messages select pg_catalog.gen_random_uuid(),company_id,employee_id,event_key,
      enabled,message_title,message_body,visual_style,animation,message_size,accent_color,sound_enabled,sound_type,created_at,updated_at
      from public.employee_smart_messages where company_id=$1`,[north]);
  await assert.rejects(read(),{code:"PT409"});
  console.log("Reviewed smart-message settings: exact company and membership, event module, optimistic revision, existing legacy conflict refused, independent company settings after fixture cutover, no grants or delivery.");
}finally{await db.end();}
