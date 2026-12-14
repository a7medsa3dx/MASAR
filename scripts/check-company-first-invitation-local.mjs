/** Tests both invite transactions against temporary SQL and synthetic Auth. */
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {buildFirstCompanyInvitationHandler} from "../supabase/functions/company-first-invitation/handler.mjs";
const {PGlite}=await import(process.env.TEAMHUB_PGLITE_MODULE?
  pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href:"@electric-sql/pglite");
const db=new PGlite();
const q=async(sql,args=[])=> (await db.query(sql,args)).rows;
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");
const hash=token=>createHash("sha256").update(token).digest("hex");
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const [north,south,fresh,historical,inactive,mismatched,existing,other]=Array.from({length:8},(_,i)=>id(i+1));
const actors=[fresh,historical,inactive,mismatched,existing,other];
const email=i=>"fixture"+i+"@example.invalid";
const tokens=Array.from({length:8},(_,i)=>String(i+1).repeat(64));
const signature="public.accept_first_company_invitation(text,uuid,text)";
try{
  await db.exec(`
    create role anon;create role authenticated;create role service_role;
    create table public.profiles(id uuid primary key,active boolean,account_status text,auth_email text);
    create table public.companies(id uuid primary key,status text);
    create table public.company_teams(id uuid primary key,company_id uuid,status text);
    create table public.company_memberships(company_id uuid,user_id uuid,role text,status text,joined_at timestamptz,
      primary key(company_id,user_id));
    create table public.company_team_memberships(company_id uuid,team_id uuid,user_id uuid,company_role text,
      team_role text,status text,joined_at timestamptz);
    create table public.company_invitations(id uuid primary key,company_id uuid,token_hash text unique,status text,
      expires_at timestamptz,email text,team_id uuid,invited_role text,accepted_user_id uuid,accepted_at timestamptz,updated_at timestamptz);
  `);
  await q("insert into companies values ($1,'active'),($2,'active')",[north,south]);
  for(const [i,actor] of actors.entries())await q("insert into profiles values ($1,$2,$3,$4)",
    [actor,actor!==inactive,actor===inactive?"suspended":"active",actor===mismatched?"different@example.invalid":email(i)]);
  await q("insert into company_memberships values ($1,$2,'member','suspended',now()),($1,$3,'member','active',now())",
    [south,historical,existing]);
  for(const [i,token] of tokens.entries())await q(`insert into company_invitations(id,company_id,token_hash,status,expires_at,email,invited_role)
    values($1,$2,$3,'pending',now()+($4::integer*interval '1 day'),$5,'member')`,
    [id(i+20),i===7?south:north,hash(token),i===6?-1:1,email(i<6?i:0)]);
  await db.exec(await draft("20261207_accept_company_invitation"));
  const sql=await draft("20261211_first_company_invitation");await db.exec(sql);await db.exec(sql);
  for(const role of ["anon","authenticated","service_role"]){
    assert.deepEqual(await q("select has_function_privilege($1,$2,'execute') as allowed",[role,signature]),[{allowed:false}]);
  }
  await db.exec(`grant execute on function ${signature} to service_role`);
  let enabled=false,idx=0,confirmed=true,anonymous=false,proof=true,withFactor=false,origin="http://127.0.0.1:9000",checks=0,calls=0;
  const handler=buildFirstCompanyInvitationHandler({enabled:()=>enabled,allowedOrigins:[origin],
    getAuthClient:()=>({auth:{async getUser(token){
      assert.equal(token,"fixture-ephemeral-auth");checks++;
      return proof?{data:{user:{id:actors[idx],email:email(idx).toUpperCase(),
        email_confirmed_at:confirmed?"2026-01-01T00:00:00Z":null,is_anonymous:anonymous,
        factors:withFactor?[{status:"verified"}]:[]}}}:{error:{message:"fixture"}};
    },async getClaims(){return {data:{claims:{sub:actors[idx],aal:"aal1"}}};}}}),
    getServiceClient:()=>({async rpc(fn,args){
      assert.equal(fn,"accept_first_company_invitation");calls++;
      assert.equal(args.p_actor,actors[idx]);assert.equal(args.p_verified_email,email(idx));assert.match(args.p_token_hash,/^[a-f0-9]{64}$/);
      await db.exec("set role service_role");
      try{return {data:(await q("select public.accept_first_company_invitation($1,$2,$3) as membership",
        [args.p_token_hash,args.p_actor,args.p_verified_email]))[0].membership};}
      catch(error){return {error};}
      finally{await db.exec("reset role");}
    }})
  });
  const post=({token=tokens[0],body={},headers={}}={})=>handler(new Request(origin+"/api",{
    method:"POST",headers:{Origin:origin,Authorization:"Bearer fixture-ephemeral-auth","Content-Type":"application/json",...headers},
    body:JSON.stringify({action:"accept_first",token,...body}),
  }));
  assert.equal((await post()).status,403);
  enabled=true;
  assert.equal((await post({headers:{Origin:"http://127.0.0.1:9001"}})).status,403);
  assert.equal((await post({headers:{Authorization:""}})).status,401);
  assert.equal((await post({body:{email:email(0)}})).status,400);
  assert.equal((await post({body:{action:"preview"}})).status,400);
  assert.equal(checks,0);
  proof=false;assert.equal((await post()).status,401);proof=true;
  confirmed=false;assert.equal((await post()).status,403);confirmed=true;
  anonymous=true;assert.equal((await post()).status,403);anonymous=false;
  withFactor=true;assert.equal((await post()).status,403);withFactor=false;
  assert.equal(calls,0);
  for(const i of [1,2,3,4]){
    idx=i;const failed=await post({token:tokens[i]});assert.equal(failed.status,403);
    assert.deepEqual(await failed.json(),{code:"FIRST_INVITATION_UNAVAILABLE"});
  }
  idx=5;assert.equal((await post()).status,403); // Wrong recipient, otherwise valid profile.
  idx=0;
  assert.equal((await post({token:tokens[6]})).status,403); // Expired.
  assert.equal((await q("select count(*)::int n from company_invitations where status='accepted'"))[0].n,0);
  const accepted=await post();
  assert.equal(accepted.status,200);
  assert.deepEqual(await accepted.json(),{success:true,membership:{company_id:north,role:"member",team_id:null,status:"accepted"}});
  assert.equal((await post()).status,403);
  assert.equal((await post({token:tokens[7]})).status,403); // Existing membership cannot claim a second first invite.
  assert.deepEqual(await q("select company_id,user_id,role,status from company_memberships where user_id=$1",[fresh]),
    [{company_id:north,user_id:fresh,role:"member",status:"active"}]);
  assert.deepEqual(await q("select company_id,accepted_user_id from company_invitations where status='accepted'"),
    [{company_id:north,accepted_user_id:fresh}]);
  console.log("First-company invitation: scoped active verified identity, generic refusal, exact one-time receipt, no returned Auth credentials.");
}finally{await db.close();}
