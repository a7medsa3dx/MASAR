/** Exact checked-in SQL over fixture Storage metadata and synthetic users. No object transport. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {PGlite}=await import(process.env.TEAMHUB_PGLITE_MODULE?
  pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href:"@electric-sql/pglite");
const db=new PGlite(),id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [author,reader,other,post,otherPost,image,duplicate,blocked,outsider,suspended]=Array.from({length:10},(_,i)=>id(i+1));
const bucket="teamhub-profile-post-images",mime="image/png",size=321;
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
try{
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema private; create schema storage;
    grant usage on schema auth,private,storage to authenticated; grant usage on schema storage to anon;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
    create table public.profiles(id uuid primary key,username text,active boolean,account_status text);
    alter table public.profiles enable row level security;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,metadata jsonb,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    grant select,insert,update,delete on storage.objects to authenticated,anon;
    create policy fixture_legacy_permissive on storage.objects for all to authenticated,anon using (true) with check (true);
    insert into public.profiles values ('${author}','author',true,'active'),('${reader}','reader',true,'active'),
      ('${other}','other',true,'active'),('${blocked}','blocked',true,'active'),
      ('${outsider}','outsider',true,'active'),('${suspended}','paused',true,'suspended');
  `);
  await db.exec(await draft("20261207_global_discovery_privacy"));
  await db.exec(await draft("20261211_profile_text_posts_foundation"));
  const sql=await draft("20261211_profile_post_images_foundation");
  await assert.rejects(db.exec(sql),/Existing post image bucket differs/);
  await db.exec("rollback");
  // Fixture for a bucket that was created using the Storage API in staging.
  await db.exec(`insert into storage.buckets values ('${bucket}','${bucket}',false,5242880,array['image/jpeg','image/png','image/webp']::text[])`);
  await db.exec(sql);await db.exec(sql);
  const query=(sql,args=[])=>db.query(sql,args).then(r=>r.rows);
  async function as(role,sql,args=[],actor=null){
    await db.exec("set role "+role);
    try{
      if(actor)await db.query("select set_config('fixture.actor',$1,false)",[actor]);
      return await query(sql,args);
    }finally{await db.exec("reset role; reset fixture.actor");}
  }
  assert.deepEqual(await query("select public,file_size_limit,allowed_mime_types from storage.buckets where id=$1",[bucket]),
    [{public:false,file_size_limit:5242880,allowed_mime_types:["image/jpeg","image/png","image/webp"]}]);
  await query("update public.profiles set discoverable=true,profile_visibility='public' where id=$1",[author]);
  await query("insert into public.profile_text_posts(id,author_id,body) values ($1,$2,'Fixture post'),($3,$4,'Other fixture')",
    [post,author,otherPost,other]);
  const objectName=(who,target,key)=>who+"/"+target+"/"+key;
  const add=(path,type=mime,length=size)=>query("insert into storage.objects values ($1,$2,$3)",[bucket,path,{mimetype:type,size:length}]);
  const canonical=objectName(author,post,image);
  await add(canonical);
  await add(objectName(author,post,duplicate));
  await query("insert into storage.objects values ('unrelated','fixture','{}')");
  for(const role of ["authenticated","anon"]){
    assert.deepEqual(await as(role,"select name from storage.objects order by name"),[{name:"fixture"}]);
    await assert.rejects(as(role,"insert into storage.objects values ($1,'not-allowed','{}')",[bucket]),{code:"42501"});
    await assert.rejects(as(role,"update storage.objects set bucket_id=$1 where name='fixture'",[bucket]),{code:"42501"});
    assert.deepEqual(await as(role,"delete from storage.objects where bucket_id=$1 returning name",[bucket]),[]);
  }
  const attachSql="select public.attach_private_profile_post_image($1,$2,$3,$4,$5,$6) as image_id";
  const attach=(who=author,target=post,key=image,pos=1,type=mime,length=size)=>as("service_role",attachSql,[who,target,key,pos,type,length]);
  const listing=(viewer,target=post)=>as("service_role","select * from public.list_profile_post_images($1,$2)",[viewer,target]);
  const resolve=(viewer,target=post,key=image)=>as("service_role","select * from public.resolve_profile_post_image($1,$2,$3)",[viewer,target,key]);
  await assert.rejects(as("authenticated",attachSql,[author,post,image,1,mime,size]),{code:"42501"});
  await assert.rejects(as("authenticated","select * from private.profile_post_images"),{code:"42501"});
  await assert.rejects(as("authenticated","select * from public.list_profile_post_images($1,$2)",[author,post]),{code:"42501"});
  await assert.rejects(attach(other),{code:"42501"});
  await assert.rejects(attach(author,otherPost),{code:"42501"});
  await assert.rejects(attach(author,post,id(99)),{code:"22023"});
  await assert.rejects(attach(author,post,image,1,"image/svg+xml"),{code:"22023"});
  await assert.rejects(attach(author,post,image,1,mime,5242881),{code:"22023"});
  await assert.rejects(attach(author,post,image,1,mime,size+1),{code:"22023"});
  await assert.rejects(attach(author,post,image,5),{code:"22023"});
  const saved=[{image_id:image}];
  assert.deepEqual(await attach(),saved);
  assert.deepEqual(await attach(),saved);
  await assert.rejects(attach(author,post,duplicate,1),{code:"PT409"});
  assert.deepEqual(await listing(author),[{image_id:image,ordinal:1,mime_type:mime}]);
  assert.deepEqual(await resolve(author),[{object_name:canonical,mime_type:mime,byte_length:size}]);
  assert.deepEqual(await resolve(author,otherPost),[]);
  assert.deepEqual(await listing(reader),[]);assert.deepEqual(await resolve(reader),[]);
  for(const ordinal of [2,3,4]){
    const key=id(20+ordinal);
    await add(objectName(author,post,key));
    assert.deepEqual(await attach(author,post,key,ordinal),[{image_id:key}]);
  }
  assert.deepEqual((await listing(author)).map(row=>row.ordinal),[1,2,3,4]);
  // The data API methods must not project metadata for a missing/mismatched file.
  await query("delete from storage.objects where bucket_id=$1 and name=$2",[bucket,objectName(author,post,id(23))]);
  assert.deepEqual(await resolve(author,post,id(23)),[]);
  assert.deepEqual((await listing(author)).map(row=>row.ordinal),[1,2,4]);
  await query("update public.profile_text_posts set visibility='public' where id=$1",[post]);
  await assert.rejects(attach(author,post,duplicate,2),{code:"42501"});
  assert.equal((await listing(reader)).length,3);
  assert.equal((await resolve(reader)).length,1);
  assert.deepEqual(await listing(null),[]);
  assert.deepEqual(await resolve(suspended),[]);
  await query("insert into public.user_blocks(blocker_id,blocked_id) values ($1,$2),($3,$4) on conflict do nothing",[author,blocked,outsider,author]);
  for(const viewer of [blocked,outsider]){
    assert.deepEqual(await listing(viewer),[]);assert.deepEqual(await resolve(viewer),[]);
  }
  await query("update public.profiles set profile_visibility='private' where id=$1",[author]);
  assert.deepEqual(await resolve(reader),[]);
  assert.equal((await resolve(author)).length,1);
  await query("update public.profile_text_posts set removed_at=now() where id=$1",[post]);
  assert.deepEqual(await listing(author),[]);assert.deepEqual(await resolve(author),[]);
  await assert.rejects(attach(),{code:"42501"});
  await db.exec(await draft("20261211_profile_post_image_upload_reservations"));
  await db.exec(await draft("20261211_profile_post_image_upload_reservations"));
  const uploadPost=id(48),nextPost=id(49),thirdPost=id(50),otherUploadPost=id(51),request=id(52);
  for(const target of [uploadPost,nextPost,thirdPost,otherUploadPost]){
    await query("insert into public.profile_text_posts(id,author_id,body) values ($1,$2,'Reservation fixture')",
      [target,target===otherUploadPost?other:author]);
  }
  const digest="a".repeat(64),different="b".repeat(64);
  const reserveSql="select * from public.reserve_private_profile_post_image($1,$2,$3,$4,$5,$6,$7)";
  const finalizeSql="select public.finalize_private_profile_post_image($1,$2,$3,$4) as image_id";
  const reserve=({who=author,target=uploadPost,req=request,ordinal=1,type=mime,bytes=size,sha=digest}={})=>
    as("service_role",reserveSql,[who,target,req,ordinal,type,bytes,sha]);
  const finalize=(who=author,target=uploadPost,req=request,sha=digest)=>
    as("service_role",finalizeSql,[who,target,req,sha]);
  await assert.rejects(as("authenticated",reserveSql,[author,uploadPost,request,1,mime,size,digest]),{code:"42501"});
  await assert.rejects(as("authenticated",finalizeSql,[author,uploadPost,request,digest]),{code:"42501"});
  await assert.rejects(as("service_role","select * from private.profile_post_image_uploads"),{code:"42501"});
  await assert.rejects(as("authenticated","select * from private.profile_post_image_uploads"),{code:"42501"});
  await assert.rejects(attach(author,uploadPost),{code:"42501"}); // No pre-reservation RPC fallback.
  await assert.rejects(reserve({who:other}),{code:"42501"});
  await assert.rejects(reserve({target:otherUploadPost}),{code:"42501"});
  await assert.rejects(reserve({target:post}),{code:"42501"}); // Removed.
  await assert.rejects(reserve({sha:"bad"}),{code:"22023"});
  await assert.rejects(reserve({ordinal:5}),{code:"22023"});
  await assert.rejects(reserve({type:"image/svg+xml"}),{code:"22023"});
  await assert.rejects(reserve({bytes:5242881}),{code:"22023"});
  const first=await reserve(),generated=first[0].image_id;
  assert.match(generated,/^[0-9a-f-]{36}$/);
  assert.notEqual(generated,request);
  assert.deepEqual(first,[{image_id:generated,finalized:false}]);
  assert.deepEqual(await reserve(),first);
  for(const change of [{sha:different},{ordinal:2},{bytes:size+1},{type:"image/jpeg"},{req:id(55)}]){
    await assert.rejects(reserve(change),{code:"PT409"});
  }
  assert.deepEqual(await listing(author,uploadPost),[]);
  await assert.rejects(finalize(other),{code:"42501"});
  await assert.rejects(finalize(author,otherUploadPost),{code:"42501"});
  await assert.rejects(finalize(author,nextPost),{code:"42501"});
  await assert.rejects(finalize(),{code:"PT409"}); // Canonical object has not been written.
  const reservedObject=objectName(author,uploadPost,generated);
  await add(reservedObject,mime,size+1);
  await assert.rejects(finalize(),{code:"PT409"});
  await query("update storage.objects set metadata=$3 where bucket_id=$1 and name=$2",[bucket,reservedObject,{mimetype:mime,size}]);
  await assert.rejects(finalize(author,uploadPost,request,different),{code:"PT409"});
  assert.deepEqual(await listing(author,uploadPost),[]);

  await query("update profiles set account_status='suspended' where id=$1",[author]);
  await assert.rejects(finalize(),{code:"42501"});
  await query("update profiles set account_status='active' where id=$1",[author]);
  await query("update profile_text_posts set visibility='public' where id=$1",[uploadPost]);
  await assert.rejects(reserve(),{code:"42501"});
  await assert.rejects(finalize(),{code:"42501"});
  await query("update profile_text_posts set visibility='private' where id=$1",[uploadPost]);
  assert.deepEqual(await finalize(),[{image_id:generated}]);
  assert.deepEqual(await finalize(),[{image_id:generated}]);
  assert.deepEqual(await reserve(),[{image_id:generated,finalized:true}]);
  assert.deepEqual(await listing(author,uploadPost),[{image_id:generated,ordinal:1,mime_type:mime}]);
  assert.deepEqual(await listing(reader,uploadPost),[]);

  for(const ordinal of [2,3,4])await reserve({ordinal,req:id(60+ordinal)});
  for(const ordinal of [1,2,3,4])await reserve({target:nextPost,ordinal,req:id(70+ordinal)});
  await assert.rejects(reserve({target:thirdPost,req:id(80)}),{code:"PT429"});
  assert.deepEqual(await reserve(),[{image_id:generated,finalized:true}]); // Exact retry uses no new allocation.
  await query("update profile_text_posts set removed_at=now() where id=$1",[uploadPost]);
  await assert.rejects(finalize(),{code:"42501"});
  assert.deepEqual(await listing(author,uploadPost),[]);
  assert.equal((await query("select metadata from storage.objects where bucket_id=$1 and name=$2",[bucket,reservedObject])).length,1);
  await db.exec(`
    create function auth.jwt() returns jsonb language sql stable as
      $$ select nullif(current_setting('fixture.jwt',true),'')::jsonb $$;
  `);
  await db.exec(await draft("20261211_profile_post_reports"));
  const reportTarget=nextPost, reportSignature="public.report_visible_profile_post(uuid,text)";
  const reportSql="select public.report_visible_profile_post($1,$2)";
  async function report(who,target=reportTarget,reason="spam",claims={}){
    await query("select set_config('fixture.actor',$1,false),set_config('fixture.jwt',$2,false)",
      [who??"",JSON.stringify(claims)]);
    try{return await query(reportSql,[target,reason]);}
    finally{await db.exec("reset fixture.actor; reset fixture.jwt");}
  }
  for(const role of ["anon","authenticated","service_role"]){
    assert.deepEqual(await query("select has_function_privilege($1,$2,'EXECUTE') as allowed",[role,reportSignature]),[{allowed:false}]);
    assert.deepEqual(await query("select has_table_privilege($1,'private.profile_post_reports','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as allowed",[role]),[{allowed:false}]);
  }
  const history=()=>query("select post_id,reporter_id,reason from private.profile_post_reports");
  await assert.rejects(report(reader),{code:"42501"}); // Own-only post.
  await query("update profile_text_posts set visibility='public' where id=$1",[reportTarget]);
  await assert.rejects(report(reader),{code:"42501"}); // Author hides global profile.
  await query("update profiles set discoverable=true,profile_visibility='public' where id=$1",[author]);
  await assert.rejects(report(author),{code:"42501"});
  await assert.rejects(report(blocked),{code:"42501"});
  await assert.rejects(report(outsider),{code:"42501"});
  await assert.rejects(report(suspended),{code:"42501"});
  await assert.rejects(report(null),{code:"42501"});
  await assert.rejects(report(reader,reportTarget,"spam",{is_anonymous:true}),{code:"42501"});
  await assert.rejects(report(reader,reportTarget,"arbitrary text"),{code:"22023"});
  await assert.rejects(report(reader,id(99)),{code:"42501"});
  assert.deepEqual(await history(),[]);
  await report(reader);
  await report(reader,reportTarget,"other");
  assert.deepEqual(await history(),[{post_id:reportTarget,reporter_id:reader,reason:"spam"}]);
  await query("update profile_text_posts set visibility='private' where id=$1",[reportTarget]);
  await assert.rejects(report(reader),{code:"42501"}); // Retry does not reveal a now-private post.
  await query("update profile_text_posts set visibility='public',removed_at=now() where id=$1",[reportTarget]);
  await assert.rejects(report(other),{code:"42501"});
  await query("update profile_text_posts set removed_at=null where id=$1",[reportTarget]);
  await query("update profiles set account_status='suspended' where id=$1",[author]);
  await assert.rejects(report(other),{code:"42501"});
  assert.deepEqual(await history(),[{post_id:reportTarget,reporter_id:reader,reason:"spam"}]);
  console.log("Profile post reporting: current shared audience, both block directions, removal and suspension, deduplicated minimal report, no API privileges.");
  console.log("Image reservations: exact signed-in owner scope, immutable retry, slot/rate locks, digest-gated attach, no cleanup on ambiguity.");
  console.log("Profile post image fixtures: immutable private metadata, restrictive bucket access, bounded type/size, and matching parent audience.");
}finally{await db.close();}
