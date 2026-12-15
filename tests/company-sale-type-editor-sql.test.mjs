import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildCompanySaleTypeEditor} from "../supabase/functions/company-sale-type-editor/handler.mjs";

const modulePath=process.env.TEAMHUB_PGLITE_MODULE;
test("company sale type editor confirms owner decisions and never mutates the sales ledger",{
  skip:!modulePath&&"Set TEAMHUB_PGLITE_MODULE to the isolated PostgreSQL package",
},async()=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=new PGlite();
  const [north,south,owner,other,member]=[1,2,3,4,5].map(n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"));
  const origin="http://127.0.0.1:8000",draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
  const sql="select public.manage_company_sale_types($1,$2,$3,$4,$5,$6,$7) as result";
  let enabled=false,mfa=false;
  const edge=buildCompanySaleTypeEditor({enabled:()=>enabled,origin,
    getAuth:()=>({getUser:async token=>({data:{user:{id:token,is_anonymous:false,email_confirmed_at:"2026-12-13T00:00:00Z",
      factors:mfa?[{status:"verified"}]:[]}}}),getClaims:async()=>({data:{claims:{sub:owner,aal:"aal1"}}})}),
    getService:()=>({rpc:async(name,args)=>{
      assert.equal(name,"manage_company_sale_types");
      await db.exec("set role service_role");
      try{const result=await db.query(sql,[args.p_actor,args.p_company,args.p_action,args.p_type,args.p_revision,args.p_code,args.p_label]);
        return {data:result.rows[0].result};}
      catch(error){return {error:{code:error.code}};}
      finally{await db.exec("reset role");}
    }}),
  });
  const call=async(body,user=owner)=>{
    const response=await edge(new Request(origin+"/fixture/editor",{method:"POST",
      headers:{Origin:origin,Authorization:"Bearer "+user},body:JSON.stringify(body)}));
    return [response.status,await response.json()];
  };
  const list={action:"list",company_id:north};
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema private;create schema auth;
      create table public.companies(id uuid primary key,status text);
      create table public.profiles(id uuid primary key,active boolean,account_status text);
      create table public.company_memberships(company_id uuid,user_id uuid,role text,status text);
      create table public.company_enabled_modules(company_id uuid,module_key text,enabled boolean,primary key(company_id,module_key));
      create table public.sales_transactions(id int primary key,company_id uuid,sale_type text,amount numeric);`);
    await db.query("insert into public.companies values ($1,'active'),($2,'active')",[north,south]);
    await db.query("insert into public.profiles values ($1,true,'active'),($2,true,'active'),($3,true,'active')",[owner,other,member]);
    await db.query(`insert into public.company_memberships values
      ($1,$3,'owner','active'),($2,$4,'admin','active'),($1,$5,'member','active')`,[north,south,owner,other,member]);
    await db.query("insert into public.company_enabled_modules values($1,'sales',true),($2,'sales',true)",[north,south]);
    await db.query("insert into public.sales_transactions values(1,$1,'historical',42)",[north]);
    await db.exec(await draft("20261213_company_sale_type_identity"));
    await db.exec(await draft("20261213_company_sale_type_editor"));
    assert.equal((await call(list))[0],403);
    enabled=true;mfa=true;
    assert.deepEqual(await call(list),[403,{code:"MFA_REQUIRED"}]);
    mfa=false;
    assert.deepEqual(await call(list),[200,{company_id:north,types:[]}]);
    assert.equal((await call(list,member))[0],403);
    assert.equal((await call({...list,company_id:south}))[0],403);
    assert.equal((await call({...list,action:["list"]}))[0],400);
    const create={...list,action:"create",code:"retail",label:"Retail"};
    const [created,result]=await call(create);
    assert.equal(created,200);
    const original=result.type;
    assert.equal((await call(create))[0],409);
    assert.equal((await call({...create,company_id:south,label:"Different"},other))[0],200);
    const rename={...list,action:"rename",type_id:original.id,revision:original.revision,label:"New name"};
    const [changed,after]=await call(rename);
    assert.equal(changed,200);
    assert.equal(after.type.id,original.id);
    assert.equal(after.type.code,original.code);
    assert.notEqual(after.type.revision,original.revision);
    assert.equal((await call(rename))[0],409);
    const retire={...list,action:"retire",type_id:original.id,revision:after.type.revision};
    const [retired,final]=await call(retire);
    assert.equal(retired,200);
    assert.equal(final.type.active,false);
    assert.deepEqual(await call(list),[200,{company_id:north,types:[final.type]}]);
    await db.query("update public.company_enabled_modules set enabled=false where company_id=$1",[north]);
    assert.equal((await call(list))[0],403);
    assert.deepEqual((await db.query("select action from private.company_sale_type_changes where company_id=$1 order by changed_at",[north])).rows,
      [{action:"create"},{action:"rename"},{action:"retire"}]);
    assert.deepEqual((await db.query("select sale_type,amount::text,company_sale_type_id from public.sales_transactions")).rows,
      [{sale_type:"historical",amount:"42",company_sale_type_id:null}]);
    await db.exec("set role authenticated");
    await assert.rejects(db.query(sql,[owner,north,"list",null,null,null,null]),{code:"42501"});
  }finally{await db.close();}
});
