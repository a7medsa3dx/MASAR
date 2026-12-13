/** First membership regression with the production invitation entry on loopback only. */
import assert from "node:assert/strict";
import {createHash,randomBytes,randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {acceptPersonalCompanyInvite} from "../platform/personal-account-auth.mjs";

export async function preparePersonalInvitation(db){
  await db.query(`create table public.companies(id uuid primary key,status text);
    create table public.company_workspace_settings(company_id uuid primary key references public.companies(id));
    create table public.company_teams(company_id uuid,id uuid,status text,primary key(company_id,id));
    create table public.company_team_memberships(company_id uuid,team_id uuid,user_id uuid,company_role text,
      team_role text,status text,joined_at timestamptz);
    alter table public.companies enable row level security;
    alter table public.company_memberships enable row level security;
    alter table public.company_workspace_settings enable row level security;`);
  for(const name of ["20261205_workspace_membership_rls","20261207_company_invitations_foundation","20261207_accept_company_invitation"]){
    await db.query(await readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8"));
  }
}

export async function checkPersonalInvitation({db,session,sdkModule,authOrigin,origin,serviceToken}){
  assert.equal(new URL(origin).hostname,"127.0.0.1");
  assert.equal(new URL(authOrigin).hostname,"127.0.0.1");
  const north=randomUUID(),south=randomUUID(),owner=randomUUID(),id=session.user.id,token=randomBytes(32).toString("hex");
  await db.query("insert into auth.users(id,email) values($1,'invite-owner@fixture.example.com')",[owner]);
  await db.query("insert into public.profiles(id,username,role,active,account_status) values($1,'fixture-invite-owner','manager',true,'active')",[owner]);
  await db.query("insert into public.companies(id,status) values($1,'active'),($2,'active')",[north,south]);
  await db.query("insert into public.company_memberships values($1,$2,'owner','active',now())",[north,owner]);
  // Start with an already issued invitation; invitation creation and delivery are not exercised here.
  await db.query(`insert into public.company_invitations(company_id,invited_by_user_id,email,invited_role,token_hash,expires_at)
    values($1,$2,$3,'member',$4,now()+interval '1 day')`,
    [north,owner,session.user.email,createHash("sha256").update(token).digest("hex")]);
  const visible=async()=>{
    await db.query("begin");
    try{
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub',$1,true)",[id]);
      return (await db.query("select id from public.companies order by id")).rows.map(row=>row.id);
    }finally{await db.query("rollback");}
  };

  const rawFetch=globalThis.fetch,previousDeno=globalThis.Deno,sdkUrl=pathToFileURL(sdkModule).href;
  const hooks=registerHooks({resolve(specifier,context,next){
    return next(specifier==="npm:@supabase/supabase-js@2.120.0"?sdkUrl:specifier,context);
  }});
  let handler,enabled=false;
  globalThis.Deno={serve(fn){handler=fn;},env:{get:key=>({
    SUPABASE_URL:origin,SUPABASE_ANON_KEY:"fixture-anon-not-a-real-key",SUPABASE_SERVICE_ROLE_KEY:serviceToken,
    TENANT_INVITATIONS_ENABLED:String(enabled),
  })[key]}};
  globalThis.fetch=(input,init)=>{
    const request=new Request(input,init),u=new URL(request.url);
    if(u.origin!==origin)throw Error("Non-fixture invitation service");
    const auth=u.pathname==="/auth/v1/user";
    if(!auth&&u.pathname!=="/rest/v1/rpc/accept_company_invitation")throw Error("Unexpected invitation fixture route");
    return rawFetch(new Request((auth?authOrigin:origin)+u.pathname.slice(8)+u.search,request),
      {redirect:"error",signal:AbortSignal.timeout(2500)});
  };
  try{
    await import("../supabase/functions/company-invitations/index.ts");
    assert.equal(typeof handler,"function");
    const post=(headers,body)=>handler(new Request(origin+"/fixture/invitations",{
      method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body),
    }));
    const bearer={Authorization:"Bearer "+session.access_token};
    assert.deepEqual(await visible(),[]);
    assert.equal((await post(bearer,{action:"accept",token})).status,403);
    enabled=true;
    assert.equal((await post({}, {action:"accept",token})).status,401);
    const supabase={auth:{getSession:async()=>({data:{session}})},functions:{invoke:async(name,{headers,body})=>{
      assert.equal(name,"company-invitations");
      const r=await post(headers,body);
      return r.ok?{data:await r.json()}:{error:{status:r.status}};
    }}};
    assert.deepEqual(await acceptPersonalCompanyInvite({supabase,userId:id,token,isCurrent:()=>true}),
      {companyId:north,role:"member"});
    assert.equal((await post(bearer,{action:"accept",token})).status,410);
    assert.deepEqual(await visible(),[north]);
    assert.deepEqual((await db.query("select company_id,role,status from public.company_memberships where user_id=$1",[id])).rows,
      [{company_id:north,role:"member",status:"active"}]);
    assert.deepEqual((await db.query("select company_id,accepted_user_id,status from public.company_invitations")).rows,
      [{company_id:north,accepted_user_id:id,status:"accepted"}]);
    return {north,south};
  }finally{
    globalThis.fetch=rawFetch;
    if(previousDeno===undefined)delete globalThis.Deno;else globalThis.Deno=previousDeno;
    hooks.deregister();
  }
}
