import test from "node:test";
import assert from "node:assert/strict";
import {buildCompanyEmployeePrivateNote} from "../supabase/functions/company-employee-private-note/handler.mjs";

const origin="http://127.0.0.1:3100";
const [company,note,actor]=[1,2,3].map(n=>"00000000-0000-4000-8000-00000000000"+n);
const base={company_id:company,request_id:note,title:null,body:"Personal test"};
const req=(body=base,from=origin)=>new Request(origin+"/private-note",{
  method:"POST",headers:{Origin:from,Authorization:"Bearer verified-test"},body:JSON.stringify(body)
});
const user={id:actor,is_anonymous:false,email_confirmed_at:"2026-12-10T00:00:00Z"};
test("private note request rejects wrong origin, extra audience, malformed Unicode or overflowing body before Auth",async()=>{
  let authCalls=0;
  const options={origin,getAuth:()=>{authCalls++;},getUserClient:()=>{throw Error("must not write");}};
  assert.equal((await buildCompanyEmployeePrivateNote(options)(req())).status,403);
  const handler=buildCompanyEmployeePrivateNote({...options,enabled:()=>true});
  assert.equal((await handler(req(base,"https://other.invalid"))).status,403);
  for(const body of [{...base,visibility:"public"},{...base,body:"\ud800"},{...base,body:"🦉".repeat(5001)},
    {...base,title:"x".repeat(141)},{...base,body:"   "}])assert.equal((await handler(req(body))).status,400);
  assert.equal((await handler(req({...base,body:"x".repeat(65536)}))).status,413);
  assert.equal(authCalls,0);
});

test("verified note transfer accepts full Unicode and returns no private text or actor",async()=>{
  const text="🦉".repeat(5000);
  let allow=false, calls=0;
  const handler=buildCompanyEmployeePrivateNote({origin,enabled:()=>true,getAuth:()=>({
    getUser:async()=>({data:{user:{...user,factors:[{status:"verified"}]}}}),
    getClaims:async()=>({data:{claims:{sub:actor,aal:allow?"aal2":"aal1"}}}),
  }),getUserClient:token=>({rpc:async(name,args)=>{
    assert.equal(token,"verified-test");
    assert.equal(name,"create_company_employee_private_note");
    assert.deepEqual(args,{p_company:company,p_request:note,p_title:null,p_body:text});
    calls++;
    return {data:{company_id:company,note_id:note,visibility:"private",actor_id:actor,body:text}};
  }})});
  assert.equal((await handler(req({...base,body:text}))).status,403);
  allow=true;
  const saved=await handler(req({...base,body:text}));
  assert.equal(saved.status,200);
  assert.deepEqual(await saved.json(),{company_id:company,note_id:note,visibility:"private"});
  assert.equal(calls,1);
});
