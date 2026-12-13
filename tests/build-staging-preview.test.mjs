import test from "node:test";
import assert from "node:assert/strict";
import {access,mkdtemp,readFile,readdir,rm} from "node:fs/promises";
import {join} from "node:path";
import {runInNewContext} from "node:vm";
import {tmpdir} from "node:os";
import {buildStagingPreview,rewriteStagingEntry,validateStagingConfig} from "../scripts/build-staging-preview.mjs";

const source=await readFile(new URL("../index.html",import.meta.url),"utf8");
const liveURL=source.match(/const SUPABASE_URL = "([^"]+)"/)[1];
const liveKey=source.match(/const SUPABASE_KEY = "([^"]+)"/)[1];
const base={appOrigin:"https://teamhub-staging.pages.dev",
  backendOrigin:"https://abcdefghijklmnopqrst.supabase.co",
  verifiedStagingRef:"abcdefghijklmnopqrst",
  publishableKey:"sb_publishable_fixture_abcdefghijklmnopqrst"};
test("requires explicit distinct preview and backend origins with a public key, never production",()=>{
  const {verifiedStagingRef,...runtime}=base;
  assert.deepEqual(validateStagingConfig(base),runtime);
  for(const patch of [{appOrigin:undefined},{backendOrigin:undefined},{publishableKey:undefined},
    {appOrigin:"https://teamhub-pro.pages.dev"},{backendOrigin:liveURL,verifiedStagingRef:new URL(liveURL).hostname.split(".")[0]},
    {verifiedStagingRef:undefined},{verifiedStagingRef:"bcdefghijklmnopqrstu"},{publishableKey:"sb_secret_abcdefghijklmnopqrstuvwxy"},
    {backendOrigin:base.backendOrigin+"/"},{backendOrigin:"https://other.example.test"},
    {backendOrigin:"https://user:pass@abcdefghijklmnopqrst.supabase.co"},
    {publishableKey:base.publishableKey+'"; alert(1)'},{appOrigin:"http://127.0.0.1:3100"},
    {appOrigin:"https://teamhub-preview.pages.dev/path"}]){
    assert.throws(()=>validateStagingConfig({...base,...patch}));
  }
  assert.throws(()=>rewriteStagingEntry(source,{...base,publishableKey:liveKey}),/live browser key/);
});
test("build is fail-closed when runtime anchors shift or production material survives",()=>{
  assert.throws(()=>rewriteStagingEntry(source.replace("const SUPABASE_URL","let SUPABASE_URL"),base),/browser backend literal/);
  assert.throws(()=>rewriteStagingEntry(source+"\n// "+liveURL,base),/Production backend material/);
  assert.throws(()=>rewriteStagingEntry(source+'\n// https://different.supabase.co',base),/Unexpected Supabase origin/);
});
test("writes a standalone preview outside the checkout, with no live runtime material or PWA worker",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"teamhub-preview-test-"));
  try{
    const outDir=join(dir,"artifact");
    await buildStagingPreview({outDir,...base});
    const html=await readFile(join(outDir,"index.html"),"utf8");
    assert.match(html,/STAGING \/ نسخة اختبار/);
    assert.match(html,/location\.origin !== "https:\/\/teamhub-staging\.pages\.dev"/);
    assert.match(html,/navigator\.serviceWorker\?\.controller/);
    assert.match(html,/connect-src https:\/\/abcdefghijklmnopqrst\.supabase\.co wss:\/\/abcdefghijklmnopqrst\.supabase\.co; worker-src 'none'/);
    assert.doesNotMatch(html,/serviceWorker\.register|rel="manifest"/);
    assert.ok(!html.includes(liveURL)&&!html.includes(liveKey));
    assert.doesNotMatch(await readFile(join(outDir,"_headers"),"utf8"),/https?:\/\//);
    assert.ok((await readdir(join(outDir,"platform"))).includes("legacy-company-context-bootstrap.mjs"));
    await assert.rejects(access(join(outDir,"service-worker.js")));
    await assert.rejects(access(join(outDir,"manifest.json")));
    await assert.rejects(buildStagingPreview({outDir,...base}),{code:"EEXIST"});
    assert.equal(await readFile(new URL("../index.html",import.meta.url),"utf8"),source);
  }finally{await rm(dir,{recursive:true,force:true});}
});

