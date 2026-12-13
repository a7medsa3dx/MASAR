import assert from "node:assert/strict";
import {mkdtemp,readFile,readdir,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {buildCleanWorkspacePreview} from "../scripts/build-clean-workspace-preview.mjs";
import {startCleanWorkspace,validateCleanWorkspaceConfig} from "../platform/clean-workspace-entry.mjs";

const configured={appOrigin:"https://teamhub-pro-clean-preview.pages.dev",
  backendOrigin:"https://fjtglmttcltvtwykdxea.supabase.co",publishableKey:"sb_publishable_fixture_clean_placeholder"};

test("rejects mixed origins, legacy backend, unrelated preview, and non-browser credentials",()=>{
  assert.deepEqual(validateCleanWorkspaceConfig(configured),configured);
  for(const changes of [{backendOrigin:"https://xksqddhhnrpmutkxjjaj.supabase.co"},
    {backendOrigin:"https://aaaaaaaaaaaaaaaaaaaa.supabase.co"},
    {appOrigin:"https://teamhub-pro.pages.dev"},{appOrigin:"http://127.0.0.1:19001"},
    {publishableKey:"sb_secret_fixture_placeholder"}]){
    assert.throws(()=>validateCleanWorkspaceConfig({...configured,...changes}));
  }
});

test("returns before loading SDK outside the configured origin, route, or independent service worker scope",async()=>{
  for(const [origin,pathname,controller] of [["https://teamhub-pro.pages.dev","/personal",null],
    [configured.appOrigin,"/employees",null],[configured.appOrigin,"/",{}]]){
    const window={location:{origin,pathname},navigator:{serviceWorker:{controller}},
      get document(){throw new Error("Must not touch document");}};
    assert.equal(await startCleanWorkspace(configured,window),null);
  }
});

test("packages only dedicated shell and routes; won't overwrite an existing output",async()=>{
  const tmp=await mkdtemp(join(tmpdir(),"clean-package-"));
  try{
    const outDir=join(tmp,"output");
    await buildCleanWorkspacePreview({outDir,...configured});
    assert.deepEqual((await readdir(outDir)).sort(),["404.html","_redirects","index.html","platform"]);
    const html=await readFile(join(outDir,"index.html"),"utf8");
    assert.match(html,/connect-src https:\/\/fjtglmttcltvtwykdxea\.supabase\.co;/);
    assert.match(html,/worker-src 'none'/);
    assert.doesNotMatch(html,/xksqddhhnrpmutkxjjaj|service-worker\.js|manifest\.json/);
    assert.equal((await readdir(join(outDir,"platform"))).some(name=>/invite|personal-cv/.test(name)),false);
    assert.match(await readFile(join(outDir,"_redirects"),"utf8"),/^\/personal\/confirm \/index\.html 200$/m);
    await assert.rejects(buildCleanWorkspacePreview({outDir,...configured}),{code:"EEXIST"});
    assert.equal(await readFile(join(outDir,"index.html"),"utf8"),html);
  }finally{await rm(tmp,{recursive:true,force:true});}
});
