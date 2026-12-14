/** Verify real profile-post SQL with synthetic global identities, entirely in memory. */
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

const {PGlite}=await import(process.env.TEAMHUB_PGLITE_MODULE ?
  pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href : "@electric-sql/pglite");
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const [author,reader,blocked,blocker,suspended,unlisted,privateProfile]=Array.from(
  {length:7},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const db=new PGlite();
try{
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema private;
    grant usage on schema auth,private to authenticated;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('fixture.actor',true),'')::uuid $$;
    create table public.profiles(id uuid primary key,username text,active boolean,account_status text);
    alter table public.profiles enable row level security;
    insert into public.profiles values
      ('${author}','author',true,'active'),('${reader}','reader',true,'active'),
      ('${blocked}','blocked',true,'active'),('${blocker}','blocker',true,'active'),
      ('${suspended}','suspended',true,'suspended'),('${unlisted}','unlisted',true,'active'),
      ('${privateProfile}','private-profile',true,'active');
  `);
  await db.exec(await draft("20261207_global_discovery_privacy"));
  await db.exec(await draft("20261211_profile_text_posts_foundation"));
  await db.exec(`
    update profiles set discoverable=true,profile_visibility='public' where id in ('${author}','${suspended}');
    update profiles set profile_visibility='public' where id='${unlisted}';
    update profiles set discoverable=true where id='${privateProfile}';
    insert into user_blocks(blocker_id,blocked_id) values ('${author}','${blocked}'),('${blocker}','${author}');
    insert into profile_text_posts(author_id,body) values ('${author}','Default private');
    insert into profile_text_posts(author_id,body,visibility) values
      ('${author}','Public text','public'),('${suspended}','Suspended account','public'),
      ('${unlisted}','Not discoverable','public'),('${privateProfile}','Private profile','public');
  `);
  async function as(actor,query,params=[],role="authenticated"){
    await db.exec("set role "+role);
    try{
      if(role==="authenticated") await db.query("select set_config('fixture.actor',$1,false)",[actor??""]);
      return (await db.query(query,params)).rows;
    }finally{await db.exec("reset role; reset fixture.actor");}
  }
  const list=actor=>as(actor,"select body,visibility from profile_text_posts order by body");
  assert.deepEqual(await list(author),[
    {body:"Default private",visibility:"private"},{body:"Public text",visibility:"public"}]);
  assert.deepEqual(await list(reader),[{body:"Public text",visibility:"public"}]);
  for(const person of [blocked,blocker,suspended,null]) assert.deepEqual(await list(person),[]);
  const publicPage=(viewer,target)=>as(viewer,"select body from profile_text_posts where author_id=$1 and visibility='public' order by created_at desc,id desc limit 21",[target]);
  assert.deepEqual(await publicPage(reader,author),[{body:"Public text"}]);
  for(const target of [unlisted,privateProfile,suspended,"00000000-0000-4000-8000-000000000099"]){
    assert.deepEqual(await publicPage(reader,target),[]);
  }
  for(const viewer of [blocked,blocker,suspended,null]) assert.deepEqual(await publicPage(viewer,author),[]);
  await assert.rejects(as(null,"select body from profile_text_posts",[],"anon"),{code:"42501"});
  const privileges=(await db.query(`select
    has_table_privilege('authenticated','public.profile_text_posts','INSERT') as can_insert,
    has_table_privilege('authenticated','public.profile_text_posts','UPDATE') as can_update,
    has_table_privilege('authenticated','public.profile_text_posts','DELETE') as can_delete`)).rows;
  assert.deepEqual(privileges,[{can_insert:false,can_update:false,can_delete:false}]);
  await db.query("update profiles set profile_visibility='connections' where id=$1",[author]);
  assert.deepEqual(await list(reader),[]);
  assert.equal((await list(author)).length,2);
  await db.query("update profiles set active=false where id=$1",[author]);
  assert.deepEqual(await list(author),[]);
  await db.exec(await draft("20261211_create_private_profile_text_post"));
  const createSql="select body,visibility from public.create_private_profile_text_post($1,$2)";
  await assert.rejects(as(author,createSql,[author,"Synthetic private post"]),{code:"42501"});
  assert.deepEqual(await as(null,createSql,[reader,"  Synthetic private post  "],"service_role"),
    [{body:"Synthetic private post",visibility:"private"}]);
  assert.deepEqual(await list(reader),[{body:"Synthetic private post",visibility:"private"}]);
  assert.deepEqual(await list(author),[]);
  await assert.rejects(as(null,createSql,[suspended,"Synthetic suspended post"],"service_role"),{code:"42501"});
  await assert.rejects(as(null,createSql,[reader," "],"service_role"),{code:"22023"});
  await db.exec(await draft("20261211_set_profile_text_post_visibility"));
  const visibilitySql="select visibility from public.set_profile_text_post_visibility($1,$2,$3)";
  const draftId=(await db.query("select id from profile_text_posts where body='Synthetic private post'")).rows[0].id;
  const change=(who,value)=>as(null,visibilitySql,[who,draftId,value],"service_role");
  await assert.rejects(as(reader,visibilitySql,[reader,draftId,"public"]),{code:"42501"});
  await assert.rejects(change(privateProfile,"private"),{code:"42501"});
  await assert.rejects(change(reader,"public"),{code:"PT409"});
  await db.query("update profiles set profile_visibility='public' where id=$1",[reader]);
  await assert.rejects(change(reader,"public"),{code:"PT409"});
  await db.query("update profiles set discoverable=true where id=$1",[reader]);
  assert.deepEqual(await change(reader,"public"),[{visibility:"public"}]);
  assert.deepEqual(await change(reader,"public"),[{visibility:"public"}]);
  assert.deepEqual(await list(blocked),[{body:"Synthetic private post",visibility:"public"}]);
  await db.query("insert into user_blocks(blocker_id,blocked_id) values ($1,$2)",[reader,blocked]);
  assert.deepEqual(await list(blocked),[]);
  await db.query("update profiles set profile_visibility='private' where id=$1",[reader]);
  assert.deepEqual(await list(blocker),[]);
  assert.deepEqual(await change(reader,"private"),[{visibility:"private"}]);
  assert.deepEqual(await list(reader),[{body:"Synthetic private post",visibility:"private"}]);
  await db.exec(await draft("20261211_profile_text_post_reactions"));
  const reactionSql="select public.profile_text_post_reaction($1,$2,$3,$4) as result";
  const reaction=(actor,post,direction,choice)=>as(null,reactionSql,[actor,post,direction,choice],"service_role")
    .then(rows=>rows[0].result);
  const visibleId=(await db.query("select id from profile_text_posts where body='Public text'")).rows[0].id;
  await db.query("update profiles set active=true,profile_visibility='public' where id=$1",[author]);
  const empty={post_id:visibleId,counts:{like:0,love:0,angry:0,clap:0},my_reaction:null};
  await assert.rejects(as(reader,reactionSql,[reader,visibleId,"summary",null]),{code:"42501"});
  await assert.rejects(as(reader,"select * from private.profile_text_post_reactions"),{code:"42501"});
  assert.deepEqual(await reaction(reader,visibleId,"summary",null),empty);
  for(const actor of [blocked,blocker,suspended]){
    await assert.rejects(reaction(actor,visibleId,"set","like"),{code:"42501"});
    await assert.rejects(reaction(actor,visibleId,"summary",null),{code:"42501"});
  }
  await assert.rejects(reaction(reader,draftId,"summary",null),{code:"42501"});
  await assert.rejects(reaction(reader,visibleId,"set","unknown"),{code:"22023"});
  assert.deepEqual(await reaction(reader,visibleId,"set","like"),
    {...empty,counts:{...empty.counts,like:1},my_reaction:"like"});
  assert.deepEqual(await reaction(reader,visibleId,"set","love"),
    {...empty,counts:{...empty.counts,love:1},my_reaction:"love"});
  assert.deepEqual(await reaction(author,visibleId,"set","clap"),
    {...empty,counts:{...empty.counts,love:1,clap:1},my_reaction:"clap"});
  assert.deepEqual(await reaction(author,visibleId,"set","clap"),
    {...empty,counts:{...empty.counts,love:1,clap:1},my_reaction:"clap"});
  await db.query("insert into user_blocks(blocker_id,blocked_id) values ($1,$2)",[author,reader]);
  assert.deepEqual(await reaction(author,visibleId,"summary",null),
    {...empty,counts:{...empty.counts,clap:1},my_reaction:"clap"});
  await assert.rejects(reaction(reader,visibleId,"summary",null),{code:"42501"});
  await db.query("delete from user_blocks where blocker_id=$1 and blocked_id=$2",[author,reader]);
  assert.deepEqual(await reaction(reader,visibleId,"set",null),
    {...empty,counts:{...empty.counts,clap:1}});
  await as(null,visibilitySql,[author,visibleId,"private"],"service_role");
  await assert.rejects(reaction(reader,visibleId,"summary",null),{code:"42501"});
  await assert.rejects(reaction(author,visibleId,"set","angry"),{code:"42501"});
  console.log("Public post reactions SQL: isolated per post/user, aggregates only, privacy rechecked.");
  await db.exec(await draft("20261211_edit_profile_text_post"));
  const editSql="select * from public.edit_profile_text_post($1,$2,$3,$4,$5)";
  const beginEdit=async id=>(await db.query("select id,content_revision,visibility,created_at from profile_text_posts where id=$1",[id])).rows[0];
  const original=await beginEdit(visibleId);
  const edit=(actor,row,body,revision=row.content_revision,visibility=row.visibility)=>
    as(null,editSql,[actor,row.id,revision,visibility,body],"service_role");
  await assert.rejects(as(reader,editSql,[reader,visibleId,original.content_revision,"private","other editor"]),{code:"42501"});
  await assert.rejects(edit(reader,original,"not my post"),{code:"42501"});
  await assert.rejects(edit(author,original," ".repeat(3)),{code:"22023"});
  await assert.rejects(edit(author,original,"م".repeat(3001)),{code:"22023"});
  const [edited]=await edit(author,original,"   تعديل المنشور   ");
  assert.deepEqual({...edited,content_revision:original.content_revision},{...original,body:"تعديل المنشور"});
  assert.notEqual(edited.content_revision,original.content_revision);
  await assert.rejects(edit(author,original,"overwrite"),{code:"PT409"});
  await as(null,visibilitySql,[author,visibleId,"public"],"service_role");
  await assert.rejects(edit(author,edited,"stale audience"),{code:"PT409"});
  const liveAudience=await beginEdit(visibleId);
  const [stillPublic]=await edit(author,liveAudience,"   تعديل عام  ");
  assert.equal(stillPublic.visibility,"public");
  await db.query("update profiles set discoverable=false where id=$1",[author]);
  await assert.rejects(edit(author,stillPublic,"hidden profile"),{code:"PT409"});
  await db.query("update profiles set active=false where id=$1",[author]);
  await assert.rejects(edit(author,stillPublic,"inactive"),{code:"42501"});
  console.log("Post editing SQL: owner only, revision conflict, no audience change, active public profile required.");
  await db.exec(await draft("20261211_remove_profile_text_post"));
  const removeSql="select public.remove_profile_text_post($1,$2,$3,$4) as id";
  const remove=(actor,row,revision=row.content_revision,visibility=row.visibility)=>
    as(null,removeSql,[actor,row.id,revision,visibility],"service_role");
  const forRemoval=await beginEdit(visibleId);
  await db.query("update profiles set active=true,discoverable=true where id=$1",[author]);
  assert.deepEqual(await publicPage(reader,author),[{body:"تعديل عام"}]);
  await assert.rejects(as(author,removeSql,[author,visibleId,forRemoval.content_revision,"public"]),{code:"42501"});
  await assert.rejects(remove(reader,forRemoval),{code:"42501"});
  await assert.rejects(remove(author,forRemoval,original.content_revision),{code:"PT409"});
  await assert.rejects(remove(author,forRemoval,forRemoval.content_revision,"private"),{code:"PT409"});
  assert.deepEqual(await remove(author,forRemoval),[{id:visibleId}]);
  assert.deepEqual(await publicPage(reader,author),[]);
  assert.deepEqual(await as(author,"select id from profile_text_posts where id=$1",[visibleId]),[]);
  const [retained]=(await db.query("select body,removed_at,content_revision from profile_text_posts where id=$1",[visibleId])).rows;
  assert.equal(retained.body,"تعديل عام");
  assert.ok(retained.removed_at);
  assert.notEqual(retained.content_revision,forRemoval.content_revision);
  await assert.rejects(remove(author,forRemoval),{code:"42501"});
  await assert.rejects(as(null,visibilitySql,[author,visibleId,"private"],"service_role"),{code:"42501"});
  await assert.rejects(edit(author,forRemoval,"unavailable",retained.content_revision),{code:"42501"});
  await assert.rejects(reaction(reader,visibleId,"summary",null),{code:"42501"});
  await assert.rejects(reaction(author,visibleId,"set","like"),{code:"42501"});
  console.log("Removed post stays stored but cannot be read, edited, republished or reacted to.");
  await db.exec(await draft("20261211_profile_text_post_comments"));
  await db.query("update profiles set discoverable=true,profile_visibility='public' where id in ($1,$2)",[reader,privateProfile]);
  const [{id:commentPost}]=(await db.query("insert into profile_text_posts(author_id,body,visibility) values ($1,'Comment fixture','public') returning id",[author])).rows;
  const createCommentSql="select * from public.create_profile_text_post_comment($1,$2,$3)";
  const listCommentSql="select * from public.list_profile_text_post_comments($1,$2,$3)";
  const comment=(actor,post,body)=>as(null,createCommentSql,[actor,post,body],"service_role");
  const comments=(actor,post,page=0)=>as(null,listCommentSql,[actor,post,page],"service_role");
  await assert.rejects(as(reader,createCommentSql,[reader,commentPost,"Not through the browser"]),{code:"42501"});
  await assert.rejects(as(null,listCommentSql,[reader,commentPost,0],"anon"),{code:"42501"});
  await assert.rejects(as(reader,"select body from private.profile_text_post_comments"),{code:"42501"});
  await assert.rejects(comment(blocked,commentPost,"Parent author blocks reader"),{code:"42501"});
  await assert.rejects(comment(blocker,commentPost,"Reader blocked parent author"),{code:"42501"});
  await assert.rejects(comment(suspended,commentPost,"Inactive writer"),{code:"42501"});
  await assert.rejects(comment(unlisted,commentPost,"Not discoverable"),{code:"42501"});
  await assert.rejects(comment(reader,visibleId,"Parent removed"),{code:"42501"});
  await assert.rejects(comment(reader,commentPost,"م".repeat(1001)),{code:"22023"});
  const [first]=await comment(reader,commentPost,"   تعليق تجريبي   ");
  assert.equal(first.body,"تعليق تجريبي");
  assert.equal(first.author_username,"reader");
  assert.equal(first.post_id,commentPost);
  assert.deepEqual(Object.keys(first).sort(),["author_username","body","created_at","id","post_id"]);
  assert.deepEqual(await comments(privateProfile,commentPost),[first]);
  assert.deepEqual(await comments(reader,commentPost,1),[]);
  await db.query("insert into user_blocks(blocker_id,blocked_id) values ($1,$2)",[privateProfile,reader]);
  assert.deepEqual(await comments(privateProfile,commentPost),[]);
  await db.query("delete from user_blocks where blocker_id=$1 and blocked_id=$2",[privateProfile,reader]);
  await db.query("insert into user_blocks(blocker_id,blocked_id) values ($1,$2)",[reader,author]);
  assert.deepEqual(await comments(privateProfile,commentPost),[]); // commenter blocked the parent owner
  await db.query("delete from user_blocks where blocker_id=$1 and blocked_id=$2",[reader,author]);
  await db.query("update profiles set profile_visibility='private' where id=$1",[reader]);
  assert.deepEqual(await comments(privateProfile,commentPost),[]);
  await db.query("update profiles set profile_visibility='public' where id=$1",[reader]);
  for(let i=0;i<5;i++)await comment(reader,commentPost,"Extra fixture "+i);
  await assert.rejects(comment(reader,commentPost,"Rate limit fixture"),{code:"PT429"});
  assert.equal((await comments(privateProfile,commentPost)).length,6);
  await db.exec(await draft("20261211_remove_own_profile_text_post_comment"));
  const ownCommentsSql="select * from public.list_own_profile_text_post_comments($1,$2)";
  const removeCommentSql="select public.remove_own_profile_text_post_comment($1,$2,$3) as id";
  const ownComments=(actor,page=0)=>as(null,ownCommentsSql,[actor,page],"service_role");
  const removeComment=(actor,post,comment)=>as(null,removeCommentSql,[actor,post,comment],"service_role");
  await assert.rejects(as(reader,ownCommentsSql,[reader,0]),{code:"42501"});
  await assert.rejects(as(reader,removeCommentSql,[reader,commentPost,first.id]),{code:"42501"});
  await assert.rejects(removeComment(author,commentPost,first.id),{code:"42501"});
  await assert.rejects(removeComment(reader,visibleId,first.id),{code:"42501"});
  await assert.rejects(removeComment(suspended,commentPost,first.id),{code:"42501"});
  const otherComment=(await ownComments(reader)).find(row=>row.id!==first.id);
  assert.deepEqual(await removeComment(reader,commentPost,otherComment.id),[{id:otherComment.id}]);
  assert.equal((await comments(privateProfile,commentPost)).length,5);
  assert.equal((await ownComments(reader)).length,5);
  await assert.rejects(comment(reader,commentPost,"Removal must not reset rate limit"),{code:"PT429"});
  const parentState=await beginEdit(commentPost);
  await remove(author,parentState);
  await assert.rejects(comments(privateProfile,commentPost),{code:"42501"});
  await assert.rejects(comment(privateProfile,commentPost,"Parent removed"),{code:"42501"});
  await db.query("update profiles set profile_visibility='private',discoverable=false where id=$1",[reader]);
  const [ownPrior]=(await ownComments(reader)).filter(row=>row.id===first.id);
  assert.deepEqual(Object.keys(ownPrior).sort(),["body","created_at","id","post_id"]);
  assert.equal(ownPrior.body,first.body);
  assert.deepEqual(await removeComment(reader,commentPost,first.id),[{id:first.id}]);
  await assert.rejects(removeComment(reader,commentPost,first.id),{code:"42501"});
  assert.ok(!(await ownComments(reader)).some(row=>row.id===first.id));
  const [kept]=(await db.query("select body,removed_at from private.profile_text_post_comments where id=$1",[first.id])).rows;
  assert.equal(kept.body,first.body);
  assert.ok(kept.removed_at);
  console.log("Own comment removal SQL: exact author and parent, persists with hidden parent, excludes soft-removed text.");

  await db.exec(await draft("20261207_global_connections"));
  await db.exec(await draft("20261211_profile_post_selected_connections"));
  const selectedTable="private.profile_post_selected_connections";
  const selectedSignature="private.is_selected_profile_post_connection(uuid,uuid)";
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  const permitted=async(viewer,post)=>(await rows("select private.is_selected_profile_post_connection($1,$2) as ok",[viewer,post]))[0].ok;
  for(const role of ["anon","authenticated","service_role"]){
    assert.deepEqual(await rows("select has_function_privilege($1,$2,'EXECUTE') as ok",[role,selectedSignature]),[{ok:false}]);
    assert.deepEqual(await rows("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as ok",[role,selectedTable]),[{ok:false}]);
  }
  const [selected,otherSelected]=await rows("insert into public.profile_text_posts(author_id,body) values ($1,'Only selected connection'),($1,'Another private post') returning id",[author]);
  const agreed="2026-12-01T10:00:00Z", renewed="2026-12-02T12:00:00Z";
  await rows("update public.profiles set active=true,account_status='active',profile_visibility='connections',discoverable=false where id=$1",[author]);
  const [relationship]=await rows("insert into public.user_connections(requester_id,recipient_id,status,responded_at) values ($2,$1,'accepted',$3) returning id",[author,reader,agreed]);
  const [different]=await rows("insert into public.user_connections(requester_id,recipient_id,status,responded_at) values ($1,$2,'accepted',$3) returning id",[author,unlisted,agreed]);
  await rows("insert into "+selectedTable+" values ($1,$2,$3,$4),($5,$2,$6,$4)",[selected.id,reader,relationship.id,agreed,otherSelected.id,different.id]);
  assert.equal(await permitted(reader,selected.id),true); // Author-discoverability stays off.
  assert.equal(await permitted(reader,otherSelected.id),false); // Wrong accepted pair, same author.
  assert.equal(await permitted(unlisted,selected.id),false); // Accepted, but not explicitly selected.
  assert.equal(await permitted(author,selected.id),false); // Ordinary owner view remains separate.
  assert.equal(await permitted(null,selected.id),false);
  assert.deepEqual(await as(reader,"select id from public.profile_text_posts where id=$1",[selected.id]),[]); // No active read path changed.
  for(const [blockerId,blockedId] of [[author,reader],[reader,author]]){
    await rows("insert into public.user_blocks(blocker_id,blocked_id) values ($1,$2)",[blockerId,blockedId]);
    assert.equal(await permitted(reader,selected.id),false);
    await rows("delete from public.user_blocks where blocker_id=$1 and blocked_id=$2",[blockerId,blockedId]);
  }
  await rows("update public.profiles set account_status='suspended' where id=$1",[reader]);
  assert.equal(await permitted(reader,selected.id),false);
  await rows("update public.profiles set account_status='active' where id=$1",[reader]);
  await rows("update public.profiles set profile_visibility='private' where id=$1",[author]);
  assert.equal(await permitted(reader,selected.id),false);
  await rows("update public.profiles set profile_visibility='connections' where id=$1",[author]);
  await rows("update public.user_connections set status='pending',responded_at=null where id=$1",[relationship.id]);
  assert.equal(await permitted(reader,selected.id),false);
  await rows("update public.user_connections set status='accepted',responded_at=$2 where id=$1",[relationship.id,renewed]);
  assert.equal(await permitted(reader,selected.id),false); // No automatic revival of old selection.
  await rows("update "+selectedTable+" set connection_accepted_at=$2 where post_id=$1",[selected.id,renewed]);
  assert.equal(await permitted(reader,selected.id),true);
  await rows("update public.profile_text_posts set removed_at=now() where id=$1",[selected.id]);
  assert.equal(await permitted(reader,selected.id),false);
  console.log("Selected audience: explicit post choice, accepted pair, newer acceptance needs reselection, blocks and removals deny, no active grants.");

  console.log("Public comments SQL: minimal fields, reader/author/block checks, no direct grants, write burst limit.");
  console.log("Profile text post SQL: private default, block rules, service-only creation and owner-only explicit transitions.");
}finally{await db.close();}
