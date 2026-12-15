/** Runs only local synthetic Auth (SMTP capture), PostgREST and both clean migrations. */
import assert from "node:assert/strict";
import {readFile,mkdtemp,realpath,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {createServer} from "node:net";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createHmac,randomBytes} from "node:crypto";
import {pathToFileURL} from "node:url";
import {setTimeout as wait} from "node:timers/promises";
import {checkPersonalConfirmationNative} from "./check-personal-confirmation-native-fixture.mjs";
import {buildPersonalIdentityHandler} from "../supabase/functions/personal-identity/handler.mjs";
import {loadPersonalWorkspaces} from "../platform/personal-workspace-list.mjs";
import {checkCleanWorkspaceBrowser} from "./check-clean-workspace-browser-native.mjs";
const file=async name=>realpath(process.env[name]??"/missing-local-dependency");
const [embed,postgrest,binary,sdk]=await Promise.all(["TEAMHUB_TEST_EMBEDDED_POSTGRES_MODULE","TEAMHUB_TEST_POSTGREST_BINARY","TEAMHUB_TEST_GOTRUE_BINARY","TEAMHUB_TEST_SUPABASE_SDK_MODULE"].map(file));
if(process.getuid?.()===0)throw Error("Run as an unprivileged user.");
const {default:Embedded}=await import(pathToFileURL(embed).href);
const loopbackPort=()=>new Promise((resolve,reject)=>{
 const s=createServer();s.once("error",reject).listen(0,"127.0.0.1",()=>{const {port}=s.address();s.close(e=>e?reject(e):resolve(port));});
});
const dir=await mkdtemp(join(tmpdir(),"teamhub-clean-native-"));
const dbPort=await loopbackPort(),dbPassword=randomBytes(24).toString("hex"),secret=randomBytes(32).toString("hex");
const cluster=new Embedded({databaseDir:join(dir,"db"),port:dbPort,user:"fixture_operator",password:dbPassword,persistent:true,
 postgresFlags:["-c","listen_addresses=127.0.0.1","-c","unix_socket_directories="],onLog:()=>{}});
