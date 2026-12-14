// Run with npm dependencies cached, and allow network only to 127.0.0.1.
import assert from "node:assert/strict";
const id=(n:number)=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const platform=id(1),owner=id(2),member=id(3),inactive=id(4);
const actors=new Map([["fixture-platform",platform],["fixture-owner",owner],["fixture-member",member],
  ["fixture-inactive",inactive],["fixture-anonymous",id(5)]]);
const companies=[{id:id(10),name:"North fixture",slug:"north",status:"active",created_at:"2026-12-11T00:00:00Z"},
  {id:id(20),name:"South fixture",slug:"south",status:"suspended",created_at:"2026-12-10T00:00:00Z"}];

Deno.test("platform oversight endpoint uses its registry and discards a page on revocation",async()=>{
  const seen:string[]=[];
  let allowed=true, revokeOnRead=false,requests=0;
  const server=Deno.serve({port:0,hostname:"127.0.0.1",onListen(){}}, req=>{
    const url=new URL(req.url);requests++;
    const json=(value:unknown,status=200)=>Response.json(value,{status});
    const token=(req.headers.get("Authorization")??"").replace(/^Bearer /,"");
    if(url.pathname==="/auth/v1/user"){
      const subject=actors.get(token);
      return subject?json({id:subject,aud:"authenticated",is_anonymous:token==="fixture-anonymous",
        app_metadata:{role:"super_admin"},user_metadata:{platformRole:"super_admin"}}):json({message:"Unknown fixture"},401);
    }
    assert.equal(token,"fixture-service");
    seen.push(url.pathname);
    if(url.pathname==="/rest/v1/profiles"){
      const who=url.searchParams.get("id");
      return json([{active:who!=="eq."+inactive,account_status:who==="eq."+inactive?"suspended":"active"}]);
    }
    if(url.pathname==="/rest/v1/platform_admins"){
      return json(allowed&&url.searchParams.get("user_id")==="eq."+platform?[{user_id:platform,status:"active"}]:[]);
    }
    if(url.pathname==="/rest/v1/companies"){
      assert.equal(url.searchParams.get("select"),"id,name,slug,status,created_at");
      if(revokeOnRead)allowed=false;
      return json(companies.map(row=>({...row,created_by:id(99)})));
    }
    if(url.pathname==="/rest/v1/company_memberships"||url.pathname==="/rest/v1/company_teams"){
      assert.equal(req.method,"HEAD");assert.equal(url.searchParams.get("select"),"id");
      assert.ok(companies.some(row=>"eq."+row.id===url.searchParams.get("company_id")));
      return new Response(null,{headers:{"Content-Range":"*/2"}});
    }
    throw new Error("Unexpected fixture store");
  });
  const savedServe=Deno.serve;
  const settings:Record<string,string>={SUPABASE_URL:"http://127.0.0.1:"+server.addr.port,
    SUPABASE_ANON_KEY:"fixture-anon",SUPABASE_SERVICE_ROLE_KEY:"fixture-service",PLATFORM_OVERSIGHT_ENABLED:"false"};
  const saved=Object.keys(settings).map(k=>[k,Deno.env.get(k)] as const);
  let handler:((r:Request)=>Response|Promise<Response>)|null=null;
  try{
    for(const [k,v] of Object.entries(settings))Deno.env.set(k,v);
    Object.assign(Deno,{serve(value:typeof handler){handler=value;}});
    try{await import("../supabase/functions/platform-oversight/index.ts");}
    finally{Object.assign(Deno,{serve:savedServe});}
    assert.ok(handler);
    const call=(bearer:string,body:unknown={},origin:string|null=null)=>
      (handler as unknown as (r:Request)=>Promise<Response>)(new Request("http://127.0.0.1/test",{
        method:"POST",headers:{Authorization:"Bearer "+bearer,"Content-Type":"application/json",...(origin?{Origin:origin}:{})},
        body:JSON.stringify(body),
      }));
    assert.equal((await call("fixture-platform")).status,403);assert.equal(requests,0);
    Deno.env.set("PLATFORM_OVERSIGHT_ENABLED","true");
    assert.equal((await call("fixture-platform",{},"https://unapproved.example.invalid")).status,403);assert.equal(requests,0);
    for(const who of ["fixture-owner","fixture-member","fixture-inactive","fixture-anonymous"])
      assert.ok([401,403].includes((await call(who)).status));
    assert.ok(!seen.includes("/rest/v1/companies"));
    assert.equal((await call("fixture-platform",{role:"super_admin"})).status,400);
    const accepted=await call("fixture-platform");assert.equal(accepted.status,200);
    assert.deepEqual(await accepted.json(),{success:true,companies:companies.map(company=>({company,
      aggregates:{active_member_count:2,active_team_count:2}})),next_cursor:null});
    revokeOnRead=true;
    const stale=await call("fixture-platform");assert.equal(stale.status,403);
    assert.deepEqual(await stale.json(),{code:"PLATFORM_ACCESS_DENIED"});
  }finally{
    for(const [k,v] of saved)v===undefined?Deno.env.delete(k):Deno.env.set(k,v);
    await server.shutdown();
  }
});
