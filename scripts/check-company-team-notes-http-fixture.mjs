/** Real local Auth/SDK/PostgREST proof of the manager's read-only shared note view. */
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {loadCompanyTeamNotes} from "../platform/company-team-notes-client.mjs";
const draft=name=>readFile(new URL("../supabase/drafts/"+name+".sql.draft",import.meta.url),"utf8");

export async function prepareTeamNotesHttp(db){
  await db.query(`alter table public.employee_daily_notes add column title text;
    alter table public.company_memberships add column display_name text;
    alter table public.profiles enable row level security;
    alter table public.company_memberships enable row level security;`);
  await db.query(await draft("20261205_workspace_membership_rls"));
  await db.query(await draft("20261206_profiles_tenant_rls"));
  // Use a deliberately broad same-company admin policy only in the
  // disposable fixture so the exact view must enforce explicit sharing itself.
  // The repository's restrictive tenant guard is already installed.
  await db.query(`create policy fixture_team_note_source on public.employee_daily_notes for select to authenticated
    using(private.has_company_role(company_id,array['owner','admin']::text[]));`);
  await db.query(await draft("20261211_company_team_notes"));
}

async function seedTeamNotes(db,{north,south,sessions}){
  const fixtures=[
    [north,sessions[0].userId,"note",false,true,"all","North shared"],
    [north,sessions[0].userId,"note",false,false,"none","North private"],
    [north,sessions[0].userId,"note",true,false,"selected","North legacy audience"],
    [north,sessions[0].userId,"task",false,true,"all","North task marked shared"],
    [south,sessions[1].userId,"note",false,true,"all","South shared"],
  ];
  for(const row of fixtures)await db.query(`insert into public.employee_daily_notes
    (id,company_id,employee_id,kind,is_shared,share_all,share_scope,title,body,created_at,updated_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$8,now(),now())`,[randomUUID(),...row]);
}

export async function checkTeamNotesHttp({db,restOrigin,sdkModule,north,south,sessions}){
  await seedTeamNotes(db,{north,south,sessions});
  const {createClient}=await import(pathToFileURL(sdkModule));
  const appClient=actor=>createClient(restOrigin,"fixture-anon-not-a-real-key",{
    accessToken:async()=>actor.token,
    global:{fetch:(request,init)=>{
      const route=new URL(request);
      if(route.origin!==restOrigin||route.pathname!=="/rest/v1/company_team_notes")throw Error("Unexpected non-fixture route");
      return fetch(restOrigin+route.pathname.slice(8)+route.search,{...init,redirect:"error",signal:AbortSignal.timeout(2500)});
    }},
  });
  const client=actor=>{
    const sdk=appClient(actor);
    return {auth:{getSession:async()=>({data:{session:{user:{id:actor.userId},access_token:actor.token}}})},
      from:sdk.from.bind(sdk)};
  };
  const read=(actor,company)=>loadCompanyTeamNotes({supabase:client(actor),contextProvider:{
    enabled:true,getSnapshot:()=>state,
  },});
  let state;
  const titles=async(actor,company)=>{
    state={userId:actor.userId,company:{active:{id:company}},gate:{companyId:company,role:"owner",allowed:true,decision:"open_dashboard"}};
    const result=await read(actor,company);return result.rows.map(row=>row.title);
  };
  assert.deepEqual(await titles(sessions[2],north),["North shared"]);
  assert.deepEqual(await titles(sessions[3],south),["South shared"]);
  assert.deepEqual(await titles(sessions[2],south),[]);
  assert.deepEqual(await titles(sessions[0],north),[]);
  const anonymous=await fetch(restOrigin+"/company_team_notes?select=id",{redirect:"error"});
  assert.equal(anonymous.status,401);
  await db.query("update public.company_memberships set status='inactive' where company_id=$1 and user_id=$2",[south,sessions[3].userId]);
  assert.deepEqual(await titles(sessions[3],south),[]);
  assert.deepEqual(await titles(sessions[2],north),["North shared"]);
  await db.query("update public.company_memberships set status='active' where company_id=$1 and user_id=$2",[south,sessions[3].userId]);
  console.log("Company shared notes through Auth/SDK/PostgREST: exact manager company only, private and task exclusions, anonymous and revoked denied.");
}