const connected=async(name,fn)=>{const db=cluster.getPgClient(name,"127.0.0.1");try{await db.connect();return await fn(db);}finally{await db.end();}};
const createToken=()=>{
 const part=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
 const t=part({alg:"HS256",typ:"JWT"})+"."+part({role:"service_role",exp:Math.floor(Date.now()/1000)+120});
 return t+"."+createHmac("sha256",secret).update(t).digest("base64url");
};
let started=false;
try{
 await cluster.initialise();await cluster.start();started=true;
 await connected("postgres",db=>db.query("create role anon;create role authenticated;create role service_role bypassrls;"));
 const browser=process.argv.includes("--browser");
 const options={binary,connected,loopbackPort,dbPort,dbPassword,secret,scratchDir:dir};
 const scenario=async({db,database,session,createClient,authOrigin,appOrigin,request,...extra})=>{
  for(const name of ["workspace_foundation","verified_workspace_onboarding"]){
   await db.query(await readFile(new URL("../supabase/clean-start/"+name+".sql",import.meta.url),"utf8"));
  }
  const password=randomBytes(24).toString("hex");
  await db.query(`create role fixture_clean_gateway noinherit login password '${password}';
     grant anon,authenticated,service_role to fixture_clean_gateway;
     grant usage on schema auth to authenticated;`);
  // Hosted Supabase provides these helpers; standalone GoTrue may not.
  await db.query(`do $setup$ begin
   if to_regprocedure('auth.uid()') is null then
    execute $body$create function auth.uid() returns uuid language sql stable as
      'select (current_setting(''request.jwt.claims'',true)::jsonb->>''sub'')::uuid'$body$;
   end if;
   if to_regprocedure('auth.jwt()') is null then
    execute $body$create function auth.jwt() returns jsonb language sql stable as
      'select current_setting(''request.jwt.claims'',true)::jsonb'$body$;
   end if;
  end $setup$;`);
  const port=await loopbackPort(),origin="http://127.0.0.1:"+port,serviceToken=createToken();
  const rest=spawn(postgrest,[],{env:{PGRST_DB_URI:`postgresql://fixture_clean_gateway:${password}@127.0.0.1:${dbPort}/${database}`,
   PGRST_DB_SCHEMAS:"public",PGRST_DB_ANON_ROLE:"anon",PGRST_DB_CONFIG:"false",PGRST_JWT_SECRET:secret,
   PGRST_SERVER_HOST:"127.0.0.1",PGRST_SERVER_PORT:String(port),PGRST_OPENAPI_MODE:"disabled"},stdio:["ignore","ignore","pipe"]});
  let failed=null,log="";
  rest.on("error",e=>{failed=e;});rest.stderr.setEncoding("utf8").on("data",s=>{log=(log+s).slice(-1800);});
  const routedFetch=(input,init)=>{
   const dest=new URL(input);
   if(dest.origin!==origin||!dest.pathname.startsWith("/rest/v1/"))throw Error("Non-fixture REST request");
   return fetch(origin+dest.pathname.slice(8)+dest.search,{...init,redirect:"error",signal:AbortSignal.timeout(2500)});
  };
  const service=createClient(origin,serviceToken,{accessToken:async()=>serviceToken,global:{fetch:routedFetch}});
  const asUser=token=>createClient(origin,"fixture-anon-not-a-real-key",{accessToken:async()=>token,global:{fetch:routedFetch}});
  const authLookup=async token=>{
   const result=await request("/user",{bearer:token});const data=await result.json();
   return result.ok?{data:{user:data}}:{error:data};
  };
  const handler=buildPersonalIdentityHandler({enabled:()=>true,provisionEnabled:()=>true,allowedOrigins:[appOrigin],
   getAuthClient:()=>({auth:{getUser:authLookup}}),getAccountClient:()=>service});
  const provision=async (token,source=appOrigin,body={action:"provision"})=>handler(new Request(appOrigin+"/fixture/profile",{
    method:"POST",headers:{Origin:source,Authorization:"Bearer "+token},body:JSON.stringify(body)}));
  const workspaceList=async actor=>loadPersonalWorkspaces({userId:actor.user.id,isCurrent:()=>true,
    supabase:{from:(...args)=>asUser(actor.access_token).from(...args),auth:{getSession:async()=>({data:{session:actor}})}}});
  try{
   let ready=false;
   for(let i=0;i<45&&!ready&&!failed&&rest.exitCode===null;i++){
    try{ready=!(await service.from("profiles").select("id").limit(1)).error;}catch{}
    if(!ready)await wait(150);
   }
   assert.ok(ready,log);
   if(browser){
    await checkCleanWorkspaceBrowser({dir,db,sdk,authOrigin,appOrigin,restOrigin:origin,serviceToken,
      identityHandler:handler,createClient,request,...extra});
    return;
   }
   assert.equal((await provision(session.access_token,"https://unapproved.example.invalid")).status,403);
   assert.equal((await provision("fixture-unverified-token")).status,401);
   const a=await provision(session.access_token);
   assert.equal(a.status,200);
   assert.equal((await a.json()).identity.userId,session.user.id);
   assert.deepEqual((await workspaceList(session))?.items,[]);
   const args={p_user_id:session.user.id,p_name:"Fixture Alpha Workspace",p_slug:"fixture-alpha",p_display_name:null};
   assert.ok((await asUser(session.access_token).rpc("create_company_workspace",args)).error);
   // Exact DB adapter and provisioned Auth actor, independent of hosted Functions.
   const created=await service.rpc("create_company_workspace",args);
   assert.equal(created.error,null);
   const company=created.data.company;
   assert.deepEqual((await workspaceList(session))?.items.map(x=>x.id),[company.id]);
   const {rows:[settings]}=await db.query("select timezone,late_check_in_enabled,daily_report_deduction_enabled from company_workspace_settings where company_id=$1",[company.id]);
   assert.deepEqual(settings,{timezone:"UTC",late_check_in_enabled:false,daily_report_deduction_enabled:false});
   const {rows:[modules]}=await db.query("select count(*)::int n from company_enabled_modules");
   assert.equal(modules.n,0);
   const body={email:"separate-clean-fixture@fixture.example.com",password:"Aa0!"+randomBytes(12).toString("hex"),email_confirm:true};
   const other=await request("/admin/users",{bearer:serviceToken,body});assert.ok(other.ok);
   const logged=await request("/token?grant_type=password",{body:{email:body.email,password:body.password}});
   assert.ok(logged.ok);const otherSession=await logged.json();
   assert.deepEqual((await asUser(otherSession.access_token).from("companies").select("id").eq("id",company.id)).data,[]);
   console.log("Clean startup verified: SMTP capture and PKCE confirmation, existing identity handler, independent workspace list, one neutral owner workspace, no anonymous access or cross-account reads (all loopback).");
  }finally{if(!failed&&rest.exitCode===null&&rest.signalCode===null){const done=once(rest,"exit");rest.kill();await done;}}
 };
 await checkPersonalConfirmationNative({...options,...(browser?{browserScenario:scenario}:{})},sdk,postgrest,scenario);
}finally{if(started)await cluster.stop();await rm(dir,{recursive:true,force:true});}