test("the generated inline bootstrap refuses both a different origin and an existing worker",()=>{
  const {html}=rewriteStagingEntry(source,base);
  const start=html.indexOf("if (location.origin !=="),end=html.indexOf("// -----",start);
  assert.ok(start>0 && end>start);
  const bootstrap=html.slice(start,end);
  for(const [origin,controller,expected] of [
    [base.appOrigin,null,true],["https://elsewhere.example.test",null,false],[base.appOrigin,{},false],
  ]){
    const calls=[],window={supabase:{createClient(...args){calls.push(args);return {fixture:true};}}};
    const realm={window,location:{origin},navigator:{serviceWorker:{controller}},document:{body:{textContent:""}}};
    if(expected){
      runInNewContext(bootstrap,realm);
      assert.deepEqual(calls[0].slice(0,2),[base.backendOrigin,base.publishableKey]);
      assert.equal(window.db.fixture,true);
    }else{
      assert.throws(()=>runInNewContext(bootstrap,realm),/preview blocked/);
      assert.deepEqual(calls,[]);
      assert.match(realm.document.body.textContent,/wrong origin or existing service worker/);
    }
  }
});


test("task completion opt-in is confined to a verified staging build",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"teamhub-task-preview-"));
  try{
    for(const enabled of [false,true]){
      const outDir=join(dir,String(enabled));
      await buildStagingPreview({outDir,...base,employeeTaskCompletionEnabled:enabled});
      const html=await readFile(join(outDir,"index.html"),"utf8");
      assert.equal(html.includes("window.TEAMHUB_EMPLOYEE_COMPANY_TASK_COMPLETION_ENABLED = true;"),enabled);
      assert.equal(html.includes("const teamHubCompanyContextEnabled = true;"),enabled);
      assert.ok(!html.includes(liveURL)&&!html.includes(liveKey));
    }
    assert.doesNotMatch(source,/window.TEAMHUB_EMPLOYEE_COMPANY_TASK_COMPLETION_ENABLED = true;/);
    await assert.rejects(buildStagingPreview({outDir:join(dir,"live"),...base,appOrigin:"https://teamhub-pro.pages.dev",
      employeeTaskCompletionEnabled:true}));
  }finally{await rm(dir,{recursive:true,force:true});}
});

test("manager sale review is a staging-only profile and approval is a separate deliberate opt-in",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"teamhub-sale-approval-preview-"));
  try{
    for(const [name,review,approval] of [["off",false,false],["review",true,false],["approve",true,true]]){
      const outDir=join(dir,name);
      await buildStagingPreview({outDir,...base,managerSaleReviewEnabled:review,managerSaleApprovalEnabled:approval});
      const html=await readFile(join(outDir,"index.html"),"utf8");
      const profile=/<script id="staging-reviewed-sale-profile">([^<]+)<\/script>/.exec(html);
      assert.equal(Boolean(profile),review);
      assert.equal(html.includes("const teamHubCompanyContextEnabled = true;"),review);
      assert.doesNotMatch(html,/serviceWorker\.register|rel="manifest"|window\.TEAMHUB_EMPLOYEE_PENDING_SALE_SUBMIT_ENABLED = true/);
      assert.ok(!html.includes(liveURL)&&!html.includes(liveKey));
      if(profile){
        for(const [origin,controller,expected] of [[base.appOrigin,null,true],["https://elsewhere.example.invalid",null,false],[base.appOrigin,{},false]]){
          const window={};
          runInNewContext(profile[1],{window,location:{origin},navigator:{serviceWorker:{controller}}});
          assert.deepEqual(window,expected?{
            TEAMHUB_COMPANY_MANAGER_SALES_ENABLED:true,
            TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED:true,
            TEAMHUB_COMPANY_SALE_REQUEST_REVIEW_ENABLED:true,
            ...(approval?{TEAMHUB_COMPANY_EXISTING_CUSTOMER_SALE_APPROVAL_ENABLED:true}:{}),
          }:{});
        }
      }
    }
    for(const [name,patch] of [
      ["missing-review",{managerSaleReviewEnabled:false}],
      ["wrong-ref",{verifiedStagingRef:"bcdefghijklmnopqrstu"}],
      ["live-app",{appOrigin:"https://teamhub-pro.pages.dev"}],
      ["live-backend",{backendOrigin:liveURL,verifiedStagingRef:new URL(liveURL).hostname.split(".")[0]}],
      ["secret",{publishableKey:"sb_secret_abcdefghijklmnopqrstuvwxy"}],
    ]){
      const outDir=join(dir,name);
      await assert.rejects(buildStagingPreview({outDir,...base,managerSaleReviewEnabled:true,managerSaleApprovalEnabled:true,...patch}));
      await assert.rejects(access(outDir),{code:"ENOENT"});
    }
    assert.doesNotMatch(source,/staging-reviewed-sale-profile/);
  }finally{await rm(dir,{recursive:true,force:true});}
});
