// Run with deno test --allow-env --allow-net=127.0.0.1 tests/admin-create-employee-loopback.test.ts
import assert from "node:assert/strict";

Deno.test("employee account lifecycle through the real Edge entrypoint and local SDK fixture", async () => {
  const owner="11111111-1111-4111-8111-111111111111", id="22222222-2222-4222-8222-222222222222";
  const north="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", south="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const outside="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const ops:string[]=[];
  const members=new Map<string, Record<string, unknown>>();
  let role="owner",company=north,duplicate="",failure="",reads=0,loseRole=false;
  const backend=Deno.serve({hostname:"127.0.0.1",port:0,onListen:()=>{}},async req=>{
    const url=new URL(req.url),q=(key:string)=>url.searchParams.get(key)?.slice(3),path=url.pathname;
    ops.push(req.method+" "+path);
    if(path==="/auth/v1/user"){
      assert.equal(req.headers.get("authorization"),"Bearer fixture-admin");
      return Response.json({id:owner,aud:"authenticated",role:"authenticated"});
    }
    if(path==="/auth/v1/admin/users"&&req.method==="POST"){
      const json=await req.json();assert.match(json.email,/@login\.teamhub-pro\.example\.com$/);
      assert.equal(json.password,"FixturePass123");return Response.json({id}, {status:201});
    }
    if(path===`/auth/v1/admin/users/${id}`&&req.method==="GET")return Response.json({id});
    if(path===`/auth/v1/admin/users/${id}`&&req.method==="DELETE"){
      assert.equal((await req.json()).should_soft_delete,false);
      // The SDK only uses status for a successful delete; don't send an unused body.
      return failure==="cleanup"?Response.json({msg:"Synthetic Auth cleanup failure"},{status:500}):new Response(null,{status:204});
    }
    if(path==="/rest/v1/companies")return Response.json([{id:company,status:"active"}]);
    if(path==="/rest/v1/profiles"){
      if(req.method==="GET"){
        if(q("id")===owner)return Response.json([{id:owner,active:true,account_status:"active"}]);
        return Response.json(duplicate==="username"&&q("username")?[{id}]:[]);
      }
      if(req.method==="DELETE"){assert.equal(q("id"),id);return new Response(null,{status:204});}
      const profile=await req.json();
      assert.equal(profile.id,id);assert.equal(profile.username,"fixture.user");
      return failure==="profile"?Response.json({code:"23505",message:"Synthetic profile conflict"},{status:409}):new Response(null,{status:201});
    }
    assert.equal(path,"/rest/v1/company_memberships");
    if(req.method==="GET"){
      if(q("user_id")===owner){
        reads++;
        return Response.json(q("company_id")===company?[{company_id:company,status:"active",
          role:loseRole&&reads>=2?"member":role}]:[]);
      }
      assert.equal(q("company_id"),company);
      return Response.json(duplicate==="code"?[{id}]:[]);
    }
    const row=await req.json();assert.equal(row.company_id,company);assert.equal(row.user_id,id);
    assert.equal(row.employee_code,"EMP999");assert.equal(row.role,"member");assert.equal(row.status,"active");
    if(failure==="membership"||failure==="cleanup")return Response.json({code:"23505",message:"Synthetic membership conflict"},{status:409});
    members.set(company,row);
    return new Response(null,{status:201});
  });
  const env={SUPABASE_URL:`http://127.0.0.1:${backend.addr.port}`,
    SUPABASE_ANON_KEY:"synthetic-public",SUPABASE_SERVICE_ROLE_KEY:"synthetic-service",TENANT_MEMBER_ADMIN_ENABLED:"false"};
  const saved=Object.keys(env).map(key=>[key,Deno.env.get(key)] as const);
  for(const [key,value] of Object.entries(env))Deno.env.set(key,value);
  try{
    let handler:((req:Request)=>Response|Promise<Response>)|undefined;
    const serve=Deno.serve;
    try{Object.assign(Deno,{serve:(fn:typeof handler)=>{handler=fn;}});
      await import("../supabase/functions/admin-create-employee/index.ts");
    }finally{Object.assign(Deno,{serve});}
    assert.ok(handler);
    const run=async(company_id:string)=>{
      const response=await handler!(new Request("http://127.0.0.1/create",{
      method:"POST",headers:{authorization:"Bearer fixture-admin"},body:JSON.stringify({
        company_id,full_name:"Fixture Name",employee_code:" emp999 ",username:"Fixture.User",password:"FixturePass123"})}));
      return {status:response.status,body:await response.json()};
    };
    assert.equal((await run(north)).status,403);assert.equal(ops.length,0);
    Deno.env.set("TENANT_MEMBER_ADMIN_ENABLED","true");
    assert.equal((await run(outside)).status,403);
    role="member";assert.equal((await run(north)).status,403);role="owner";
    duplicate="username";assert.equal((await run(north)).status,409);
    duplicate="code";assert.equal((await run(north)).status,409);duplicate="";
    reads=0;loseRole=true;assert.equal((await run(north)).status,403);loseRole=false;
    assert.ok(!ops.some(op=>op.startsWith("POST /auth/v1/admin/users")));
    for(const [mode,status] of [["profile",409],["membership",409],["cleanup",500]] as const){
      ops.length=0;failure=mode;
      const r=await run(north);assert.equal(r.status,status);
      assert.ok(ops.includes("DELETE /rest/v1/profiles"));
      assert.ok(ops.includes("DELETE /auth/v1/admin/users/"+id));
      if(mode==="cleanup")assert.equal(r.body.code,"EMPLOYEE_CREATION_UNCONFIRMED");
      assert.equal(members.size,0);
    }
    failure="";company=south;
    const created=await run(south);assert.equal(created.status,200);
    const receipt=created.body;assert.equal(receipt.company_id,south);
    assert.equal(receipt.employee_id,id);assert.ok(!("password" in receipt)&&!("auth_email" in receipt));
    assert.equal(members.has(north),false);assert.equal(members.has(south),true);
  }finally{
    for(const [key,value] of saved)value===undefined?Deno.env.delete(key):Deno.env.set(key,value);
    await backend.shutdown();
  }
});
