import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanyPublicPageEditor} from "../supabase/functions/company-public-page-editor/handler.mjs";

const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,owner,admin,member]=[1,2,3,4,5].map(id);
const origin="https://staging-fixture.pages.dev";
const invoke=(handler,body,authorization="Bearer isolated-fixture")=>handler(new Request("https://fixture.invalid",{
  method:"POST",headers:{origin,authorization},body:JSON.stringify(body),
}));

test("staged editor verifies Auth and existing MFA before calling its scoped service",async()=>{
  let user={id:owner,is_anonymous:false,email_confirmed_at:"fixture",factors:[{status:"verified"}]};
  let claims={sub:owner,aal:"aal1"},calls=0;
  const deps={origin,getAuth:()=>({async getUser(){return {data:{user}};},async getClaims(){return {data:{claims}};}}),
    getService:()=>({async rpc(name,args){
      assert.equal(name,"edit_company_public_page");
      assert.deepEqual(args,{p_company:north,p_actor:owner,p_action:"get",p_revision:null,p_name:null,p_summary:null});calls++;
      return {data:{company_id:north,slug:"north",name:null,summary:null,revision:null,published:false,private:"not sent"}};
    }})};
  const body={action:"get",company_id:north};
  assert.equal((await invoke(buildCompanyPublicPageEditor(deps),body)).status,403);
  const handler=buildCompanyPublicPageEditor({...deps,enabled:()=>true});
  assert.equal((await invoke(handler,body,"")).status,401);
  assert.equal((await invoke(handler,{...body,actor_id:admin})).status,400);
  assert.equal((await invoke(handler,{...body,action:"publish",revision:null})).status,400);
  assert.equal((await invoke(handler,body)).status,403);
  claims={sub:member,aal:"aal2"};assert.equal((await invoke(handler,body)).status,403);
  user={...user,is_anonymous:true};assert.equal((await invoke(handler,body)).status,401);
  assert.equal(calls,0);
  user={...user,is_anonymous:false};claims={sub:owner,aal:"aal2"};
  const ok=await invoke(handler,body);
  assert.equal(ok.status,200);assert.equal(calls,1);
  assert.deepEqual(await ok.json(),{company_id:north,slug:"north",name:null,summary:null,revision:null,published:false});
});

test("real SQL publishes only an exact reviewed revision and hides it without mixing two companies",{
  skip:!process.env.TEAMHUB_PGLITE_MODULE,
},async()=>{
  const {PGlite}=await import(pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href);
  const db=new PGlite();
  const draft=name=>readFile(new URL("../supabase/drafts/20261212_"+name+".sql.draft",import.meta.url),"utf8");
  try{
    await db.exec(`create schema private; create role anon;create role authenticated;create role service_role;
      create table companies(id uuid primary key,slug text not null,status text);
      create table profiles(id uuid primary key,active boolean,account_status text);
      create table company_memberships(company_id uuid,user_id uuid,role text,status text);
      insert into companies values ('${north}','north','active'),('${south}','south','active');
      insert into profiles values ('${owner}',true,'active'),('${admin}',true,'active'),('${member}',true,'active');
      insert into company_memberships values ('${north}','${owner}','owner','active'),
        ('${south}','${admin}','admin','active'),('${north}','${member}','member','active');`);
    await db.exec(await draft("public_company_directory"));
    await db.exec(await draft("company_public_page_editor"));
    const call="select public.edit_company_public_page($1,$2,$3,$4,$5,$6) as r";
    const edit=async(actor,company,action,rev=null,name=null,summary=null)=>(await db.query(call,[actor,company,action,rev,name,summary])).rows[0].r;
    const read=async slug=>(await db.query("select public.read_public_company_directory('page',$1) as r",[slug])).rows[0].r;
    await db.exec("set role authenticated");
    await assert.rejects(edit(owner,north,"get"),{code:"42501"});
    await db.exec("reset role;set role service_role");
    await assert.rejects(db.query("select * from private.company_publication_events"),{code:"42501"});
    await assert.rejects(edit(member,north,"get"),{code:"42501"});
    await assert.rejects(edit(owner,south,"save",null,"Wrong Company",""),{code:"42501"});
    const draftNorth=await edit(owner,north,"save",null," North public "," Approved text ");
    const draftSouth=await edit(admin,south,"save",null,"South public","Independent text");
    assert.equal(draftNorth.published,false);
    assert.equal(await read("north"),null);
    await assert.rejects(edit(owner,north,"publish",draftSouth.revision),{code:"PT409"});
    const live=await edit(owner,north,"publish",draftNorth.revision);
    assert.equal(live.published,true);
    assert.deepEqual(await read("north"),{slug:"north",name:"North public",summary:"Approved text",logo_png:null});
    assert.equal(await read("south"),null);
    await assert.rejects(edit(owner,north,"save",live.revision,"Changed",""),{code:"PT409"});
    await assert.rejects(edit(owner,north,"hide",draftNorth.revision),{code:"PT409"});
    await edit(owner,north,"hide",live.revision);
    assert.equal(await read("north"),null);
    assert.equal((await edit(admin,south,"get")).revision,draftSouth.revision);
    await db.exec("reset role");
    await db.query("update company_memberships set status='suspended' where user_id=$1",[admin]);
    await db.exec("set role service_role");
    await assert.rejects(edit(admin,south,"publish",draftSouth.revision),{code:"42501"});
    await db.exec("reset role");
    const audit=(await db.query("select action,actor_id from private.company_publication_events where company_id=$1 order by recorded_at",[north])).rows;
    assert.deepEqual(audit.map(x=>[x.action,x.actor_id]),[["save",owner],["publish",owner],["hide",owner]]);
  }finally{await db.close();}
});
