// TEAMHUB_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs node tests/personal-account-browser.mjs
import assert from "node:assert/strict";
import {access,mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {buildStagingPreview} from "../scripts/build-staging-preview.mjs";

import {buildCleanWorkspacePreview} from "../scripts/build-clean-workspace-preview.mjs";

const {chromium}=await import(pathToFileURL(resolve(process.env.TEAMHUB_PLAYWRIGHT_MODULE??"node_modules/playwright-core/index.mjs")).href);
const artifacts=await mkdtemp(join(tmpdir(),"teamhub-personal-test-"));
const appOrigin="http://127.0.0.1:19301",backendOrigin="http://127.0.0.1:19302";
const settings={appOrigin,backendOrigin,publishableKey:"sb_publishable_synthetic_personal_browser_fixture"};
const off=join(artifacts,"off"),on=join(artifacts,"on"),withCompanies=join(artifacts,"companies"),withCreation=join(artifacts,"creation"),withModules=join(artifacts,"modules"),withReportsSetting=join(artifacts,"reports-setting"),withCommission=join(artifacts,"commission"),withCommissionReview=join(artifacts,"commission-review"),withTargets=join(artifacts,"targets"),withTargetSave=join(artifacts,"target-save"),withEditor=join(artifacts,"editor"),withSaleTypes=join(artifacts,"sale-types"),withInbox=join(artifacts,"inbox"),withSharedCv=join(artifacts,"sharedcv"),withSend=join(artifacts,"send"),withCvSend=join(artifacts,"cvsend");
const sdkUrl="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm";
const sdk=`
export function createClient(url,key,{auth}){
  if(url!==${JSON.stringify(backendOrigin)}||!key.includes("synthetic")||
    auth.storageKey!=="teamhub-personal-auth-127.0.0.1:19302"||auth.flowType!=="pkce")throw new Error("Unexpected auth configuration");
  const userId="00000000-0000-4000-8000-000000000001";
  const user={id:userId,is_anonymous:false};
  const listeners=new Set(),subscribed=(...args)=>listeners.forEach(fn=>fn(...args));
  let session=JSON.parse(sessionStorage.getItem("fixture-session")??"null"),
    provisioned=sessionStorage.getItem("fixture-provisioned")==="true";
  const loadCv=()=>JSON.parse(localStorage.getItem("fixture-cv")??'{"fields":{},"public_fields":[],"has_image":false,"image_public":false}');
  window.fixtureCalls=[];
  window.fixtureSaleTypeCalls=[];
  const reportsRows=new Map();
  window.refreshFixtureCommissionSession=()=>{session={...session,access_token:"fixture-refreshed"};subscribed("TOKEN_REFRESHED",session);};
  return {auth:{
    async getSession(){return {data:{session}};},
    onAuthStateChange(fn){listeners.add(fn);return {data:{subscription:{unsubscribe(){listeners.delete(fn);}}}};},
    async signUp(opts){
      fixtureCalls.push(["signup",opts.options]);
      sessionStorage.setItem("fixture-confirmation","pending");
      return {data:{session:null}};
    },
    async exchangeCodeForSession(code){
      fixtureCalls.push(["exchange",code,location.pathname,location.search]);
      if(code!=="fixture-code"||sessionStorage.getItem("fixture-confirmation")!=="pending")
        return {error:new Error("Invalid verification code")};
      sessionStorage.removeItem("fixture-confirmation");
      session={user,access_token:"fixture-same-user"};
      sessionStorage.setItem("fixture-session",JSON.stringify(session));
      subscribed("SIGNED_IN",session);
      return {data:{session}};
    },
    async signInWithPassword({email,password}){
      if(!provisioned||email!=="fixture@example.invalid"||password!=="Fixture-password1")return {error:new Error("Invalid fixture login")};
      session={user,access_token:"fixture-same-user"};
      sessionStorage.setItem("fixture-session",JSON.stringify(session));
      return {data:{session}};
    },
    async signOut(){sessionStorage.removeItem("fixture-session");session=null;subscribed("SIGNED_OUT",null);return {};},
  }, async rpc(name,args){
    const {p_company,p_month}=args;
    if(name==="append_reviewed_company_commission_policy"){
      if(!session)throw Error("Unexpected signed-out commission change");
      fixtureCalls.push(["commission-write",args]);
      if(window.fixtureCommissionConflict)return {error:{code:"PT409"}};
      return {data:{company_id:p_company,effective_month:p_month,policy:args.p_mode}};
    }
    if(name!=="read_company_commission_policy_summary"||!session)throw Error("Unexpected commission request");
    fixtureCalls.push(["commission-summary",p_company,p_month]);
    const north=p_company.endsWith("002");
    if(north&&window.fixtureCommissionDelay)await window.fixtureCommissionDelay;
    if(window.fixtureCommissionDenied)return {error:{code:"42501"}};
    const enabled=north;
    return {data:{company_id:p_company,month:p_month,sales_enabled:true,targets_enabled:false,commissions_enabled:enabled,
      ...(enabled?{policy:"flat",effective_month:p_month==="2027-02-01"?"2027-01-01":p_month,rate:p_month==="2027-01-01"?1.5:2.5}:{policy:"disabled"})}};
  }, from(table){
    if(table!=="company_memberships")throw new Error("Unexpected table: "+table);
    const filters=[];let projection,roles;
    return {
      select(fields){projection=fields;return this;},
      eq(key,value){filters.push([key,value]);return this;},
      in(key,value){if(key!=="role")throw new Error("Unexpected role scope");roles=value;return this;},
      order(key){if(key!=="company_id")throw new Error("Unexpected ordering");return this;},
      async limit(value){
        if(projection==="role,companies!inner(company_enabled_modules(module_key,enabled))"){
          const company=filters[1]?.[1];
          if(value!==2||JSON.stringify(roles)!=='["owner","admin"]'||JSON.stringify(filters)!==
            JSON.stringify([["user_id",userId],["company_id",company],["status","active"],["companies.status","active"]]))
            throw new Error("Unexpected module scope");
          fixtureCalls.push(["module-status",company]);
          if(company.endsWith("002")&&window.fixtureModulesDelay)await window.fixtureModulesDelay;
          if(window.fixtureModulesDenied||!company.endsWith("002")&&!company.endsWith("004"))return {data:[]};
          return {data:[{role:"owner",companies:{company_enabled_modules:company.endsWith("002")?
            [{module_key:"sales",enabled:true}]:[{module_key:"attendance",enabled:true}]}}]};
        }
        fixtureCalls.push(["workspace-list"]);
        if(!["companies!inner(id,name)","role,companies!inner(id,name)"].includes(projection)||value!==101||
          JSON.stringify(filters)!==JSON.stringify([["user_id",userId],["status","active"],["companies.status","active"]]))
          throw new Error("Unexpected workspace scope");
        if(window.fixtureDelay)await window.fixtureDelay;
        if(window.fixtureDeny)return {error:{code:"42501"}};
        const data=sessionStorage.getItem("fixture-joined") ? [2,3].map((i)=>({
          companies:{id:"00000000-0000-4000-8000-00000000000"+i,name:"Fixture company "+i},
        })):[];
        const created=JSON.parse(sessionStorage.getItem("fixture-company")??"null");
        if(created)data.push({companies:{id:created.id,name:created.name}});
        if(projection.startsWith("role,"))for(const row of data)row.role=row.companies.id.endsWith("003")?"member":"owner";
        return {data};
      },
    };
  }, functions:{
    async invoke(name,{body,headers}){
      fixtureCalls.push([name,body.action??"verify",headers.Authorization]);
      if(headers.Authorization!=="Bearer fixture-same-user")throw new Error("Unexpected bearer");
      if(name==="personal-identity"){
        if(!provisioned&&body.action==="provision"&&!body.username)return {error:{context:Response.json(
          {code:"PERSONAL_USERNAME_UNAVAILABLE"},{status:409})}};
        if(body.action==="provision"&&body.username==="fixture-chosen"){provisioned=true;sessionStorage.setItem("fixture-provisioned","true");}
        if(!provisioned)return {error:{context:Response.json({code:"PERSONAL_IDENTITY_UNAVAILABLE"},{status:403})}};
        return {data:{success:true,identity:{userId,accountStatus:"active",emailVerified:true,anonymous:false}}};
      }
      if(name==="personal-cv"){
        if(body.action==="get"&&window.fixtureCvUnavailable)return {error:new Error("Synthetic private CV unavailable")};
        let current=loadCv(),image=localStorage.getItem("fixture-image");
        if(body.action==="save"){
          if(Object.hasOwn(body,"image")){
            image=body.image;
            if(image)localStorage.setItem("fixture-image",image);
            else localStorage.removeItem("fixture-image");
          }
          current={fields:body.fields,public_fields:body.public_fields,has_image:!!image,image_public:body.image_public};
          localStorage.setItem("fixture-cv",JSON.stringify(current));
        }
        if(body.action==="image")return {data:{success:true,image_base64:image}};
        if(body.action==="save"||body.action==="get")return {data:{success:true,profile:current}};
      }
      if(name==="company-invitations"&&body.action==="accept"&&body.token==="a".repeat(64)){
        sessionStorage.setItem("fixture-joined","true");
        return {data:{success:true,membership:{company_id:"00000000-0000-4000-8000-000000000002",role:"member",team_id:null,status:"accepted"}}};
      }
      if(name==="company-create"){
        if(body.slug==="unavailable")return {error:{context:Response.json({code:"COMPANY_CREATION_NOT_ENABLED"},{status:403})}};
        if(sessionStorage.getItem("fixture-company"))return {error:{context:Response.json({code:"SLUG_TAKEN"},{status:409})}};
        if(window.fixtureCreateDelay)await window.fixtureCreateDelay;
        if(body.slug!=="new-fixture"||body.name!=="New Fixture Workspace")throw new Error("Unexpected creation input");
        const company={id:"00000000-0000-4000-8000-000000000004",name:body.name,slug:body.slug,status:"active"};
        sessionStorage.setItem("fixture-company",JSON.stringify(company));
        return {data:{success:true,company,membership:{company_id:company.id,user_id:userId,role:"owner",status:"active"}}};
      }
      if(name==="company-public-page-editor"){
        const north=body.company_id.endsWith("002"),south=body.company_id.endsWith("004");
        if(!north&&!south||window.fixtureEditorDeny)return {error:{context:Response.json({code:"EDITOR_UNAVAILABLE"},{status:403})}};
        if(north&&window.fixtureEditorDelay)await window.fixtureEditorDelay;
        const key="fixture-editor:"+body.company_id;
        const page=JSON.parse(sessionStorage.getItem(key)??"null")??
          {company_id:body.company_id,slug:north?"north":"south",revision:null,name:null,summary:null,published:false};
        if(body.action==="get")return {data:page};
        if(body.revision!==page.revision||window.fixtureEditorConflict)
          return {error:{context:Response.json({code:"RELOAD_PUBLIC_PAGE"},{status:409})}};
        if(body.action==="save"){page.name=body.name;page.summary=body.summary;}
        page.revision=crypto.randomUUID();page.published=body.action==="publish";
        sessionStorage.setItem(key,JSON.stringify(page));
        return {data:page};
      }
      if(name==="company-reports-setting"){
        const north=body.company_id.endsWith("002"),south=body.company_id.endsWith("004");
        if(!north&&!south||window.fixtureReportsDenied===body.company_id)return {error:{context:Response.json({}, {status:403})}};
        const state=reportsRows.get(body.company_id)??(north?{enabled:true,changed_at:"2026-12-01T00:00:00.123456+00:00"}:
          {enabled:null,changed_at:null});
        const common={company_id:body.company_id,module_key:"reports"};
        if(body.action==="read"){
          if(Object.keys(body).sort().join(",")!=="action,company_id")throw Error("Unexpected Reports read");
          if(north&&window.fixtureReportsDelay)await window.fixtureReportsDelay;
          return {data:{...common,...state}};
        }
        fixtureCalls.push(["reports-write",body]);
        if(body.action!=="save"||Object.keys(body).sort().join(",")!=="action,company_id,confirmed,enabled,expected_changed_at,expected_enabled"||
          body.confirmed!==true)throw Error("Unexpected Reports write");
        if(window.fixtureReportsConflict||body.expected_enabled!==state.enabled||body.expected_changed_at!==state.changed_at)
          return {error:{context:Response.json({}, {status:409})}};
        const updated={enabled:body.enabled,changed_at:north?"2026-12-01T00:00:01.111111+00:00":"2026-12-01T00:00:01.222222+00:00"};
        reportsRows.set(body.company_id,updated);
        if(window.fixtureReportsLost)return {error:new Error("Fixture reports save reply lost")};
        return {data:{...common,...updated,changed:true}};
      }
      if(name==="company-monthly-target-save"){
        fixtureCalls.push(["target-save",body]);
        if(body.confirmed!==true||Object.keys(body).sort().join(",")!=="company_id,confirmed,employee_id,expected_amount,month,proposed_amount")
          throw Error("Unexpected target save request");
        if(window.fixtureTargetSaveDelay)await window.fixtureTargetSaveDelay;
        if(window.fixtureTargetSaveConflict)return {error:{context:Response.json({code:"TARGET_REVIEW_REQUIRED"},{status:409})}};
        if(window.fixtureTargetSaveUnconfirmed)return {error:new Error("Fixture lost reply")};
        return {data:{company_id:body.company_id,employee_id:body.employee_id,month:body.month,
          amount:body.proposed_amount,changed:body.expected_amount!==body.proposed_amount}};
      }
      if(name==="company-monthly-target-review"){
        const north=body.company_id.endsWith("002"),south=body.company_id.endsWith("004");
        if(!north&&!south)throw Error("Unexpected target scope");
        const staffId="00000000-0000-4000-8000-000000000010";
        const staff2="00000000-0000-4000-8000-000000000011";
        if(body.action==="list_members"){
          if(Object.keys(body).sort().join(",")!=="action,after,company_id,month"||body.after!==null)throw Error("Unexpected picker scope");
          fixtureCalls.push(["target-staff",body.company_id,body.month]);
          if(north&&window.fixtureTargetListDelay)await window.fixtureTargetListDelay;
          return {data:{company_id:body.company_id,month:body.month,after:null,state:"ready",next_after:null,
            members:north?[{id:staffId,label:"Fixture Target Employee"},{id:staff2,label:"Fixture Second Employee"}]:[]}};
        }
        const expected=body.employee_id?"company_id,employee_id,month":"company_id,month";
        if(Object.keys(body).sort().join(",")!==expected||
          (body.employee_id&&(!north||![staffId,staff2].includes(body.employee_id))))throw Error("Unexpected target review");
        fixtureCalls.push(["target-read",body.company_id,body.month,body.employee_id??null]);
        if(north&&window.fixtureTargetDelay)await window.fixtureTargetDelay;
        if(window.fixtureTargetDenied)return {error:{context:Response.json({code:"TARGET_REVIEW_UNAVAILABLE"},{status:403})}};
        const state=south?"unset":body.month==="2027-02-01"?"closed":"ready";
        return {data:{company_id:body.company_id,month:body.month,employee_id:body.employee_id??null,state,
          amount:state==="ready"?(body.employee_id?(body.employee_id===staffId?"123.45":"234.56"):"999999999999.99"):null}};
      }
      if(name==="company-sale-type-editor"){
        window.fixtureSaleTypeCalls.push(body);
        const key="fixture-sale-types:"+body.company_id;
        if(!body.company_id.endsWith("002")&&!body.company_id.endsWith("004"))
          throw Error("Unexpected company scope");
        if(window.fixtureSaleTypesDenied)return {error:{context:Response.json({code:"EDITOR_UNAVAILABLE"},{status:403})}};
        if(body.company_id.endsWith("002")&&window.fixtureSaleTypesDelay)await window.fixtureSaleTypesDelay;
        const types=JSON.parse(sessionStorage.getItem(key)??"[]");
        if(body.action==="list")return {data:{company_id:body.company_id,types}};
        if(window.fixtureSaleTypesConflict)return {error:{context:Response.json({code:"REFRESH_CATEGORIES"},{status:409})}};
        let row;
        if(body.action==="create"){
          row={id:crypto.randomUUID(),revision:crypto.randomUUID(),label:body.label,code:body.code,active:true};types.push(row);
        }else{
          row=types.find(x=>x.id===body.type_id&&x.revision===body.revision&&x.active);
          if(!row)throw Error("Bad revision");
          if(body.action==="rename")row.label=body.label;
          else if(body.action==="retire")row.active=false;
          else throw Error("Unexpected action");
          row.revision=crypto.randomUUID();
        }
        sessionStorage.setItem(key,JSON.stringify(types));
        return {data:{company_id:body.company_id,type:row}};
      }
      if(name==="company-interest-inbox"){
        if(Object.keys(body).sort().join(",")!=="before,company_id")throw Error("Unexpected inbox request");
        const north=body.company_id.endsWith("002"),south=body.company_id.endsWith("004");
        if(!north&&!south||window.fixtureInboxDeny)return {error:{context:Response.json({code:"INBOX_UNAVAILABLE"},{status:403})}};
        if(north&&window.fixtureInboxDelay)await window.fixtureInboxDelay;
        const date="2026-12-12T20:00:00.123456+00:00";
        const row=i=>({request_id:"00000000-0000-4000-8000-"+String(100-i).padStart(12,"0"),
          message:i===0?"<b>Synthetic message</b>":"Synthetic message "+i,created_at:date,applicant_id:"not in the panel"});
        if(south)return {data:{company_id:body.company_id,entries:[],next:null}};
        if(body.before!==null){
          if(body.before.request_id!==row(24).request_id||body.before.created_at!==date)throw Error("Changed inbox cursor");
          return {data:{company_id:body.company_id,entries:[row(25)],next:null}};
        }
        return {data:{company_id:body.company_id,entries:Array.from({length:25},(_,i)=>row(i)),
          next:{request_id:row(24).request_id,created_at:date}}};
      }
      if(name==="company-interest-shared-cv"){
        if(Object.keys(body).sort().join(",")!=="company_id,request_id"||!body.company_id.endsWith("002"))
          throw Error("Unexpected shared CV request");
        if(window.fixtureSharedDelay)await window.fixtureSharedDelay;
        if(window.fixtureSharedDeny)return {error:{context:Response.json({code:"SHARED_CV_UNAVAILABLE"},{status:403})}};
        return {data:{company_id:window.fixtureSharedWrong?"00000000-0000-4000-8000-000000000004":body.company_id,
          request_id:body.request_id,fields:body.request_id.endsWith("100")?{skills:"<b>Shared fixture</b>"}:{}}};
      }
      if(name==="company-interest-submit"){
        const receipt={request_id:"00000000-0000-4000-8000-000000000009",slug:body.slug};
        if(body.slug==="south"){
          if(body.message!=="CV consent fixture"||Object.keys(body.reviewed_cv??{}).join(",")!=="skills")
            throw Error("Unexpected share selection");
          const snapshot=JSON.parse(localStorage.getItem("fixture-cv")).fields;
          if(body.reviewed_cv.skills!==snapshot.skills)
            return {error:{context:Response.json({code:"REVIEW_CV_AGAIN"},{status:412})}};
          return {data:receipt};
        }
        if(JSON.stringify(body)!==JSON.stringify({slug:"north",message:"Synthetic text only"}))throw Error("Wrong target or fields");
        if(!window.fixtureSendAttempts){window.fixtureSendAttempts=1;return {data:{...receipt,slug:"south"}};}
        return {data:receipt};
      }
      throw new Error("Unexpected synthetic request: "+name);
    },
  }};
}
`;

let browser;
try{
  await buildStagingPreview({outDir:off,...settings});
  await assert.rejects(access(join(off,"personal.html")),{code:"ENOENT"});
  assert.doesNotMatch(await readFile(join(off,"index.html"),"utf8"),/href="\/personal"/);
  await buildStagingPreview({outDir:on,personalSignupEnabled:true,...settings});
  assert.match(await readFile(join(on,"index.html"),"utf8"),/href="\/personal"/);
  assert.match(await readFile(join(on,"_redirects"),"utf8"),/\/personal\/confirm \/personal.html 200/);
  await buildStagingPreview({outDir:withCompanies,personalSignupEnabled:true,personalWorkspaceListEnabled:true,...settings});
  await buildStagingPreview({outDir:withCreation,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalCompanyCreateEnabled:true,...settings});
  await buildStagingPreview({outDir:withModules,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalCompanyCreateEnabled:true,personalWorkspaceModulesEnabled:true,...settings});
  await buildStagingPreview({outDir:withReportsSetting,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalWorkspaceReportsSettingEnabled:true,...settings});
  await buildStagingPreview({outDir:withCommission,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalWorkspaceCommissionSummaryEnabled:true,...settings});
  await buildStagingPreview({outDir:withCommissionReview,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalWorkspaceCommissionSummaryEnabled:true,personalWorkspaceCommissionReviewEnabled:true,...settings});
  await buildStagingPreview({outDir:withTargets,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalWorkspaceTargetReviewEnabled:true,personalWorkspaceEmployeeTargetReviewEnabled:true,...settings});
  await buildStagingPreview({outDir:withTargetSave,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalWorkspaceTargetReviewEnabled:true,personalWorkspaceEmployeeTargetReviewEnabled:true,personalWorkspaceTargetSaveEnabled:true,...settings});
  await buildStagingPreview({outDir:withEditor,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalWorkspaceModulesEnabled:true,personalWorkspacePublicEditorEnabled:true,...settings});
  await buildStagingPreview({outDir:withSaleTypes,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalWorkspaceSaleTypesEnabled:true,...settings});
  await buildStagingPreview({outDir:withInbox,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalWorkspaceInterestInboxEnabled:true,...settings});
  await buildStagingPreview({outDir:withSharedCv,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    personalWorkspaceInterestInboxEnabled:true,personalWorkspaceInterestSharedCvEnabled:true,...settings});
  await buildStagingPreview({outDir:withSend,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    publicCompanyDirectoryEnabled:true,personalCompanyInterestSendEnabled:true,...settings});
  await buildStagingPreview({outDir:withCvSend,personalSignupEnabled:true,personalWorkspaceListEnabled:true,
    publicCompanyDirectoryEnabled:true,personalCompanyInterestSendEnabled:true,personalCompanyInterestCvEnabled:true,...settings});
  const clean=await buildCleanWorkspacePreview({outDir:join(artifacts,"clean"),...settings});
  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM??"/usr/bin/chromium",
    args:["--no-sandbox","--disable-background-networking"]});
  const context=await browser.newContext({serviceWorkers:"block"});
  let requests=0,artifact=on;
  await context.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.href===sdkUrl){requests++;return route.fulfill({contentType:"text/javascript",body:sdk,
      headers:{"Access-Control-Allow-Origin":appOrigin}});}
    if(url.origin===backendOrigin&&url.pathname==="/functions/v1/public-company-directory"){
      assert.equal(route.request().headers().authorization,undefined);
      const headers={"Access-Control-Allow-Origin":appOrigin,"Access-Control-Allow-Headers":"apikey,content-type"};
      if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
      const {action,slug}=route.request().postDataJSON();
      if(action!=="page"||!["north","south","hidden-fixture"].includes(slug))return route.abort();
      return route.fulfill(slug==="hidden-fixture"?{status:404,headers,json:{code:"PUBLIC_PAGE_NOT_FOUND"}}:
        {headers,json:{page:{slug,name:slug==="north"?"North Public Fixture":"South Public Fixture",summary:"Fixture"}}});
    }
    if(url.origin!==appOrigin)return route.abort();
    if(artifact===clean&&!url.pathname.startsWith("/platform/")){
      const supported=["/","/personal","/personal/confirm"].includes(url.pathname);
      return route.fulfill({status:supported?200:404,contentType:"text/html",
        body:await readFile(join(clean,supported?"index.html":"404.html"),"utf8")});
    }
    if(url.pathname==="/companies.html")return route.fulfill({contentType:"text/html",
      body:await readFile(join(artifact,"companies.html"),"utf8")});
    if(/^\/personal(?:\/confirm)?$/.test(url.pathname)){
      return route.fulfill({contentType:"text/html",body:await readFile(join(artifact,"personal.html"),"utf8")});
    }
    if(!/^\/platform\/[a-z-]+\.mjs$/.test(url.pathname))return route.abort();
    return route.fulfill({contentType:"text/javascript",body:await readFile(join(artifact,url.pathname.slice(1)),"utf8")});
  });
  await context.routeWebSocket("**/*",socket=>socket.close());
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(appOrigin+"/personal");
  await page.getByRole("button",{name:"أنشئ حساب شخصي",exact:true}).click();
  await page.getByLabel("اسم المستخدم",{exact:true}).fill("Fixture");
  await page.getByLabel("البريد الإلكتروني",{exact:true}).fill("fixture@example.invalid");
  await page.getByLabel("كلمة المرور",{exact:true}).fill("Fixture-password1");
  await page.getByRole("button",{name:"أنشئ حساب",exact:true}).click();
  await page.getByText("افتح رسالة تأكيد البريد",{exact:false}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"السيرة المهنية"}).count(),0);
  assert.deepEqual(await page.evaluate(()=>window.fixtureCalls),[["signup",{
    data:{teamhub_personal_signup:true,username:"fixture"},emailRedirectTo:appOrigin+"/personal/confirm",
  }]]);

  await page.goto(appOrigin+"/personal/confirm?code=fixture-code");
  await page.getByLabel("اختار اسم مستخدم تاني",{exact:true}).fill("Fixture-Chosen");
  await page.getByRole("button",{name:"احفظ الاسم",exact:true}).click();
  await page.getByRole("heading",{name:"السيرة المهنية",exact:true}).waitFor();
  assert.equal(new URL(page.url()).search,"");
  const sameUser="Bearer fixture-same-user";
  assert.deepEqual(await page.evaluate(()=>window.fixtureCalls),[
    ["exchange","fixture-code","/personal",""],
    ["personal-identity","verify",sameUser],
    ["personal-identity","provision",sameUser],
    ["personal-identity","provision",sameUser],
    ["personal-cv","get",sameUser],
  ]);

  const biography=page.getByLabel("النبذة",{exact:true});
  await biography.fill("Synthetic biography");
  async function choosePhoto(color){
    const data=await page.evaluate(color=>{
      const canvas=document.createElement("canvas");canvas.width=32;canvas.height=32;
      const ctx=canvas.getContext("2d");ctx.fillStyle=color;ctx.fillRect(0,0,32,32);
      return canvas.toDataURL("image/png").split(",")[1];
    },color);
    await page.locator('input[type="file"]').setInputFiles({
      name:"photo.png",mimeType:"image/png",buffer:Buffer.from(data,"base64"),
    });
    await page.getByRole("img",{name:"معاينة الصورة المختارة"}).waitFor();
  }
  const save=()=>page.getByRole("button",{name:"حفظ السيرة والخصوصية",exact:true}).click();
  await choosePhoto("red");
  await save();
  await page.getByText("تم حفظ السيرة والخصوصية.",{exact:true}).waitFor();
  const firstPhoto=await page.evaluate(()=>localStorage.getItem("fixture-image"));
  assert.ok(firstPhoto);
  await page.reload();
  await page.waitForFunction(()=>[...document.querySelectorAll("textarea")].some(input=>input.value==="Synthetic biography"));
  assert.equal(await biography.inputValue(),"Synthetic biography");
  await choosePhoto("blue");
  await save();
  await page.getByText("تم حفظ السيرة والخصوصية.",{exact:true}).waitFor();
  assert.notEqual(await page.evaluate(()=>localStorage.getItem("fixture-image")),firstPhoto);
  assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("fixture-cv")).public_fields),[]);

  assert.equal(await page.getByRole("heading",{name:"شركاتي",exact:true}).count(),0);
  artifact=withCompanies;
  await page.reload();
  await page.getByText("لسه مش عضو في أي شركة نشطة.",{exact:true}).waitFor();
  await page.getByLabel("رابط الدعوة",{exact:true}).fill(appOrigin+"/invite?token="+"a".repeat(64));
  await page.getByRole("button",{name:"اقبل الدعوة",exact:true}).click();
  await page.getByText("الدعوة اتقبلت على نفس حسابك.",{exact:true}).waitFor();
  await page.getByText("Fixture company 2",{exact:true}).waitFor();
  await page.getByText("Fixture company 3",{exact:true}).waitFor();
  assert.deepEqual((await page.evaluate(()=>window.fixtureCalls)).slice(-2),[["company-invitations","accept",sameUser],["workspace-list"]]);
  assert.equal(await page.getByLabel("رابط الدعوة",{exact:true}).inputValue(),"");
  assert.equal(await page.getByRole("heading",{name:"إنشاء شركة",exact:true}).count(),0);
  artifact=withCreation;
  await page.reload();
  await page.getByText("Fixture company 2",{exact:true}).waitFor();
  const createName=page.getByLabel("اسم الشركة الجديدة",{exact:true});
  const createSlug=page.getByLabel("معرّف الشركة بالإنجليزي",{exact:true});
  const createButton=page.getByRole("button",{name:"أنشئ الشركة",exact:true});
  await createName.fill("New Fixture Workspace");
  await createSlug.fill("unavailable");
  await createButton.click();
  await page.getByText("إنشاء الشركة مش متاح للحساب ده في المعاينة.",{exact:true}).waitFor();
  await createSlug.fill("new-fixture");
  await page.evaluate(()=>{window.fixtureCreateDelay=new Promise(resolve=>window.releaseCompany=resolve);});
  await createButton.click();
  await page.getByText("بنعمل الشركة…",{exact:true}).waitFor();
  assert.equal(await createButton.isDisabled(),true);
  await page.evaluate(()=>window.releaseCompany());
  await page.getByText("الشركة اتعملت. الشركة المختارة ما اتغيّرتش.",{exact:true}).waitFor();
  await page.getByText("New Fixture Workspace",{exact:true}).waitFor();
  assert.equal(await createName.inputValue(),"");
  await createName.fill("New Fixture Workspace");
  await createSlug.fill("new-fixture");
  await createButton.click();
  await page.getByText("المعرّف مستخدم.",{exact:false}).waitFor();
  assert.equal(await page.getByText("New Fixture Workspace",{exact:true}).count(),1);
  assert.deepEqual(await page.evaluate(()=>window.fixtureCalls.filter(c=>c[0]==="company-create").map(c=>c[2])),
    [sameUser,sameUser,sameUser]);
  assert.equal(await page.getByRole("button",{name:/حالة أنظمة/}).count(),0);
  artifact=withModules;
  await page.reload();
  const firstModules=page.getByRole("button",{name:"حالة أنظمة: Fixture company 2",exact:true});
  const secondModules=page.getByRole("button",{name:"حالة أنظمة: New Fixture Workspace",exact:true});
  await firstModules.waitFor();
  await page.setViewportSize({width:360,height:800});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.getByRole("button",{name:"حالة أنظمة: Fixture company 3",exact:true}).count(),0);
  assert.equal(await page.getByText("المبيعات: مفعّل",{exact:true}).count(),0);
  await firstModules.click();
  await page.getByText("المبيعات: مفعّل",{exact:true}).waitFor();
  await page.getByText("العمولات: غير مفعّل",{exact:true}).waitFor();
  await page.evaluate(()=>{window.fixtureModulesDelay=new Promise(done=>window.releaseModule=done);});
  await firstModules.click();
  await page.waitForFunction(()=>window.fixtureCalls.filter(([kind])=>kind==="module-status").length===2);
  await secondModules.click();
  await page.getByText("الحضور: مفعّل",{exact:true}).waitFor();
  await page.evaluate(()=>window.releaseModule());
  await page.getByText("المبيعات: غير مفعّل",{exact:true}).waitFor();
  assert.equal(await page.getByText("المبيعات: مفعّل",{exact:true}).count(),0);
  await page.evaluate(()=>{window.fixtureModulesDenied=true;});
  await secondModules.click();
  await page.getByText("حالة الأنظمة مش متاحة.",{exact:false}).waitFor();
  assert.equal(await page.getByText("الحضور: مفعّل",{exact:true}).count(),0);
  assert.equal(await page.getByRole("button",{name:/إدارة الصفحة/}).count(),0);
  assert.equal(await page.getByRole("button",{name:/إعدادات العمولات:/}).count(),0);
  assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(([kind])=>kind==="commission-summary").length),0);
  assert.equal(await page.getByRole("button",{name:/إعداد التقارير:/}).count(),0);
  artifact=withReportsSetting;
  await page.reload();
  const northReports=page.getByRole("button",{name:"إعداد التقارير: Fixture company 2",exact:true});
  const southReports=page.getByRole("button",{name:"إعداد التقارير: New Fixture Workspace",exact:true});
  const reportCard=page.locator("[data-personal-company-reports-setting]");
  const confirmReports=reportCard.getByRole("button",{name:"أكّد حفظ الإعداد",exact:true});
  const refreshReports=reportCard.getByRole("button",{name:"حدّث حالة التقارير",exact:true});
  const disableReports=reportCard.getByRole("button",{name:"راجع إيقاف التقارير",exact:true});
  const enableReports=reportCard.getByRole("button",{name:"راجع تشغيل التقارير",exact:true});
  await northReports.waitFor();
  assert.equal(await page.getByRole("button",{name:"إعداد التقارير: Fixture company 3",exact:true}).count(),0);
  await page.evaluate(()=>{window.fixtureReportsDelay=new Promise(done=>window.releaseReports=done);});
  await northReports.click();
  await page.waitForFunction(()=>window.fixtureCalls.some(([kind,action])=>kind==="company-reports-setting"&&action==="read"));
  await disableReports.waitFor({state:"hidden"});
  await southReports.click();
  await reportCard.getByText("الحالة الحالية: مش متضبط",{exact:true}).waitFor();
  await page.evaluate(()=>{window.releaseReports();window.fixtureReportsDelay=null;});
  await enableReports.waitFor();
  await confirmReports.waitFor({state:"hidden"});
  await enableReports.click();
  await reportCard.locator("[data-reports-setting-review]").filter({hasText:/New Fixture Workspace.*مش متضبط.*مفعّل/}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(([kind])=>kind==="reports-write").length),0);
  await reportCard.getByRole("button",{name:"إلغاء المراجعة",exact:true}).click();
  await confirmReports.waitFor({state:"hidden"});
  await enableReports.click();await confirmReports.click();
  await reportCard.getByText("اتأكد حفظ إعداد التقارير.",{exact:true}).waitFor();
  const southSaved=await page.evaluate(()=>window.fixtureCalls.find(([kind])=>kind==="reports-write")[1]);
  assert.equal(southSaved.company_id.endsWith("004"),true);
  assert.equal(southSaved.expected_enabled,null);assert.equal(southSaved.expected_changed_at,null);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await northReports.click();
  await reportCard.getByText("الحالة الحالية: مفعّل",{exact:true}).waitFor();
  await disableReports.click();
  await reportCard.locator("[data-reports-setting-review]").filter({hasText:/Fixture company 2.*مفعّل.*متوقف/}).waitFor();
  await page.evaluate(()=>window.fixtureReportsConflict=true);
  await confirmReports.click();
  await reportCard.getByText("الإعداد اتغيّر. حدّث الحالة وراجعها من جديد.",{exact:true}).waitFor();
  await disableReports.waitFor({state:"hidden"});
  await page.evaluate(()=>{window.fixtureReportsConflict=false;window.fixtureReportsLost=true;});
  await refreshReports.click();
  await disableReports.click();await confirmReports.click();
  await reportCard.getByText("الحفظ مش متأكد. حدّث الحالة قبل أي محاولة تانية.",{exact:true}).waitFor();
  await confirmReports.waitFor({state:"hidden"});
  const northWrites=await page.evaluate(()=>window.fixtureCalls.filter(([kind,body])=>kind==="reports-write"&&body.company_id.endsWith("002")).map(([,body])=>body));
  assert.deepEqual(northWrites.map(row=>row.expected_changed_at),["2026-12-01T00:00:00.123456+00:00","2026-12-01T00:00:00.123456+00:00"]);
  await refreshReports.click();
  await reportCard.getByText("الحالة الحالية: متوقف",{exact:true}).waitFor();
  await page.evaluate(()=>window.fixtureReportsDenied="00000000-0000-4000-8000-000000000002");
  await northReports.click();
  await reportCard.getByText("حالة التقارير مش متاحة للشركة دي.",{exact:true}).waitFor();
  await enableReports.waitFor({state:"hidden"});
  console.log("Reports setting in My companies: real mobile view with synthetic owner workspaces, explicit review, precision, stale switch, denied scope, and uncertain-save reconciliation.");
  artifact=withCommission;
  await page.reload();
  const northCommission=page.getByRole("button",{name:"إعدادات العمولات: Fixture company 2",exact:true});
  const southCommission=page.getByRole("button",{name:"إعدادات العمولات: New Fixture Workspace",exact:true});
  await northCommission.waitFor();
  assert.equal(await page.getByRole("button",{name:"إعدادات العمولات: Fixture company 3",exact:true}).count(),0);
  await northCommission.click();
  await page.getByText("السياسة: نسبة ثابتة",{exact:true}).waitFor();
  const commissionMonth=page.getByLabel("شهر سياسة العمولات",{exact:true});
  await page.evaluate(()=>{window.fixtureCommissionDelay=new Promise(done=>window.releaseCommission=done);});
  await commissionMonth.fill("2027-01");
  await page.waitForFunction(()=>window.fixtureCalls.some(([k,c,m])=>k==="commission-summary"&&m==="2027-01-01"));
  assert.equal(await page.getByText("السياسة: نسبة ثابتة",{exact:true}).count(),0);
  await southCommission.click();
  await page.getByText("العمولات غير مفعّلة",{exact:true}).waitFor();
  await page.evaluate(()=>{window.releaseCommission();window.fixtureCommissionDelay=null;});
  assert.equal(await page.getByText("النسبة: 1.5%",{exact:true}).count(),0);
  await northCommission.click();
  await page.getByText("السياسة: نسبة ثابتة",{exact:true}).waitFor();
  await commissionMonth.fill("2027-01");
  await page.getByText("النسبة: 1.5%",{exact:true}).waitFor();
  await page.evaluate(()=>window.refreshFixtureCommissionSession());
  await page.getByText("إعدادات العمولات مش متاحة.",{exact:false}).waitFor();
  assert.equal(await page.getByText("النسبة: 1.5%",{exact:true}).count(),0);
  await page.evaluate(()=>{window.fixtureCommissionDenied=true;});
  await page.getByRole("button",{name:"حدّث إعدادات العمولات",exact:true}).click();
  await page.getByText("إعدادات العمولات مش متاحة.",{exact:false}).waitFor();
  assert.equal(await page.getByText("النسبة: 1.5%",{exact:true}).count(),0);
  assert.equal(await page.getByRole("button",{name:"راجع السياسة",exact:true}).count(),0);
  artifact=withCommissionReview;
  await page.reload();
  await northCommission.click();
  await page.getByText("السياسة: نسبة ثابتة",{exact:true}).waitFor();
  await commissionMonth.fill("2027-02");
  const policyType=page.getByLabel("نوع السياسة الجديدة",{exact:true});
  const reviewPolicy=page.getByRole("button",{name:"راجع السياسة",exact:true});
  const savePolicy=page.getByRole("button",{name:"أكّد وحفّظ السياسة",exact:true});
  await policyType.selectOption("flat");
  const flatRate=page.getByLabel("النسبة المئوية",{exact:true});
  await flatRate.fill("1.25");
  await reviewPolicy.click();
  assert.equal(await page.evaluate(()=>fixtureCalls.filter(([k])=>k==="commission-write").length),0);
  await savePolicy.waitFor();
  await flatRate.fill("1.5");
  await savePolicy.waitFor({state:"hidden"});
  await reviewPolicy.click();
  await savePolicy.click();
  await page.getByText("تم حفظ السياسة الجديدة.",{exact:false}).waitFor();
  assert.deepEqual(await page.evaluate(()=>fixtureCalls.filter(([k])=>k==="commission-write").map(x=>x[1])),[{
    p_company:"00000000-0000-4000-8000-000000000002",p_month:"2027-02-01",p_expected_effective_month:"2027-01-01",
    p_mode:"flat",p_rate:1.5,p_tiers:null,
  }]);
  await page.getByRole("button",{name:"حدّث إعدادات العمولات",exact:true}).click();
  await policyType.selectOption("none");
  await reviewPolicy.click();
  await southCommission.click();
  await page.getByText("العمولات غير مفعّلة",{exact:true}).waitFor();
  assert.equal(await savePolicy.count(),0);
  assert.equal(await page.evaluate(()=>fixtureCalls.filter(([k])=>k==="commission-write").length),1);
  await northCommission.click();
  await commissionMonth.fill("2027-02");
  await policyType.selectOption("none");
  await reviewPolicy.click();
  await page.evaluate(()=>{window.fixtureCommissionConflict=true;});
  await savePolicy.click();
  await page.getByText("السياسة اتغيّرت أو الشهر مقفول.",{exact:false}).waitFor();
  await savePolicy.waitFor({state:"hidden"});
  assert.equal(await reviewPolicy.isDisabled(),true);
  assert.equal(await page.evaluate(()=>fixtureCalls.filter(([k])=>k==="commission-write").length),2);
  assert.equal(await page.getByRole("button",{name:/تارجت الشركة:/}).count(),0);
  artifact=withTargets;
  const originalViewport=page.viewportSize();
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  const northTarget=page.getByRole("button",{name:"تارجت الشركة: Fixture company 2",exact:true});
  const southTarget=page.getByRole("button",{name:"تارجت الشركة: New Fixture Workspace",exact:true});
  await northTarget.waitFor();
  assert.equal(await page.getByRole("button",{name:"تارجت الشركة: Fixture company 3",exact:true}).count(),0);
  await northTarget.click();
  const targetMonth=page.getByLabel("شهر التارجت",{exact:true}),viewTarget=page.getByRole("button",{name:"اعرض التارجت",exact:true});
  assert.equal(await targetMonth.inputValue(),"");
  assert.equal(await page.evaluate(()=>fixtureCalls.filter(([k])=>k==="target-read").length),0);
  await targetMonth.fill("2027-01");
  await page.evaluate(()=>{window.fixtureTargetDelay=new Promise(done=>window.releaseTarget=done);});
  await viewTarget.click();
  await page.waitForFunction(()=>window.fixtureCalls.some(([k,c,m])=>k==="target-read"&&c.endsWith("002")&&m==="2027-01-01"));
  await southTarget.click();
  await targetMonth.fill("2027-01");
  await viewTarget.click();
  await page.getByText("مفيش تارجت متحدد للشهر ده.",{exact:true}).waitFor();
  await page.evaluate(()=>{window.releaseTarget();window.fixtureTargetDelay=null;});
  await northTarget.click();
  assert.equal(await page.getByText("999999999999.99",{exact:true}).count(),0);
  await targetMonth.fill("2027-01");
  await viewTarget.click();
  await page.getByText("999999999999.99",{exact:true}).waitFor();
  await targetMonth.fill("2027-02");
  assert.equal(await page.getByText("999999999999.99",{exact:true}).count(),0);
  await viewTarget.click();
  await page.getByText("الشهر ده مقفول.",{exact:true}).waitFor();
  await page.evaluate(()=>{window.fixtureTargetDenied=true;});
  await viewTarget.click();
  await page.getByText("عرض التارجت مش متاح للشركة والشهر دول.",{exact:true}).waitFor();
  assert.equal(await page.locator("[data-personal-company-target-review] button").count(),3);
  await page.evaluate(()=>{window.fixtureTargetDenied=false;});
  const listStaff=page.getByRole("button",{name:"اعرض الموظفين",exact:true});
  const staffSelect=page.getByLabel("الموظف",{exact:true});
  await targetMonth.fill("2027-01");
  await page.evaluate(()=>{window.fixtureTargetListDelay=new Promise(done=>window.releaseTargetList=done);});
  await listStaff.click();
  await page.waitForFunction(()=>window.fixtureCalls.some(([k,c])=>k==="target-staff"&&c.endsWith("002")));
  await southTarget.click();await targetMonth.fill("2027-01");await listStaff.click();
  await page.getByText("مفيش موظفين مؤهلين في الصفحة دي.",{exact:true}).waitFor();
  await page.evaluate(()=>{window.releaseTargetList();window.fixtureTargetListDelay=null;});
  assert.equal(await staffSelect.isVisible(),false);
  await northTarget.click();await targetMonth.fill("2027-01");await listStaff.click();
  await staffSelect.selectOption({label:"Fixture Target Employee"});
  await viewTarget.click();await page.getByText("123.45",{exact:true}).waitFor();
  await page.evaluate(()=>{window.fixtureTargetDelay=new Promise(done=>window.releaseTarget=done);});
  await viewTarget.click();
  await page.waitForFunction(()=>window.fixtureCalls.filter(([k,c,m,id])=>k==="target-read"&&id?.endsWith("010")).length===2);
  await staffSelect.selectOption({label:"Fixture Second Employee"});
  await page.evaluate(()=>{window.releaseTarget();window.fixtureTargetDelay=null;});
  assert.equal(await page.getByText("123.45",{exact:true}).count(),0);
  await viewTarget.click();await page.getByText("234.56",{exact:true}).waitFor();
  await targetMonth.fill("2027-02");
  assert.equal(await staffSelect.isVisible(),false);
  assert.equal(await page.getByText("234.56",{exact:true}).count(),0);
  console.log("Employee targets: minimal roster in each company, exact employee cents, late roster and switched employee response discarded, month change clears selection.");
  assert.equal(await page.getByRole("button",{name:"راجع الرقم الجديد",exact:true}).count(),0);
  artifact=withTargetSave;await page.reload();
  await northTarget.click();await targetMonth.fill("2027-01");await viewTarget.click();
  const proposed=page.getByLabel("التارجت الجديد",{exact:true});
  const reviewTarget=page.getByRole("button",{name:"راجع الرقم الجديد",exact:true});
  const saveTarget=page.getByRole("button",{name:"أكّد حفظ التارجت",exact:true});
  await proposed.waitFor();
  assert.equal(await proposed.inputValue(),"");
  const writes=()=>page.evaluate(()=>fixtureCalls.filter(([k])=>k==="target-save").map(([,value])=>value));
  await proposed.fill("10e2");await reviewTarget.click();
  assert.equal(await saveTarget.count(),0);
  await proposed.fill("42.7");await reviewTarget.click();
  await page.getByText(/Fixture company 2.*2027-01.*999999999999\.99.*42\.70/).waitFor();
  assert.deepEqual(await writes(),[]);
  await saveTarget.click();await page.getByText("اتأكد حفظ التارجت: 42.70",{exact:true}).waitFor();
  assert.deepEqual(await writes(),[{company_id:"00000000-0000-4000-8000-000000000002",month:"2027-01-01",
    employee_id:null,expected_amount:"999999999999.99",proposed_amount:"42.70",confirmed:true}]);
  await listStaff.click();await staffSelect.selectOption({label:"Fixture Target Employee"});
  await viewTarget.click();await proposed.fill("150.12");await reviewTarget.click();
  await page.getByText(/Fixture Target Employee.*123\.45.*150\.12/).waitFor();
  await staffSelect.selectOption({label:"Fixture Second Employee"});
  assert.equal(await saveTarget.count(),0);
  await viewTarget.click();await proposed.fill("160.34");await reviewTarget.click();
  await page.evaluate(()=>{window.fixtureTargetSaveConflict=true;});
  await saveTarget.click();
  await page.getByText(/التارجت اتغيّر أو الشهر اتقفل/).waitFor();
  assert.equal(await saveTarget.count(),0);
  assert.equal((await writes()).at(-1).employee_id,"00000000-0000-4000-8000-000000000011");
  await viewTarget.click();await proposed.fill("200.05");await reviewTarget.click();
  await page.evaluate(()=>{window.fixtureTargetSaveConflict=false;window.fixtureTargetSaveUnconfirmed=true;});
  await saveTarget.click();
  await page.getByText(/مقدرناش نأكد الحفظ/).waitFor();
  assert.equal((await writes()).length,3);
  assert.equal(await page.getByText(/اتأكد حفظ التارجت/).count(),0);
  await viewTarget.click();await proposed.fill("200.06");await reviewTarget.click();
  await page.evaluate(()=>{window.fixtureTargetSaveUnconfirmed=false;
    window.fixtureTargetSaveDelay=new Promise(done=>window.releaseSave=done);});
  await saveTarget.click();
  await page.waitForFunction(()=>fixtureCalls.filter(([k])=>k==="target-save").length===4);
  await southTarget.click();
  await page.evaluate(()=>window.releaseSave());
  assert.equal(await page.getByText(/اتأكد حفظ التارجت/).count(),0);
  assert.equal(await saveTarget.count(),0);
  console.log("Target confirmation UI: no save before review, verified scoped receipt, optional employee review, conflict and uncertain replies require fresh read, stale save never updates another company.");
  await page.setViewportSize(originalViewport);
  console.log("Company target read-only phase in mobile Chromium: exact cents, two owner companies, no staff, stale selection discarded, closed and denied states.");
  artifact=withEditor;
  await page.reload();
  const northEdit=page.getByRole("button",{name:"إدارة الصفحة: Fixture company 2",exact:true});
  const southEdit=page.getByRole("button",{name:"إدارة الصفحة: New Fixture Workspace",exact:true});
  await northEdit.waitFor();
  assert.equal(await page.getByRole("button",{name:"إدارة الصفحة: Fixture company 3",exact:true}).count(),0);
  await page.evaluate(()=>{window.fixtureEditorDelay=new Promise(done=>window.releaseEditor=done);});
  await northEdit.click();
  await page.waitForFunction(()=>window.fixtureCalls.some(([name])=>name==="company-public-page-editor"));
  await southEdit.click();
  await page.getByText("لسه مفيش مسودة.",{exact:true}).waitFor();
  await page.evaluate(()=>window.releaseEditor());
  assert.equal(await page.getByRole("heading",{name:"الصفحة العامة: Fixture company 2",exact:true}).count(),0);
  await page.getByLabel("الاسم اللي هيظهر للناس",{exact:true}).fill("Public Synthetic South");
  await page.getByLabel("نبذة عامة",{exact:true}).fill("Only this saved description goes public");
  await page.getByRole("button",{name:"احفظ كمسودة مخفية",exact:true}).click();
  await page.getByText("المسودة محفوظة ومخفية.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"راجع قبل النشر",exact:true}).click();
  await page.getByText("Only this saved description goes public",{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.fixtureCalls.filter(([name])=>name==="company-public-page-editor").map(([,action])=>action)),
    ["get","get","save"]);
  await page.getByRole("button",{name:"تأكيد نشر الصفحة",exact:true}).click();
  await page.getByText("الصفحة منشورة في المعاينة.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"إخفاء الصفحة",exact:true}).click();
  await page.evaluate(()=>{window.fixtureEditorConflict=true;});
  await page.getByRole("button",{name:"تأكيد إخفاء الصفحة",exact:true}).click();
  await page.getByText("النتيجة مش مؤكدة أو الصفحة اتغيّرت.",{exact:false}).waitFor();
  assert.equal(await page.getByRole("button",{name:"تأكيد إخفاء الصفحة",exact:true}).count(),0);
  await page.evaluate(()=>{window.fixtureEditorConflict=false;});
  await page.getByRole("button",{name:"حدّث حالة الصفحة",exact:true}).click();
  await page.getByText("الصفحة منشورة في المعاينة.",{exact:true}).waitFor();
  await page.getByRole("button",{name:"إخفاء الصفحة",exact:true}).click();
  await page.getByRole("button",{name:"تأكيد إخفاء الصفحة",exact:true}).click();
  await page.getByText("المسودة محفوظة ومخفية.",{exact:true}).waitFor();
  await page.evaluate(()=>{window.fixtureEditorDeny=true;});
  await northEdit.click();
  await page.getByText("إدارة الصفحة مش متاحة للحساب ده.",{exact:true}).waitFor();
  assert.equal(await page.getByLabel("نبذة عامة",{exact:true}).isVisible(),false);
  assert.equal(await page.getByRole("button",{name:/طلبات الاهتمام/}).count(),0);
  assert.equal(await page.getByRole("button",{name:/إدارة أنواع البيع/}).count(),0);
  artifact=withSaleTypes;
  await page.reload();
  const northSales=page.getByRole("button",{name:"إدارة أنواع البيع: Fixture company 2",exact:true});
  const southSales=page.getByRole("button",{name:"إدارة أنواع البيع: New Fixture Workspace",exact:true});
  const emptyTypes=page.getByText("مفيش أنواع بيع لسه.",{exact:true});
  const addType=page.getByRole("button",{name:"أضف نوع بيع",exact:true});
  const reviewType=page.getByRole("button",{name:"راجع التعديل",exact:true});
  const confirmType=page.getByRole("button",{name:"أكّد التعديل",exact:true});
  await northSales.waitFor();
  assert.equal(await page.getByRole("button",{name:"إدارة أنواع البيع: Fixture company 3",exact:true}).count(),0);
  await northSales.click();
  await emptyTypes.waitFor();
  await addType.click();
  await page.getByLabel("كود ثابت",{exact:true}).fill("retail");
  await page.getByLabel("اسم نوع البيع",{exact:true}).fill("<b>Fixture type</b>");
  await reviewType.click();
  assert.equal(await page.evaluate(()=>window.fixtureSaleTypeCalls.filter(body=>body.action==="create").length),0);
  await confirmType.click();
  const originalType=page.getByText("<b>Fixture type</b> (retail)",{exact:true});
  await originalType.waitFor();
  assert.equal(await page.locator("b").filter({hasText:"Fixture type"}).count(),0);
  await page.getByRole("button",{name:"غيّر الاسم",exact:true}).click();
  assert.equal(await page.getByLabel("كود ثابت",{exact:true}).count(),0);
  await page.getByLabel("اسم نوع البيع",{exact:true}).fill("North renamed");
  await reviewType.click();
  await page.evaluate(()=>{window.fixtureSaleTypesConflict=true;});
  await confirmType.click();
  await page.getByText("الإعداد اتغيّر. حدّث الأنواع وراجع التعديل تاني.",{exact:true}).waitFor();
  assert.equal(await confirmType.count(),0);
  await page.evaluate(()=>{window.fixtureSaleTypesConflict=false;});
  await page.getByRole("button",{name:"حدّث أنواع البيع",exact:true}).click();
  await originalType.waitFor();
  await page.getByRole("button",{name:"غيّر الاسم",exact:true}).click();
  await page.getByLabel("اسم نوع البيع",{exact:true}).fill("North renamed");
  await reviewType.click();
  await confirmType.click();
  await page.getByText("North renamed (retail)",{exact:true}).waitFor();
  await page.getByRole("button",{name:"وقّف النوع",exact:true}).click();
  await confirmType.click();
  const retiredType=page.getByText("North renamed (retail)، متوقّف",{exact:true});
  await retiredType.waitFor();
  assert.equal(await page.getByRole("button",{name:"غيّر الاسم",exact:true}).count(),0);
  await page.evaluate(()=>{window.fixtureSaleTypesDelay=new Promise(resolve=>window.releaseSaleTypes=resolve);});
  const northReads=await page.evaluate(()=>window.fixtureSaleTypeCalls.filter(body=>body.action==="list"&&body.company_id.endsWith("002")).length);
  await northSales.click();
  await page.waitForFunction(n=>window.fixtureSaleTypeCalls.filter(body=>body.action==="list"&&body.company_id.endsWith("002")).length>n,northReads);
  await southSales.click();
  await emptyTypes.waitFor();
  await page.evaluate(()=>{window.releaseSaleTypes();window.fixtureSaleTypesDelay=null;});
  assert.equal(await retiredType.count(),0);
  await page.evaluate(()=>{window.fixtureSaleTypesDenied=true;});
  await page.getByRole("button",{name:"حدّث أنواع البيع",exact:true}).click();
  await page.getByText("أنواع البيع مش متاحة للحساب ده.",{exact:true}).waitFor();
  assert.equal(await addType.count(),0);
  artifact=withInbox;
  await page.reload();
  const firstInbox=page.getByRole("button",{name:"طلبات الاهتمام: Fixture company 2",exact:true});
  const secondInbox=page.getByRole("button",{name:"طلبات الاهتمام: New Fixture Workspace",exact:true});
  await firstInbox.waitFor();
  assert.equal(await page.getByRole("button",{name:"طلبات الاهتمام: Fixture company 3",exact:true}).count(),0);
  await page.evaluate(()=>{window.fixtureInboxDelay=new Promise(done=>window.releaseInbox=done);});
  await firstInbox.click();
  await page.waitForFunction(()=>window.fixtureCalls.some(([name])=>name==="company-interest-inbox"));
  await secondInbox.click();
  await page.getByText("مفيش طلبات في الصفحة دي.",{exact:true}).waitFor();
  await page.evaluate(()=>window.releaseInbox());
  assert.equal(await page.getByText("<b>Synthetic message</b>",{exact:true}).count(),0);
  await firstInbox.click();
  await page.getByText("<b>Synthetic message</b>",{exact:true}).waitFor();
  assert.equal(await page.locator("b").filter({hasText:"Synthetic message"}).count(),0);
  assert.equal(await page.getByText("not in the panel",{exact:true}).count(),0);
  await page.getByRole("button",{name:"الصفحة التالية",exact:true}).click();
  await page.getByText("Synthetic message 25",{exact:true}).waitFor();
  assert.equal(await page.getByText("<b>Synthetic message</b>",{exact:true}).count(),0);
  await page.evaluate(()=>{window.fixtureInboxDeny=true;});
  await page.getByRole("button",{name:"حدّث صندوق الطلبات",exact:true}).click();
  await page.getByText("صندوق الطلبات مش متاح دلوقتي.",{exact:true}).waitFor();
  assert.equal(await page.getByText("Synthetic message 25",{exact:true}).count(),0);
  const sharedButtons=page.getByRole("button",{name:"اعرض نص السيرة المشترك",exact:true});
  assert.equal(await sharedButtons.count(),0);
  artifact=withSharedCv;
  await page.reload();
  await firstInbox.click();
  await sharedButtons.first().waitFor();
  assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(([name])=>name==="company-interest-shared-cv").length),0);
  await sharedButtons.first().click();
  const sharedText=page.getByText("<b>Shared fixture</b>",{exact:true});
  await sharedText.waitFor();
  assert.equal(await page.locator("b").filter({hasText:"Shared fixture"}).count(),0);
  await sharedButtons.nth(1).click();
  await page.getByText("الطلب ده من غير نص سيرة مشترك.",{exact:true}).waitFor();
  assert.equal(await sharedText.count(),0);
  await page.evaluate(()=>{window.fixtureSharedWrong=true;});
  await sharedButtons.first().click();
  const sharedError=page.getByText("النص المشترك مش متاح دلوقتي.",{exact:true});
  await sharedError.waitFor();
  assert.equal(await sharedText.count(),0);
  await page.evaluate(()=>{window.fixtureSharedWrong=false;window.fixtureSharedDeny=true;});
  await sharedButtons.first().click();
  await sharedButtons.first().click();
  await sharedError.waitFor();
  await page.evaluate(()=>{window.fixtureSharedDeny=false;window.fixtureSharedDelay=new Promise(done=>window.releaseShared=done);});
  await sharedButtons.first().click();
  const callCount=await page.evaluate(()=>window.fixtureCalls.filter(([name])=>name==="company-interest-shared-cv").length);
  await sharedButtons.first().click();
  await page.waitForFunction(n=>window.fixtureCalls.filter(([name])=>name==="company-interest-shared-cv").length>n,callCount);
  await secondInbox.click();
  await page.getByText("مفيش طلبات في الصفحة دي.",{exact:true}).waitFor();
  await page.evaluate(()=>{window.releaseShared();window.fixtureSharedDelay=null;});
  assert.equal(await sharedText.count(),0);
  assert.equal(await sharedButtons.count(),0);
  await firstInbox.click();
  await sharedButtons.first().click();
  await sharedText.waitFor();
  await page.getByRole("button",{name:"الصفحة التالية",exact:true}).click();
  await page.getByText("Synthetic message 25",{exact:true}).waitFor();
  assert.equal(await sharedText.count(),0);
  artifact=withSend;
  await page.goto(appOrigin+"/personal?interest=hidden-fixture");
  await page.getByText("صفحة الشركة مش متاحة لإرسال الطلب.",{exact:true}).waitFor();
  assert.equal(await page.getByLabel("رسالتك للشركة",{exact:true}).isVisible(),false);
  await page.goto(appOrigin+"/personal?interest=south");
  await page.getByRole("heading",{name:"طلب اهتمام لـ South Public Fixture",exact:true}).waitFor();
  await page.goto(appOrigin+"/companies.html?company=north");
  await page.getByRole("link",{name:"حابب أشتغل معاكم",exact:true}).click();
  await page.getByRole("heading",{name:"طلب اهتمام لـ North Public Fixture",exact:true}).waitFor();
  assert.equal(new URL(page.url()).search,"");
  await page.getByLabel("رسالتك للشركة",{exact:true}).fill("Synthetic text only");
  await page.getByRole("button",{name:"راجع الرسالة",exact:true}).click();
  await page.getByText("الرسالة دي هتروح لـ North Public Fixture",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(([n])=>n==="company-interest-submit").length),0);
  await page.getByRole("button",{name:"تأكيد إرسال الطلب",exact:true}).click();
  await page.getByText("مقدرناش نأكد الإرسال.",{exact:false}).waitFor();
  await page.getByRole("button",{name:"أعد نفس الطلب",exact:true}).click();
  await page.getByText("الطلب اتسجل. رقم الطلب:",{exact:false}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixtureCalls.filter(([n])=>n==="company-interest-submit").length),2);
  assert.equal(await page.getByRole("button",{name:"اختار نصوص من سيرتك (اختياري)",exact:true}).count(),0);
  await page.evaluate(()=>localStorage.setItem("fixture-cv",JSON.stringify({
    fields:{skills:"Reviewed skill v1",bio:"Do not attach the bio"},public_fields:[],
    has_image:false,image_public:false,
  })));
  artifact=withCvSend;
  await page.goto(appOrigin+"/personal?interest=south");
  await page.getByRole("heading",{name:"طلب اهتمام لـ South Public Fixture",exact:true}).waitFor();
  await page.getByLabel("رسالتك للشركة",{exact:true}).fill("CV consent fixture");
  await page.getByRole("button",{name:"اختار نصوص من سيرتك (اختياري)",exact:true}).click();
  const option=page.getByRole("group",{name:"اختار بس اللي تحب تشاركه"}).getByRole("checkbox",{name:"المهارات",exact:true});
  await option.waitFor();assert.equal(await option.isChecked(),false);
  await option.check();
  await page.getByRole("button",{name:"راجع الرسالة",exact:true}).click();
  const selection=page.getByRole("heading",{name:"نصوص السيرة اللي هتشاركها",exact:true}).locator("..");
  await selection.getByText("Reviewed skill v1",{exact:true}).waitFor();
  assert.equal(await selection.getByText("Do not attach the bio",{exact:true}).count(),0);
  await page.evaluate(()=>{const cv=JSON.parse(localStorage.getItem("fixture-cv"));cv.fields.skills="Reviewed skill v2";
    localStorage.setItem("fixture-cv",JSON.stringify(cv));});
  await page.getByRole("button",{name:"تأكيد إرسال الطلب",exact:true}).click();
  await page.getByText("نص السيرة اتغيّر. اختار وراجع النصوص من جديد.",{exact:true}).waitFor();
  await option.waitFor();assert.equal(await option.isChecked(),false);
  assert.equal(await page.getByRole("button",{name:"تأكيد إرسال الطلب",exact:true}).count(),0);
  await option.check();
  await page.getByRole("button",{name:"راجع الرسالة",exact:true}).click();
  await selection.getByText("Reviewed skill v2",{exact:true}).waitFor();
  await page.getByRole("button",{name:"تأكيد إرسال الطلب",exact:true}).click();
  await page.getByText("الطلب اتسجل. رقم الطلب:",{exact:false}).waitFor();
  await page.goto(appOrigin+"/personal?interest=north");
  await page.getByRole("heading",{name:"طلب اهتمام لـ North Public Fixture",exact:true}).waitFor();
  await page.evaluate(()=>{window.fixtureCvUnavailable=true;});
  await page.getByRole("button",{name:"اختار نصوص من سيرتك (اختياري)",exact:true}).click();
  await page.getByText("مقدرناش نحمّل السيرة. الرسالة لوحدها متاحة.",{exact:true}).waitFor();
  await page.getByLabel("رسالتك للشركة",{exact:true}).fill("Synthetic text only");
  await page.getByRole("button",{name:"راجع الرسالة",exact:true}).click();
  await page.getByRole("button",{name:"تأكيد إرسال الطلب",exact:true}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"نصوص السيرة اللي هتشاركها",exact:true}).count(),0);
  artifact=withInbox;
  await page.goto(appOrigin+"/personal");
  await page.getByRole("button",{name:"طلبات الاهتمام: Fixture company 2",exact:true}).waitFor();
  await page.evaluate(()=>{window.fixtureDeny=true;});
  await page.getByRole("button",{name:"حدّث القائمة",exact:true}).click();
  await page.getByText("مقدرناش نحمّل شركاتك.",{exact:false}).waitFor();
  assert.equal(await page.getByText("Fixture company 2",{exact:true}).count(),0);
  await page.evaluate(()=>{window.fixtureDeny=false;window.fixtureDelay=new Promise(done=>window.fixtureRelease=done);});
  await page.getByRole("button",{name:"حدّث القائمة",exact:true}).click();
  await page.getByText("بنحمّل شركاتك…",{exact:true}).waitFor();
  await page.waitForFunction(()=>window.fixtureCalls.filter(([name])=>name==="workspace-list").length===3);
  await page.getByRole("button",{name:"تسجيل الخروج",exact:true}).click();
  await page.evaluate(()=>window.fixtureRelease());
  await page.getByRole("button",{name:"سجّل دخول",exact:true}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"السيرة المهنية"}).count(),0);
  assert.equal(await page.getByRole("heading",{name:"شركاتي",exact:true}).count(),0);
  assert.equal(await page.getByRole("heading",{name:"إنشاء شركة",exact:true}).count(),0);
  assert.equal(await page.getByText("Fixture company 3",{exact:true}).count(),0);
  artifact=clean;
  const fresh=await context.newPage();
  fresh.setDefaultTimeout(5000);
  await fresh.goto(appOrigin+"/");
  await fresh.getByRole("button",{name:"سجّل دخول",exact:true}).waitFor();
  await fresh.getByRole("button",{name:"أنشئ حساب شخصي",exact:true}).click();
  await fresh.getByLabel("اسم المستخدم",{exact:true}).fill("Fixture");
  await fresh.getByLabel("البريد الإلكتروني",{exact:true}).fill("fixture@example.invalid");
  await fresh.getByLabel("كلمة المرور",{exact:true}).fill("Fixture-password1");
  await fresh.getByRole("button",{name:"أنشئ حساب",exact:true}).click();
  await fresh.getByText("افتح رسالة تأكيد البريد",{exact:false}).waitFor();
  assert.equal(await fresh.getByRole("heading",{name:"السيرة المهنية"}).count(),0);
  assert.deepEqual(await fresh.evaluate(()=>window.fixtureCalls),[["signup",{
    data:{teamhub_personal_signup:true,username:"fixture"},emailRedirectTo:appOrigin+"/personal/confirm",
  }]]);

  await fresh.goto(appOrigin+"/personal/confirm?code=fixture-code");
  await fresh.getByLabel("اختار اسم مستخدم تاني",{exact:true}).fill("Fixture-Chosen");
  await fresh.getByRole("button",{name:"احفظ الاسم",exact:true}).click();
  await fresh.getByText("لسه مش عضو في أي شركة نشطة.",{exact:true}).waitFor();
  assert.equal(await fresh.getByRole("heading",{name:"السيرة المهنية"}).count(),0);
  assert.equal(await fresh.getByRole("heading",{name:"دعوة شركة"}).count(),0);
  await fresh.getByLabel("اسم الشركة الجديدة",{exact:true}).fill("New Fixture Workspace");
  await fresh.getByLabel("معرّف الشركة بالإنجليزي",{exact:true}).fill("new-fixture");
  await fresh.getByRole("button",{name:"أنشئ الشركة",exact:true}).click();
  await fresh.getByText("New Fixture Workspace",{exact:true}).waitFor();
  assert.equal(await fresh.evaluate(()=>window.fixtureCalls.some(([name])=>name==="personal-cv"||name==="company-invitations")),false);
  await fresh.getByRole("button",{name:"تسجيل الخروج",exact:true}).click();
  await fresh.getByRole("button",{name:"سجّل دخول",exact:true}).waitFor();
  await fresh.getByLabel("البريد الإلكتروني",{exact:true}).fill("fixture@example.invalid");
  await fresh.getByLabel("كلمة المرور",{exact:true}).fill("Fixture-password1");
  await fresh.getByRole("button",{name:"سجّل دخول",exact:true}).click();
  await fresh.getByText("New Fixture Workspace",{exact:true}).waitFor();
  assert.equal((await fresh.goto(appOrigin+"/companies.html")).status(),404);
  console.log("Clean-only artifact: startup, signup, confirmation, isolated workspace creation, no CV/invite calls or legacy route.");
  assert.ok(requests>0);
  console.log("Personal signup, confirmation, username recovery, CV persistence and photo replacement, same-session invitation, opt-in read-only workspace list, explicit workspace creation, read-only company modules, commission settings and opt-in commission policy review, owner sale type settings, explicit public publication, owner-only interest inbox, confirmed interest send, and explicit CV re-consent passed in isolated Chromium.");
}finally{
  await browser?.close();
  await rm(artifacts,{force:true,recursive:true});
}
