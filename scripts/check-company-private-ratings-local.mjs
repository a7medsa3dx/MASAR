/** Execute the exact private rating draft in a disposable two-company database. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(process.env.TEAMHUB_PGLITE_MODULE?
  pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href:"@electric-sql/pglite");
const db=new PGlite();
const ids=Array.from({length:12},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const [north,south,manager,employee,peer,southManager,leader,otherAdmin,request,southRequest,inactive,anotherRequest]=ids;
try{
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private; grant usage on schema private to authenticated;
    create table public.companies(id uuid primary key,status text);
    create table public.profiles(id uuid primary key,active boolean,account_status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,unique(company_id,user_id));
    insert into public.companies values ('${north}','active'),('${south}','active');
    insert into public.profiles values ('${manager}',true,'active'),('${employee}',true,'active'),('${peer}',true,'active'),
      ('${southManager}',true,'active'),('${leader}',true,'active'),('${otherAdmin}',true,'active'),('${inactive}',false,'active');
    insert into public.company_memberships values
      ('${north}','${manager}','manager','active'),('${north}','${employee}','member','active'),
      ('${north}','${leader}','team_leader','active'),('${north}','${peer}','member','active'),
      ('${north}','${otherAdmin}','admin','active'),('${north}','${inactive}','member','active'),
      ('${south}','${southManager}','owner','active'),('${south}','${employee}','member','active');
  `);
  await db.exec(await readFile(new URL("../supabase/drafts/20261211_company_private_employee_ratings.sql.draft",import.meta.url),"utf8"));
  async function as(role,sql,args=[]){
    await db.exec("set role "+role);
    try{return (await db.query(sql,args)).rows;}
    finally{await db.exec("reset role");}
  }
  const write="select * from public.create_company_private_employee_rating($1,$2,$3,$4,$5,$6)";
  const read="select * from public.list_company_private_employee_ratings($1,$2,$3)";
  const save=({by=manager,company=north,who=employee,key=request,score=4,feedback="  تجربة خاصة  "}={})=>
    as("service_role",write,[by,company,who,key,score,feedback]);
  const list=(actor,company=north,page=0)=>as("service_role",read,[actor,company,page]);
  for(const actor of [employee,leader,southManager])await assert.rejects(save({by:actor,who:peer}),{code:"42501"});
  await assert.rejects(save({company:south}),{code:"42501"});
  await assert.rejects(save({who:inactive}),{code:"42501"});
  await assert.rejects(save({score:6}),{code:"22023"});
  await assert.rejects(save({feedback:"م".repeat(1001)}),{code:"22023"});
  await assert.rejects(as("anon",read,[employee,north,0]),{code:"42501"});
  await assert.rejects(as("authenticated",write,[manager,north,employee,request,4,null]),{code:"42501"});
  await assert.rejects(as("authenticated","select * from private.company_employee_ratings"),{code:"42501"});

  const [a]=await save();
  assert.equal(a.company_id,north);assert.equal(a.feedback,"تجربة خاصة");
  assert.deepEqual(await save(),[a]); // exact retry does not create a second private rating
  await assert.rejects(save({score:2}),{code:"PT409"});
  await assert.rejects(save({who:peer}),{code:"PT409"});
  const [b]=await save({by:southManager,company:south,key:southRequest,score:2,feedback:null});
  assert.notEqual(a.id,b.id);
  assert.deepEqual(await list(employee),[{...a,relationship:"received"}]);
  assert.deepEqual(await list(employee,south),[{...b,relationship:"received"}]);
  assert.deepEqual(await list(manager),[{...a,relationship:"written"}]);
  assert.deepEqual(await list(otherAdmin),[]); // not a blanket company management read
  assert.deepEqual(await list(peer),[]);
  assert.deepEqual(await list(leader),[]);
  assert.deepEqual(await list(employee,north,1),[]);
  await assert.rejects(list(manager,south),{code:"42501"});
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,employee]);
  await assert.rejects(list(employee,north),{code:"42501"});
  await assert.rejects(save({key:anotherRequest}),{code:"42501"});
  assert.deepEqual(await list(employee,south),[{...b,relationship:"received"}]);
  await db.exec(`
    alter table public.profiles add column discoverable boolean not null default false,
      add column profile_visibility text not null default 'private';
    create table public.user_blocks(blocker_id uuid,blocked_id uuid,primary key(blocker_id,blocked_id));
  `);
  await db.exec(await readFile(new URL("../supabase/drafts/20261211_employee_rating_public_badge_policy.sql.draft",import.meta.url),"utf8"));
  const getPolicy=(who,company,role="service_role")=>as(role,"select public.get_company_rating_badge_permission($1,$2) as allowed",[who,company]);
  assert.deepEqual(await getPolicy(otherAdmin,north),[{allowed:false}]);
  assert.deepEqual(await getPolicy(southManager,south),[{allowed:false}]);
  for(const who of [manager,leader,employee,southManager])await assert.rejects(getPolicy(who,north),{code:"42501"});
  await assert.rejects(getPolicy(otherAdmin,north,"authenticated"),{code:"42501"});
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,otherAdmin]);
  await assert.rejects(getPolicy(otherAdmin,north),{code:"42501"});
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[north,otherAdmin]);
  const setPolicy=(who,company,allowed)=>as("service_role","select public.set_company_rating_badge_permission($1,$2,$3) as allowed",[who,company,allowed]);
  const share=(who,company,rating)=>as("service_role","select public.share_own_rating_badge($1,$2,$3) as shared",[who,company,rating]);
  const revoke=who=>as("service_role","select public.revoke_own_rating_badge($1) as revoked",[who]);
  const badge=(viewer,subject=employee)=>as("service_role","select public.get_shared_employee_rating_score($1,$2) as score",[viewer,subject]);
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[north,employee]);
  await db.query("update public.profiles set discoverable=true,profile_visibility='public' where id=$1",[employee]);
  assert.deepEqual(await badge(peer),[{score:null}]);
  await assert.rejects(share(employee,north,a.id),{code:"42501"});
  await assert.rejects(setPolicy(manager,north,true),{code:"42501"});
  await assert.rejects(setPolicy(southManager,north,true),{code:"42501"});
  await assert.rejects(as("authenticated","select public.get_shared_employee_rating_score($1,$2)",[peer,employee]),{code:"42501"});
  await assert.rejects(as("authenticated","select * from private.employee_rating_badge_consents"),{code:"42501"});
  assert.deepEqual(await setPolicy(otherAdmin,north,true),[{allowed:true}]);
  assert.deepEqual(await getPolicy(otherAdmin,north),[{allowed:true}]);
  assert.deepEqual(await getPolicy(southManager,south),[{allowed:false}]);
  assert.deepEqual(await badge(peer),[{score:null}]); // company permission is not employee consent
  await assert.rejects(share(manager,north,a.id),{code:"42501"});
  await assert.rejects(share(employee,north,b.id),{code:"42501"});
  assert.deepEqual(await share(employee,north,a.id),[{shared:true}]);
  assert.deepEqual(await badge(peer),[{score:4}]); // scalar: no company, note, reviewer, or private ID
  assert.deepEqual(await badge(inactive),[{score:null}]);
  await db.query("insert into public.user_blocks values ($1,$2)",[peer,employee]);
  assert.deepEqual(await badge(peer),[{score:null}]);
  await db.query("delete from public.user_blocks where blocker_id=$1 and blocked_id=$2",[peer,employee]);
  await db.query("insert into public.user_blocks values ($1,$2)",[employee,peer]);
  assert.deepEqual(await badge(peer),[{score:null}]);
  await db.query("delete from public.user_blocks where blocker_id=$1 and blocked_id=$2",[employee,peer]);

  await setPolicy(otherAdmin,north,false);await setPolicy(otherAdmin,north,true);
  assert.deepEqual(await badge(peer),[{score:null}]);
  await share(employee,north,a.id);
  await db.query("update public.profiles set profile_visibility='private' where id=$1",[employee]);
  await db.query("update public.profiles set profile_visibility='public' where id=$1",[employee]);
  assert.deepEqual(await badge(peer),[{score:null}]);
  await share(employee,north,a.id);
  await db.query("update public.company_memberships set status='suspended' where company_id=$1 and user_id=$2",[north,employee]);
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[north,employee]);
  assert.deepEqual(await badge(peer),[{score:null}]);
  await share(employee,north,a.id);
  await db.query("update public.companies set status='suspended' where id=$1",[north]);
  await db.query("update public.companies set status='active' where id=$1",[north]);
  assert.deepEqual(await badge(peer),[{score:null}]);
  await assert.rejects(share(employee,north,a.id),{code:"42501"});
  await setPolicy(otherAdmin,north,true);
  await share(employee,north,a.id);
  assert.deepEqual(await revoke(employee),[{revoked:true}]);
  assert.deepEqual(await badge(peer),[{score:null}]);
  assert.deepEqual(await list(employee),[{...a,relationship:"received"}]);
  console.log("Optional ratings badge: double opt-in, scalar score only, block rules, revocation persists after reactivation.");
  console.log("Company private ratings: exact reviewer/employee, two company memberships, suspended/role denies, idempotent create, no public path.");
}finally{await db.close();}
