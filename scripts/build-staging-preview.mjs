import {copyFile,lstat,mkdir,readFile,readdir,realpath,rm,writeFile} from "node:fs/promises";
import {basename,dirname,join,resolve} from "node:path";
import {fileURLToPath} from "node:url";

const ROOT=fileURLToPath(new URL("../",import.meta.url));
const LIVE_REF="xksqddhhnrpmutkxjjaj";
const LOOPBACK=/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/;
const STAGING_APP=/^https:\/\/(?:[a-z0-9-]+-)?(?:staging|stage|qa|preview)(?:-[a-z0-9-]+)?\.pages\.dev$/;
const HOSTED_BACKEND=/^https:\/\/([a-z]{20})\.supabase\.co$/;
const SDK_TAG='<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>';
const TITLE=/<title>[^<]*<\/title>/i;
const URL_LINE=/^([ \t]*)const SUPABASE_URL = "(https:\/\/[a-z]+\.supabase\.co)";[ \t]*$/gm;
const KEY_LINE=/^([ \t]*)const SUPABASE_KEY = "(sb_publishable_[A-Za-z0-9_-]+)";[ \t]*$/gm;
const WORKER_SCRIPT=/<script>\s*if \("serviceWorker" in navigator\) \{(?:(?!<\/script>)[\s\S])*?navigator\.serviceWorker\.register\("\/service-worker\.js",(?:(?!<\/script>)[\s\S])*?<\/script>/g;
const MANIFEST=/<link rel="manifest" href="\/manifest\.json">/g;
const ASSETS=["apple-touch-icon.png","favicon-16.png","favicon-32.png","favicon-48.png","favicon.ico",
  "teamhub-icon-192.png","teamhub-icon-512.png","teamhub-icon-maskable-192.png","teamhub-icon-maskable-512.png",
  "teamhub-logo.png","teamhub-og.png"];

function requireOrigin(value,kind){
  if(typeof value!=="string")throw new Error("Missing explicit "+kind+" origin");
  let parsed;
  try{parsed=new URL(value);}catch{throw new Error("Invalid "+kind+" origin");}
  if(parsed.origin!==value||parsed.pathname!=="/"||parsed.search||parsed.hash||parsed.username||parsed.password){
    throw new Error("Expected a canonical "+kind+" origin without a path");
  }
  return value;
}
export function validateStagingConfig({appOrigin,backendOrigin,publishableKey,verifiedStagingRef}={}){
  appOrigin=requireOrigin(appOrigin,"preview");
  backendOrigin=requireOrigin(backendOrigin,"backend");
  const local=LOOPBACK.test(appOrigin)&&LOOPBACK.test(backendOrigin);
  const hostedRef=HOSTED_BACKEND.exec(backendOrigin)?.[1];
  const hosted=STAGING_APP.test(appOrigin)&&hostedRef&&hostedRef===verifiedStagingRef;
  if((!local&&!hosted)||appOrigin===backendOrigin||backendOrigin.includes(LIVE_REF)){
    throw new Error("Use separate loopback fixture origins, or a named preview Pages app and an explicitly verified nonproduction Supabase ref");
  }
  if(typeof publishableKey!=="string"||!/^sb_publishable_[A-Za-z0-9_-]{20,100}$/.test(publishableKey)){
    throw new Error("An explicit staging browser publishable key is required");
  }
  return {appOrigin,backendOrigin,publishableKey};
}
function unique(source,pattern,label){
  const hits=[...source.matchAll(pattern)];
  if(hits.length!==1)throw new Error("Expected exactly one "+label+"; update the preview builder");
  return hits[0];
}
function verifyRuntime(source,{productionKey,backendOrigin},label){
  if(source.toLowerCase().includes(LIVE_REF)||source.includes(productionKey)){
    throw new Error("Production backend material remains in "+label);
  }
  const authOrigin=backendOrigin.replace(/^http/,"ws");
  for(const match of source.matchAll(/(?:https|wss):\/\/[a-z0-9.-]+\.supabase\.co\b/gi)){
    if(match[0]!==backendOrigin&&match[0]!==authOrigin)throw new Error("Unexpected Supabase origin in "+label);
  }
}
export function rewriteStagingEntry(source,rawConfig){
  const {appOrigin,backendOrigin,publishableKey}=validateStagingConfig(rawConfig);
  const live=unique(source,URL_LINE,"browser backend literal");
  const key=unique(source,KEY_LINE,"browser publishable key literal");
  if(live[2]!==("https://"+LIVE_REF+".supabase.co")||publishableKey===key[2]){
    throw new Error("Live configuration changed or live browser key was supplied");
  }
  unique(source,WORKER_SCRIPT,"service worker registration script");
  unique(source,MANIFEST,"web app manifest link");
  const head=unique(source,/<head>/gi,"head element");
  const body=unique(source,/<body(?:\s+[^>]+)?>/gi,"body element");
  const sdk=source.split(SDK_TAG);
  if(sdk.length!==2||!TITLE.test(source))throw new Error("Expected staging entry point anchors");
  const browserPolicy="connect-src "+backendOrigin+" "+backendOrigin.replace(/^http/,"ws")+
    "; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const config={productionKey:key[2],backendOrigin};
  const html=source
    .replace(head[0],()=>head[0]+'\n<meta http-equiv="Content-Security-Policy" content="'+browserPolicy+'">')
    .replace(body[0],()=>body[0]+'\n<div role="note" style="position:fixed;right:0;bottom:0;z-index:2147483647;background:#134e4a;color:white;padding:4px 10px;pointer-events:none">STAGING / نسخة اختبار</div>')
    .replace(TITLE,"<title>TEAMHUB | Isolated preview</title>")
    .replace(URL_LINE,(_,indent)=>indent+`if (location.origin !== ${JSON.stringify(appOrigin)} || navigator.serviceWorker?.controller) {
      document.body.textContent = "Isolated TEAMHUB preview blocked: wrong origin or existing service worker.";
      throw new Error("Isolated TEAMHUB preview blocked.");
    }
    const SUPABASE_URL = ${JSON.stringify(backendOrigin)};`)
    .replace(KEY_LINE,(_,indent)=>indent+`const SUPABASE_KEY = ${JSON.stringify(publishableKey)};`)
    .replace(WORKER_SCRIPT,"")
    .replace(MANIFEST,"");
  verifyRuntime(html,config,"index.html");
  return {html,config};
}

export async function buildStagingPreview({outDir,sourceDir=ROOT,employeeTaskCompletionEnabled=false,managerSaleReviewEnabled=false,managerSaleApprovalEnabled=false,personalSignupEnabled=false,workspaces=false,personalWorkspaceListEnabled=workspaces,personalWorkspaceSaleTypesEnabled=false,personalWorkspaceCommissionSummaryEnabled=false,personalWorkspaceCommissionReviewEnabled=false,personalWorkspaceTargetReviewEnabled=false,personalWorkspaceEmployeeTargetReviewEnabled=false,personalWorkspaceTargetSaveEnabled=false,personalWorkspaceReportsSettingEnabled=false,personalCompanyCreateEnabled=false,personalWorkspaceModulesEnabled=false,publicCompanyDirectoryEnabled=false,personalWorkspacePublicEditorEnabled=false,personalWorkspaceInterestInboxEnabled=false,personalWorkspaceInterestSharedCvEnabled=false,personalCompanyInterestSendEnabled=false,personalCompanyInterestCvEnabled=false,...config}={}){
  if(typeof outDir!=="string"||!outDir)throw new Error("An explicit new output directory is required");
  const source=await realpath(sourceDir);
  const target=resolve(outDir);
  const parent=await realpath(dirname(target));
  if(parent===source||parent.startsWith(source+"/"))throw new Error("Build outside the source checkout");
  const dest=join(parent,basename(target));
  let {html,config:checks}=rewriteStagingEntry(await readFile(join(source,"index.html"),"utf8"),config);
  if(managerSaleApprovalEnabled===true && managerSaleReviewEnabled!==true){
    throw new Error("Staging manager approval requires the reviewed sale queue profile");
  }
  if(employeeTaskCompletionEnabled===true||managerSaleReviewEnabled===true){
    const marker=/const teamHubCompanyContextEnabled = false;/g;
    unique(html,marker,"company context test flag");
    html=html.replace(marker,"const teamHubCompanyContextEnabled = true;");
  }
  if(employeeTaskCompletionEnabled===true){
    html=html.replace(/<head>/i,head=>head+'\n<script>window.TEAMHUB_EMPLOYEE_COMPANY_NOTEBOOK_ENABLED = true; window.TEAMHUB_EMPLOYEE_COMPANY_TASK_COMPLETION_ENABLED = true;</script>');
    verifyRuntime(html,checks,"employee task preview");
  }
  if(managerSaleReviewEnabled===true){
    const {appOrigin}=validateStagingConfig(config);
    const content=[
      "window.TEAMHUB_COMPANY_MANAGER_SALES_ENABLED = true;",
      "window.TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED = true;",
      "window.TEAMHUB_COMPANY_SALE_REQUEST_REVIEW_ENABLED = true;",
      ...(managerSaleApprovalEnabled===true?["window.TEAMHUB_COMPANY_EXISTING_CUSTOMER_SALE_APPROVAL_ENABLED = true;"]:[]),
    ].join(" ");
    html=html.replace(/<head>/i,head=>head+'\n<script id="staging-reviewed-sale-profile">if (location.origin === '+
      JSON.stringify(appOrigin)+' && !navigator.serviceWorker?.controller) { '+content+' }</script>');
    verifyRuntime(html,checks,"reviewed sale preview");
  }
  let personal=null, personalIndex=html;
  if(personalSignupEnabled===true){
    const {appOrigin,backendOrigin,publishableKey}=validateStagingConfig(config);
    const personalSource=await readFile(join(source,"personal.html"),"utf8");
    const configAnchor=/(<script id="personal-account-config" type="application\/json">)(?:null|\{[^\r\n]*\})(<\/script>)/g;
    const policyAnchor=/connect-src (?:'none'|https:\/\/[a-z0-9-]+\.supabase\.co)(?=;)/g;
    unique(personalSource,configAnchor,"personal preview configuration");
    unique(personalSource,policyAnchor,"personal preview connection policy");
    const personalConfig={enabled:true,appOrigin,backendOrigin,publishableKey,...(workspaces===true?{workspaces:true}:{workspaceListEnabled:personalWorkspaceListEnabled===true}),
      workspaceCommissionReviewEnabled:personalWorkspaceListEnabled===true&&personalWorkspaceCommissionSummaryEnabled===true&&personalWorkspaceCommissionReviewEnabled===true,
      workspaceReportsSettingEnabled:personalWorkspaceListEnabled===true&&personalWorkspaceReportsSettingEnabled===true,
      workspaceTargetSaveEnabled:personalWorkspaceListEnabled===true&&personalWorkspaceTargetReviewEnabled===true&&personalWorkspaceTargetSaveEnabled===true,
      workspaceEmployeeTargetReviewEnabled:personalWorkspaceListEnabled===true&&personalWorkspaceTargetReviewEnabled===true&&personalWorkspaceEmployeeTargetReviewEnabled===true,
      workspaceTargetReviewEnabled:personalWorkspaceListEnabled===true&&personalWorkspaceTargetReviewEnabled===true,
      workspaceCommissionSummaryEnabled:personalWorkspaceListEnabled===true&&personalWorkspaceCommissionSummaryEnabled===true,
      workspaceSaleTypesEnabled:personalWorkspaceListEnabled===true&&personalWorkspaceSaleTypesEnabled===true,
      workspaceCreateEnabled:personalWorkspaceListEnabled===true&&personalCompanyCreateEnabled===true,
      workspaceModulesEnabled:personalWorkspaceListEnabled===true&&personalWorkspaceModulesEnabled===true,
      workspacePublicEditorEnabled:personalWorkspaceListEnabled===true&&personalWorkspacePublicEditorEnabled===true,
      workspaceInterestInboxEnabled:personalWorkspaceListEnabled===true&&personalWorkspaceInterestInboxEnabled===true,
      workspaceInterestSharedCvEnabled:personalWorkspaceListEnabled===true&&personalWorkspaceInterestInboxEnabled===true&&personalWorkspaceInterestSharedCvEnabled===true,
      companyInterestSendEnabled:publicCompanyDirectoryEnabled===true&&personalCompanyInterestSendEnabled===true,
      companyInterestCvEnabled:publicCompanyDirectoryEnabled===true&&personalCompanyInterestSendEnabled===true&&personalCompanyInterestCvEnabled===true};
    personal=personalSource.replace(configAnchor,(_match,open,close)=>open+JSON.stringify(personalConfig)+close)
      .replace(policyAnchor,"connect-src "+backendOrigin);
    verifyRuntime(personal,checks,"personal.html");
    const entryAnchor=/<main class="container">/g;
    unique(html,entryAnchor,"personal preview navigation");
    personalIndex=html.replace(entryAnchor,match=>match+
      '\n<a href="/personal" class="btn sec">الحساب الشخصي / Personal account</a>');
  }
  let directory=null;
  if(publicCompanyDirectoryEnabled===true){
    const {appOrigin,backendOrigin,publishableKey}=validateStagingConfig(config);
    const raw=await readFile(join(source,"companies.html"),"utf8");
    const anchor=/(<script id="company-directory-config" type="application\/json">)null(<\/script>)/g;
    const policy=/connect-src 'none'/g;
    unique(raw,anchor,"public company directory preview configuration");
    unique(raw,policy,"public company directory preview connection policy");
    directory=raw.replace(anchor,(_m,a,b)=>a+JSON.stringify({enabled:true,appOrigin,backendOrigin,publishableKey,
      interestSendEnabled:personalSignupEnabled===true&&personalCompanyInterestSendEnabled===true})+b)
      .replace(policy,"connect-src "+backendOrigin);
    // The isolated directory uses the read-only, credential-free directory contract.
    const entryTag='/platform/public-companies-entry.mjs';
    if(directory.includes(entryTag)){
      if(directory.split(entryTag).length!==2)throw new Error("Ambiguous directory entry");
      directory=directory.replace(entryTag,"/platform/public-company-directory.mjs");
    }else if(!directory.includes("/platform/public-company-directory.mjs"))throw new Error("Missing directory entry");
    verifyRuntime(directory,checks,"companies.html");
    const home=/<main class="container">/g;
    unique(personalIndex,home,"directory preview navigation");
    personalIndex=personalIndex.replace(home,tag=>tag+'<a href="/companies.html" class="btn sec">دليل الشركات / Companies</a>');
  }
  const entries=await readdir(join(source,"platform"),{withFileTypes:true});
  const modules=entries.filter(v=>v.isFile()&&/^[a-z0-9-]+\.mjs$/.test(v.name)).map(v=>v.name).sort();
  if(!modules.includes("legacy-company-context-bootstrap.mjs")||entries.some(v=>v.isSymbolicLink()||v.isDirectory()||!modules.includes(v.name))){
    throw new Error("Unexpected staging runtime module directory");
  }
  const runtime=await Promise.all(modules.filter(name=>name!=="clean-workspace-entry.mjs").map(async name=>{
    const module=await readFile(join(source,"platform",name),"utf8");
    verifyRuntime(module,checks,"platform/"+name);
    return [name,module];
  }));
  for(const name of ASSETS)if(!(await lstat(join(source,name))).isFile())throw new Error("Missing preview asset "+name);
  await mkdir(dest); // Exclusive: refuse existing directories instead of overwriting an artifact.
  try{
    await mkdir(join(dest,"platform"));
    await Promise.all([
      writeFile(join(dest,"index.html"),personalIndex),
      writeFile(join(dest,"_headers"),"/*\n  Cache-Control: no-store\n  Referrer-Policy: no-referrer\n  X-Robots-Tag: noindex, nofollow\n"),
      writeFile(join(dest,"_redirects"),"/invite /index.html 200\n/platform-registry /index.html 200\n"+
        (personal===null?"":"/personal /personal.html 200\n/personal/confirm /personal.html 200\n")),
      ...(directory===null?[]:[writeFile(join(dest,"companies.html"),directory)]),
      ...(personal===null?[]:[writeFile(join(dest,"personal.html"),personal)]),
      ...runtime.map(([name,module])=>writeFile(join(dest,"platform",name),module)),
      ...ASSETS.map(name=>copyFile(join(source,name),join(dest,name))),
    ]);
  }catch(error){
    await rm(dest,{recursive:true,force:true});
    throw error;
  }
  return dest;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(process.argv.length!==3)throw new Error("Usage: node scripts/build-staging-preview.mjs <new-output-directory>");
    const result=await buildStagingPreview({outDir:process.argv[2],appOrigin:process.env.TEAMHUB_PREVIEW_ORIGIN,
      backendOrigin:process.env.TEAMHUB_STAGING_SUPABASE_ORIGIN,publishableKey:process.env.TEAMHUB_STAGING_SUPABASE_PUBLISHABLE_KEY,
      verifiedStagingRef:process.env.TEAMHUB_VERIFIED_STAGING_SUPABASE_REF,
      employeeTaskCompletionEnabled:process.env.TEAMHUB_EMPLOYEE_COMPANY_TASK_COMPLETION_ENABLED==="true",
      managerSaleReviewEnabled:process.env.TEAMHUB_PREVIEW_MANAGER_SALE_REVIEW_ENABLED==="true",
      managerSaleApprovalEnabled:process.env.TEAMHUB_PREVIEW_MANAGER_SALE_APPROVAL_ENABLED==="true",
      personalSignupEnabled:process.env.TEAMHUB_PERSONAL_SIGNUP_CV_ENABLED==="true",
      personalWorkspaceCommissionReviewEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_COMMISSION_REVIEW_ENABLED==="true",
      personalWorkspaceReportsSettingEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_REPORTS_SETTING_ENABLED==="true",
      personalWorkspaceTargetSaveEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_TARGET_SAVE_ENABLED==="true",
      personalWorkspaceEmployeeTargetReviewEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_EMPLOYEE_TARGET_REVIEW_ENABLED==="true",
      personalWorkspaceTargetReviewEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_TARGET_REVIEW_ENABLED==="true",
      personalWorkspaceCommissionSummaryEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_COMMISSION_SUMMARY_ENABLED==="true",
      personalWorkspaceSaleTypesEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_SALE_TYPES_ENABLED==="true",
      workspaces:process.env.TEAMHUB_WORKSPACE_CUSTOMIZATION==="true"&&process.env.TEAMHUB_PERSONAL_WORKSPACE_LIST_ENABLED!=="true",
      personalWorkspaceListEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_LIST_ENABLED==="true",
      personalCompanyCreateEnabled:process.env.TEAMHUB_PERSONAL_COMPANY_CREATE_ENABLED==="true",
      personalWorkspaceModulesEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_MODULES_ENABLED==="true",
      publicCompanyDirectoryEnabled:process.env.TEAMHUB_PUBLIC_COMPANY_DIRECTORY_ENABLED==="true",
      personalWorkspacePublicEditorEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_PUBLIC_EDITOR_ENABLED==="true",
      personalWorkspaceInterestInboxEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_INTEREST_INBOX_ENABLED==="true",
      personalWorkspaceInterestSharedCvEnabled:process.env.TEAMHUB_PERSONAL_WORKSPACE_INTEREST_SHARED_CV_ENABLED==="true",
      personalCompanyInterestSendEnabled:process.env.TEAMHUB_PERSONAL_COMPANY_INTEREST_SEND_ENABLED==="true",
      personalCompanyInterestCvEnabled:process.env.TEAMHUB_PERSONAL_COMPANY_INTEREST_CV_ENABLED==="true"});
    console.log("Isolated preview artifact: "+result);
  }catch(error){
    console.error("Preview build failed: "+error.message);
    process.exitCode=1;
  }
}
