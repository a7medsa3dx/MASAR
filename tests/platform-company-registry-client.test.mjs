import test from "node:test";
import assert from "node:assert/strict";
import {loadPlatformCompanyRegistry} from "../platform/platform-company-registry-client.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const one={id:id(1),name:"First fixture",slug:"first-fixture",status:"active",created_at:"2026-12-11T10:00:00.000009Z"};
const two={id:id(2),name:"Second fixture",slug:"second-fixture",status:"suspended",created_at:"2026-12-10T10:00:00Z"};
function fixture(data){
  let signed=id(9),seen=0,callback=()=>{};
  const fn={calls:[],auth:{async getSession(){seen++;return {data:{session:{user:{id:signed},access_token:"fixture-token"}}};}},
    functions:{async invoke(name,args){fn.calls.push({name,args});callback();return data;}},callback:fn=>{callback=fn;},
    use(id){signed=id;},lookups:()=>seen};
  return fn;
}
test("registry stays off and does not infer platform permissions from tenant roles",async()=>{
  const rejected=fixture({error:{context:{status:403}}});
  assert.equal(await loadPlatformCompanyRegistry({supabase:rejected}),null);
  assert.equal(rejected.lookups(),0);
  assert.deepEqual(await loadPlatformCompanyRegistry({supabase:rejected,enabled:true,platformRole:"super_admin"}),{access:"denied"});
  assert.deepEqual(rejected.calls,[{name:"platform-oversight",args:{headers:{Authorization:"Bearer fixture-token"},body:{}}}]);
});

test("projects only lifecycle registry fields, ignores aggregates and late actor changes",async()=>{
  const f=fixture({data:{success:true,companies:[{company:{...one,owner_email:"discarded"},aggregates:{active_member_count:18}},
    {company:two}],next_cursor:null}});
  const result=await loadPlatformCompanyRegistry({supabase:f,enabled:true});
  assert.deepEqual(result.rows,[{id:one.id,name:one.name,slug:one.slug,status:"active",createdAt:one.created_at},
    {id:two.id,name:two.name,slug:two.slug,status:"suspended",createdAt:two.created_at}]);
  f.callback(()=>f.use(id(8)));
  assert.equal(await loadPlatformCompanyRegistry({supabase:f,enabled:true}),null);
});
test("rejects invalid response row, duplicate identity, and unrelated next cursor",async()=>{
  const body=companies=>({success:true,companies:companies.map(company=>({company})),next_cursor:null});
  for(const data of [body([{...one,status:"unknown"}]),body([one,one]),
    {...body([one]),next_cursor:{id:two.id,created_at:two.created_at}}])
    await assert.rejects(loadPlatformCompanyRegistry({supabase:fixture({data}),enabled:true}),/registry/);
});
