import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createFixtureClient} from "./operational-postgres-fixture-client.mjs";

const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const stage=await draft("20261213_pre_cutover_legacy_writer_keys");
const cutover=await draft("20261206_tenant_unique_constraints");
const data=[
  {table:"employee_leave_settings",old:"employee_leave_settings_pkey",definition:"primary key (employee_id)",newKey:"employee_leave_settings_company_employee_stage_uidx",
    cols:["employee_id"],values:["'EMP1'"]},
  {table:"employee_smart_messages",old:"employee_smart_messages_employee_id_event_key_key",definition:"unique (employee_id,event_key)",newKey:"employee_smart_messages_company_employee_event_key",
    cols:["employee_id","event_key"],values:["'EMP1'","'break'"]},
  {table:"monthly_company_targets",old:"monthly_company_targets_month_start_key",definition:"unique (month_start)",newKey:"monthly_company_targets_company_month_key",
    cols:["month_start"],values:["date '2026-12-01'"]},
  {table:"monthly_employee_targets",old:"monthly_employee_targets_employee_id_month_start_key",definition:"unique (employee_id,month_start)",newKey:"monthly_employee_targets_company_employee_month_key",
    cols:["employee_id","month_start"],values:["'EMP1'","date '2026-12-01'"]},
];
const legacy="00000000-0000-4000-8000-000000000001",other="00000000-0000-4000-8000-000000000002";
const db=await createFixtureClient();
const rows=(sql,args)=>db.query(sql,args).then(r=>r.rows);
const rejectStage=async pattern=>{
  await assert.rejects(db.query(stage),pattern);
  await db.query("rollback");
};
const index=async value=>(await rows("select to_regclass($1)::text as name",["public."+value]))[0].name;
const write=(r,mode,payload,scope=legacy)=>{
  const scoped=mode==="scoped";
  const columns=scoped?["company_id",...r.cols]:r.cols;
  const values=scoped?["'"+scope+"'::uuid",...r.values]:r.values;
  return db.query(`insert into public.${r.table}(${columns.join(",")},value_int)
    values (${values.join(",")},$1)
    on conflict (${columns.join(",")}) do update set value_int=excluded.value_int`,[payload]);
};
await db.connect();
try {
  await db.query(`create table public.companies(id uuid primary key,name text,status text);
    insert into public.companies values ('${legacy}','Fixture Legacy','active'),('${other}','Fixture Other','active');
    create table public.company_settings(id bool primary key,company_name text);
    insert into public.company_settings values(true,'Fixture Legacy');
    create table public.company_memberships(company_id uuid,status text);`);
  for(const r of data){
    const defs=r.cols.map(c=>c+(c==="month_start"?" date":" text")+" not null").join(",");
    await db.query(`create table public.${r.table}(company_id uuid default '${legacy}' not null,${defs},
      value_int int not null, constraint ${r.old} ${r.definition})`);
    await write(r,"legacy",1);
  }
  const tail=data.at(-1);
  await db.query(`create unique index ${tail.newKey} on public.${tail.table}(month_start,employee_id,company_id)`);
  await rejectStage(/Staged writer key shape changed/);
  for(const r of data.slice(0,-1))assert.equal(await index(r.newKey),null);
  await db.query(`drop index public.${tail.newKey}`);
  await db.query("insert into public.company_memberships values($1,'active')",[other]);
  await rejectStage(/legacy-only/);
  await db.query("delete from public.company_memberships where company_id=$1",[other]);
  await db.query(stage);
  await db.query(stage);
  for(const r of data){
    assert.ok(await index(r.old));
    assert.ok(await index(r.newKey));
    await write(r,"legacy",2);
    await write(r,"scoped",3);
    assert.deepEqual(await rows(`select company_id,value_int from public.${r.table}`),[{company_id:legacy,value_int:3}]);
    await assert.rejects(write(r,"scoped",4,other),{code:"23505"});
  }

  // Rehearse exactly the four checked-in attachment blocks, not the other
  // destructive review-only phases. Production writers must migrate first.
  const fourHandoffs=data.map(r=>{
    const re=new RegExp("alter table public\\."+r.table+"\\s+drop constraint "+r.old+
      ";\\s*alter table public\\."+r.table+"\\s+add constraint [a-z_]+\\s+(?:unique|primary key) using index "+r.newKey+";","i");
    const hit=cutover.match(re);
    assert.ok(hit,"Expected the exact staged attachment for "+r.table);
    return hit[0];
  }).join("\n");
  await db.query("begin; "+fourHandoffs+"\ncommit;");
  for(const r of data){
    await assert.rejects(write(r,"legacy",5),{code:"42P10"}); // explicit cutover prerequisite
    await write(r,"scoped",6,other);
    assert.deepEqual(await rows(`select company_id,value_int from public.${r.table} order by company_id`),
      [{company_id:legacy,value_int:3},{company_id:other,value_int:6}]);
  }
  console.log("Pre-cutover writer keys: four legacy and scoped upserts coexist, wrong index rolls back, legacy global scope stays in place; four local-only attachments support separate company rows after old writers retire.");
}finally{await db.end();}
