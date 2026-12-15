// Browser requests use disposable loopback services; no real account, mail server, or hosted URL.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {once} from "node:events";
import {readFile,realpath} from "node:fs/promises";
import {registerHooks} from "node:module";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {buildCleanWorkspacePreview} from "./build-clean-workspace-preview.mjs";

const sdkUrl="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm";
const users=Object.freeze({email:"other-clean-browser@fixture.example.com",password:"Synthetic-Other1!"});

async function listening(server,port=0){
  server.listen(port,"127.0.0.1");await once(server,"listening");
  return "http://127.0.0.1:"+server.address().port;
}
const close=server=>new Promise(resolve=>server.close(()=>resolve()));

export async function checkCleanWorkspaceBrowser({dir,db,sdk,authOrigin,appOrigin,restOrigin,serviceToken,
  identityHandler,request,recipient,getConfirmationLink}){
  const file=async name=>realpath(process.env[name]??"/missing-local-dependency");
  const [{chromium},umd,exe]=await Promise.all([
    file("TEAMHUB_PLAYWRIGHT_MODULE").then(p=>import(pathToFileURL(p).href)),
    file("TEAMHUB_BROWSER_SUPABASE_SDK").then(p=>readFile(p,"utf8")),file("TEAMHUB_CHROMIUM"),
  ]);
  const key="sb_publishable_isolated_browser_fixture";
  const targets={auth:authOrigin,rest:restOrigin};
  const proxyCors={"Access-Control-Allow-Origin":appOrigin,"Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version, accept-profile, content-profile, prefer",
    "Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Expose-Headers":"content-range, location","Vary":"Origin"};
  let companyHandler,browser,app,backendOrigin,upstreamError;
  const gateway=createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,backendOrigin),origin=req.headers.origin;
      if((origin!==undefined&&origin!==appOrigin)||url.origin!==backendOrigin){res.writeHead(403).end();return;}
      if(req.method==="OPTIONS"){res.writeHead(204,proxyCors).end();return;}
      const match=/^\/(auth|rest)\/v1(\/.*)$/.exec(url.pathname);
      const headers=new Headers();
      for(const name of ["authorization","apikey","content-type","accept","accept-profile","content-profile","prefer"])
        if(req.headers[name])headers.set(name,req.headers[name]);
      if(origin)headers.set("origin",origin);
      const chunks=[];let length=0,body;
      if(req.method==="POST"){
        for await(const chunk of req){
          length+=chunk.length;
          if(length>65000){res.writeHead(413).end();return;}
          chunks.push(chunk);
        }
        body=Buffer.concat(chunks);
      }
      let response;
      if(match){
        response=await fetch(targets[match[1]]+match[2]+url.search,{method:req.method,headers,body,
          redirect:"manual",signal:AbortSignal.timeout(3500)});
      }else if(req.method==="POST"&&url.pathname==="/functions/v1/personal-identity"){
        response=await identityHandler(new Request(url,{method:"POST",headers,body}));
      }else if(req.method==="POST"&&url.pathname==="/functions/v1/company-create"&&companyHandler){
        response=await companyHandler(new Request(url,{method:"POST",headers,body}));
      }else{res.writeHead(404).end();return;}
      const outgoing={...proxyCors};
      for(const key of ["content-type","content-range","location"])if(response.headers.has(key))outgoing[key]=response.headers.get(key);
      res.writeHead(response.status,outgoing).end(Buffer.from(await response.arrayBuffer()));
    }catch(error){upstreamError=error;res.writeHead(500,proxyCors).end();}
  });
  let hooks,oldDeno;
  try{
    backendOrigin=await listening(gateway);
    const outDir=await buildCleanWorkspacePreview({outDir:join(dir,"browser-preview"),appOrigin,backendOrigin,publishableKey:key});
    app=createServer(async(req,res)=>{
      const path=new URL(req.url,appOrigin).pathname;
      const html=["/","/personal","/personal/confirm"].includes(path);
      const module=/^\/platform\/[a-z0-9-]+\.mjs$/.test(path);
      if(!html&&!module){res.writeHead(404).end();return;}
      try{
        const body=await readFile(join(outDir,html?"index.html":path.slice(1)));
        res.writeHead(200,{"content-type":html?"text/html":"text/javascript"}).end(body);
      }catch{res.writeHead(404).end();}
    });
    assert.equal(await listening(app,+new URL(appOrigin).port),appOrigin);
    // Load the same TypeScript Edge entry under a minimal Deno API shim and the installed SDK.
    // Only fixture settings are visible; the shim does not replace its Auth, RPC or validation logic.
    oldDeno=globalThis.Deno;
    const edgeUrl=new URL("../supabase/functions/company-create/index.ts",import.meta.url).href;
    hooks=registerHooks({resolve(specifier,context,nextResolve){
      if(specifier==="npm:@supabase/supabase-js@2"&&context.parentURL===edgeUrl)
        return {url:pathToFileURL(sdk).href,shortCircuit:true};
      return nextResolve(specifier,context);
    }});
    const env={TENANT_COMPANY_CREATION_ENABLED:"true",SUPABASE_URL:backendOrigin,SUPABASE_ANON_KEY:key,
      SUPABASE_SERVICE_ROLE_KEY:serviceToken};
    globalThis.Deno={serve:handler=>{companyHandler=handler;},env:{get:key=>env[key]}};
    await import(edgeUrl);
    assert.equal(typeof companyHandler,"function");
    browser=await chromium.launch({executablePath:exe,args:["--no-sandbox","--disable-background-networking"]});
    const newContext=async()=>{
      const ctx=await browser.newContext({serviceWorkers:"block",viewport:{width:390,height:844}});
      await ctx.routeWebSocket("**/*",socket=>socket.close());
      await ctx.route("**/*",route=>{
        const url=new URL(route.request().url());
        if(url.href===sdkUrl){
          const source=umd+"\nexport const createClient=supabase.createClient;";
          return route.fulfill({contentType:"text/javascript",body:source,headers:{"Access-Control-Allow-Origin":appOrigin}});
        }
        return [appOrigin,backendOrigin].includes(url.origin)?route.continue():route.abort();
      });
      return ctx;
    };
    const ctx=await newContext(),page=await ctx.newPage();
    page.setDefaultTimeout(8500);
    await page.goto(appOrigin);
    const btn=(name,p=page)=>p.getByRole("button",{name,exact:true});
    const field=(name,p=page)=>p.getByLabel(name,{exact:true});
    const password="Aa1!SyntheticBrowserOnly";
    const fillLogin=async (p,email,secret)=>{
      await field("البريد الإلكتروني",p).fill(email);
      await field("كلمة المرور",p).fill(secret);
    };
    await btn("أنشئ حساب شخصي").click();
    await field("اسم المستخدم").fill("browser-clean-owner");
    await fillLogin(page,recipient,password);
    await btn("أنشئ حساب").click();
    await page.getByText("افتح رسالة تأكيد البريد",{exact:false}).waitFor();
    assert.equal(await btn("أنشئ الشركة").count(),0);
    assert.equal((await request("/token?grant_type=password",{body:{email:recipient,password}})).status,400);
    const link=getConfirmationLink();
    assert.equal(link.origin,authOrigin);
    assert.equal(link.pathname,"/verify");
    assert.equal(link.searchParams.get("redirect_to"),appOrigin+"/personal/confirm");
    const verification=await fetch(link,{redirect:"manual",signal:AbortSignal.timeout(3500)});
    assert.ok([302,303,307].includes(verification.status));
    const redirected=new URL(verification.headers.get("location"));
    assert.equal(redirected.origin,appOrigin);
    assert.equal(redirected.pathname,"/personal/confirm");
    assert.ok(redirected.searchParams.get("code"));
    await page.goto(redirected.href);
    await page.getByText("لسه مش عضو في أي شركة نشطة.",{exact:true}).waitFor();
    assert.equal(new URL(page.url()).search,"");
    await field("اسم الشركة الجديدة").fill("Clean Browser Workspace");
    await field("معرّف الشركة بالإنجليزي").fill("clean-browser");
    await btn("أنشئ الشركة").click();
    await page.getByText("Clean Browser Workspace",{exact:true}).waitFor();
    const {rows}=await db.query(`select c.name,m.role,p.role as global_role,s.daily_report_deduction_enabled,
      (select count(*)::int from company_enabled_modules where company_id=c.id) as modules
      from companies c join company_memberships m on m.company_id=c.id
      join profiles p on m.user_id=p.id join company_workspace_settings s on s.company_id=c.id`);
    assert.deepEqual(rows,[{name:"Clean Browser Workspace",role:"owner",global_role:null,daily_report_deduction_enabled:false,modules:0}]);
    await btn("تسجيل الخروج").click();
    await btn("سجّل دخول").waitFor();
    await fillLogin(page,recipient,password);
    await btn("سجّل دخول").click();
    await page.getByText("Clean Browser Workspace",{exact:true}).waitFor();
    const second=await request("/admin/users",{bearer:serviceToken,body:{...users,email_confirm:true,
      user_metadata:{teamhub_personal_signup:true,username:"browser-second-user"}}});
    assert.ok(second.ok);
    const secondCtx=await newContext(),other=await secondCtx.newPage();
    await other.goto(appOrigin+"/personal");
    await btn("سجّل دخول",other).waitFor();
    await fillLogin(other,users.email,users.password);
    await btn("سجّل دخول",other).click();
    await other.getByText("لسه مش عضو في أي شركة نشطة.",{exact:true}).waitFor();
    assert.equal(await other.getByText("Clean Browser Workspace",{exact:true}).count(),0);
    assert.equal(upstreamError,undefined);
    console.log("Clean browser E2E: packaged mobile UI, real SDK and GoTrue PKCE via local SMTP, actual identity and company-create code, PostgREST/PG persistence, second account isolation; no hosted services.");
  }finally{
    await browser?.close();
    if(app?.listening)await close(app);
    if(gateway.listening)await close(gateway);
    hooks?.deregister();
    if(oldDeno===undefined)delete globalThis.Deno;else globalThis.Deno=oldDeno;
  }
}
