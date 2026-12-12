import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

const modulePath=process.env.TEAMHUB_PGLITE_MODULE;
test("company-owned sale types are optional, isolated and stable across relabeling",{
  skip:!modulePath&&"Set TEAMHUB_PGLITE_MODULE to the isolated PostgreSQL package",
},async()=>{
  const {PGlite}=await import(pathToFileURL(modulePath));
  const db=new PGlite();
  const [north,south,northType,southType]=[1,2,3,4].map(n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0"));
  const rows=(sql,args)=>db.query(sql,args).then(x=>x.rows);
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role;
      create schema private;grant usage on schema private to authenticated,service_role;
      create table public.companies(id uuid primary key);
      create table public.sales_transactions(id int primary key,company_id uuid,sale_type text,amount numeric);`);
    await db.query("insert into public.companies values($1),($2)",[north,south]);
    await db.query("insert into public.sales_transactions values(1,$1,'Plus',25),(2,$2,'Direct',40),(3,null,'Legacy',50)",[north,south]);
    await db.exec(await readFile(new URL("../supabase/drafts/20261213_company_sale_type_identity.sql.draft",import.meta.url),"utf8"));
    assert.deepEqual(await rows("select sale_type,amount::text,company_sale_type_id from public.sales_transactions order by id"),
      [["Plus","25"],["Direct","40"],["Legacy","50"]].map(([sale_type,amount])=>({sale_type,amount,company_sale_type_id:null})));
    assert.deepEqual(await rows("select * from private.company_sale_types"),[]);
    await db.query(`insert into private.company_sale_types(company_id,id,code,label)
      values($1,$2,'retail','North retail'),($3,$4,'retail','South retail')`,[north,northType,south,southType]);
    await assert.rejects(db.query("insert into private.company_sale_types(company_id,code,label) values($1,'retail','Duplicate')",[north]),{code:"23505"});
    const lock=(company,id)=>rows("select private.lock_active_company_sale_type($1,$2) as label",[company,id]);
    assert.deepEqual(await lock(north,northType),[{label:"North retail"}]);
    assert.deepEqual(await lock(south,southType),[{label:"South retail"}]);
    await assert.rejects(lock(north,southType),{code:"42501"});
    await assert.rejects(db.query("update public.sales_transactions set company_sale_type_id=$1 where id=1",[southType]),{code:"23503"});
    await assert.rejects(db.query("update public.sales_transactions set company_sale_type_id=$1 where id=3",[northType]),{code:"23514"});
    await db.query("insert into public.sales_transactions values(4,$1,'Historical label',75,$2)",[north,northType]);
    await db.query("update private.company_sale_types set label='New display name',active=false where company_id=$1 and id=$2",[north,northType]);
    await assert.rejects(lock(north,northType),{code:"42501"});
    await assert.rejects(db.query("delete from private.company_sale_types where company_id=$1 and id=$2",[north,northType]),{code:"23503"});
    assert.deepEqual(await rows("select sale_type,company_sale_type_id from public.sales_transactions where id=4"),
      [{sale_type:"Historical label",company_sale_type_id:northType}]);
    await db.exec("grant select,insert,update on public.sales_transactions to authenticated,service_role");
    for(const role of ["authenticated","service_role"]){
      await db.exec("set role "+role);
      try{
        await assert.rejects(rows("select * from private.company_sale_types"),{code:"42501"});
        await assert.rejects(lock(south,southType),{code:"42501"});
        await assert.rejects(db.query("update public.sales_transactions set company_sale_type_id=$1 where id=2",[southType]),{code:"42501"});
        await assert.rejects(db.query("update public.sales_transactions set company_sale_type_id=null where id=4"),{code:"42501"});
        await assert.rejects(db.query("insert into public.sales_transactions values(5,$1,'Direct',100,$2)",[south,southType]),{code:"42501"});
        assert.equal((await db.query("update public.sales_transactions set amount=25 where id=1")).affectedRows,1);
      }finally{await db.exec("reset role");}
    }
  }finally{await db.close();}
});
