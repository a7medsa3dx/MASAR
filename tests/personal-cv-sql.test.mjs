// Set TEAMHUB_PGLITE_MODULE to PGlite's dist/index.js to run the draft against local PostgreSQL WASM.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import test from "node:test";

const modulePath=process.env.TEAMHUB_PGLITE_MODULE;
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const owner=id(1),viewer=id(2),unverified=id(3),companyPeer=id(4);
const picture=bytes=>Buffer.from([255,216,...bytes,255,217]).toString("base64");

test("personal CV stores one photo and grants only exact verified opt-in projections",{skip:!modulePath},async()=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=new PGlite();
  const sql=await readFile(new URL("../supabase/drafts/20261212_personal_cv.sql.draft",import.meta.url),"utf8");
  const fields={title:"Fixture title",bio:"Fixture private bio"};
  const call=async(expression,params)=> (await db.query("select "+expression+" as result",params)).rows[0].result;
  const own=(actor=owner,photo=false)=>call("public.read_own_personal_cv($1,$2)",[actor,photo]);
  const publicRead=(actor=viewer,target=owner,photo=false)=>call("public.read_public_personal_cv($1,$2,$3)",[actor,target,photo]);
  const save=(values=fields,visibility=[],imagePublic=false,mode="keep",encoded=null)=>
    call("public.save_personal_cv($1,$2,$3,$4,$5,$6)",[owner,values,visibility,imagePublic,mode,encoded]);
  try{
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create schema private;
      grant usage on schema private to anon,authenticated,service_role;
      create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,is_anonymous boolean);
      create table public.profiles(id uuid primary key,active boolean,account_status text,profile_visibility text);
      create table public.user_blocks(blocker_id uuid,blocked_id uuid);
      create table public.company_memberships(profile_id uuid,company_id uuid);
    `);
    for(const fixture of [owner,viewer,unverified,companyPeer]){
      await db.query("insert into auth.users values ($1,'fixture@example.invalid',$2,false)",
        [fixture,fixture===unverified?null:"2026-12-12T00:00:00Z"]);
      await db.query("insert into public.profiles values ($1,true,'active','private')",[fixture]);
    }
    await db.query("insert into company_memberships values ($1,$3),($2,$3)",[owner,companyPeer,id(100)]);
    await db.exec(sql);
    await db.exec(sql);
    for(const role of ["anon","authenticated"]){
      await db.exec("set role "+role);
      await assert.rejects(own(),/permission denied/);
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    await assert.rejects(db.query("select * from private.personal_cvs"),/permission denied/);
    assert.deepEqual(await own(),{fields:{},public_fields:[],has_image:false,image_public:false});
    assert.equal(await own(owner,true),null);
    assert.deepEqual(await save(),{fields,public_fields:[],has_image:false,image_public:false});
    assert.equal(await publicRead(),null);
    assert.equal(await publicRead(companyPeer),null);
    await assert.rejects(own(unverified),/CV access unavailable/);
    await assert.rejects(publicRead(unverified),/CV access unavailable/);
    await assert.rejects(save({...fields,bypass:"bad"}),/Invalid CV fields/);
    await assert.rejects(save(fields,["title","title"]),/Invalid CV fields/);
    await assert.rejects(save({title:"   "},["title"]),/Invalid CV fields/);
    await assert.rejects(save(fields,["education"]),/Invalid CV fields/);

    const first=picture([11]),second=picture([42]);
    await save(fields,["title"],false,"replace",first);
    assert.equal(await own(owner,true),first);
    // Exact-target CV consent does not alter the legacy private profile.
    assert.deepEqual(await publicRead(),{fields:{title:fields.title},public_fields:["title"],has_image:false,image_public:false});
    assert.equal(await publicRead(viewer,owner,true),null);
    await assert.rejects(save(fields,[],true,"replace","dW5zYWZl"),/Invalid CV photo/);
    assert.equal(await own(owner,true),first);
    await save(fields,["title"],true,"replace",second);
    assert.equal(await own(owner,true),second);
    assert.equal(await publicRead(viewer,owner,true),second);
    await save(fields,["title"],false);
    assert.equal(await own(owner,true),second);
    assert.equal(await publicRead(viewer,owner,true),null);
    await save(fields,["title"],true,"remove");
    assert.equal(await own(owner,true),null);
    assert.equal((await own()).image_public,false);

    await db.exec("reset role");
    await db.query("insert into public.user_blocks values ($1,$2)",[viewer,owner]);
    await db.exec("set role service_role");
    assert.equal(await publicRead(),null);
    await db.exec("reset role");
    await db.query("delete from public.user_blocks");
    await db.query("insert into public.user_blocks values ($1,$2)",[owner,viewer]);
    await db.exec("set role service_role");
    assert.equal(await publicRead(),null);
    await db.exec("reset role");
    await db.query("update public.profiles set account_status='suspended' where id=$1",[owner]);
    await db.exec("set role service_role");
    await assert.rejects(own(),/CV access unavailable/);
    await assert.rejects(save(),/CV access unavailable/);
    assert.equal(await publicRead(companyPeer),null);
    await db.exec("reset role");
    assert.equal((await db.query("select count(*)::integer as n from public.company_memberships")).rows[0].n,2);
    assert.equal((await db.query("select profile_visibility from public.profiles where id=$1",[owner])).rows[0].profile_visibility,"private");
    assert.equal((await db.query("select count(*)::integer as n from private.personal_cvs")).rows[0].n,1);
  }finally{await db.close();}
});
