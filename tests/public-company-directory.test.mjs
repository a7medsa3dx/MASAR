import test from "node:test";
import assert from "node:assert/strict";
import {access,mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {buildPublicCompanyDirectoryHandler} from "../supabase/functions/public-company-directory/handler.mjs";
import {buildStagingPreview} from "../scripts/build-staging-preview.mjs";
const app="http://127.0.0.1:19381",backend="http://127.0.0.1:19382";
const invoke=(handler,body,origin=app)=>handler(new Request(backend,{method:"POST",headers:{Origin:origin},body:JSON.stringify(body)}));
const sample={slug:"company-01",name:"Public North",summary:"Chosen text",logo_png:"aGVsbG8=",private_column:"never exposed"};

test("publication handler default off, bounded input, field projection, sanitization, and no operations other than read",async()=>{
  let calls=0;
  const deps={origin:app,getService:()=>({async rpc(name,{p_action,p_slug}){
    assert.equal(name,"read_public_company_directory");calls++;
    return {data:p_action==="directory"?[sample]:p_slug===sample.slug?sample:null};
  }}),sanitizeLogo:async()=>{throw Error("Invalid PNG");}};
  assert.equal((await invoke(buildPublicCompanyDirectoryHandler(deps),{action:"directory"})).status,403);
  const active=buildPublicCompanyDirectoryHandler({...deps,enabled:()=>true});
  assert.equal((await invoke(active,{action:"directory"},"http://unrelated.invalid")).status,403);
  for(const payload of [{action:"edit"},{action:"interest"},{action:"directory",company_id:"x"},
    {action:"page",slug:"../south"},{action:"directory",after:null}]){
    assert.equal((await invoke(active,payload)).status,400);
  }
  assert.equal((await invoke(active,{action:"directory",after:"x".repeat(600)})).status,413);
  assert.equal(calls,0);
  const list=await invoke(active,{action:"directory"});
  assert.equal(list.headers.get("access-control-allow-origin"),app);
  assert.deepEqual((await list.json()).entries,[{slug:sample.slug,name:sample.name,summary:sample.summary}]);
  assert.deepEqual((await (await invoke(active,{action:"page",slug:sample.slug})).json()).page,
    {slug:sample.slug,name:sample.name,summary:sample.summary,logo_png:null});
  assert.equal((await invoke(active,{action:"page",slug:"hidden-company"})).status,404);
});

const sqlPath=new URL("../supabase/drafts/20261212_public_company_directory.sql.draft",import.meta.url);
test("actual publication draft returns only active, published rows in stable pages",{
  skip:!process.env.TEAMHUB_PGLITE_MODULE,
},async()=>{
  const {PGlite}=await import(pathToFileURL(process.env.TEAMHUB_PGLITE_MODULE).href);
  const db=new PGlite();
  try{
    await db.exec(`create role anon; create role authenticated;create role service_role;
      create schema private;create table public.companies(id uuid primary key,slug text unique,status text,internal_name text);
      insert into public.companies select gen_random_uuid(),'company-'||lpad(i::text,2,'0'),'active','Internal '||i
        from generate_series(1,29) g(i);
      update public.companies set status='suspended' where slug='company-29';`);
    await db.exec(await readFile(sqlPath,"utf8"));
    await db.exec(`insert into private.company_public_pages (company_id,name,summary,published)
       select id,'Public '||slug,'Published text',slug<>'company-28' from public.companies;`);
    await db.exec("set role anon");
    await assert.rejects(db.query("select public.read_public_company_directory('directory',null)"),{code:"42501"});
    await db.exec("reset role; set role service_role");
    await assert.rejects(db.query("select * from private.company_public_pages"),{code:"42501"});
    const read=async (action,slug=null)=>(await db.query("select public.read_public_company_directory($1,$2) as data",[action,slug])).rows[0].data;
    const list=await read("directory");
    assert.equal(list.length,25);
    assert.deepEqual(Object.keys(list[0]).sort(),["name","slug","summary"]);
    assert.deepEqual((await read("directory",list.at(-1).slug)).map(x=>x.slug),["company-26","company-27"]);
    assert.equal(await read("page","company-28"),null);
    assert.equal(await read("page","company-29"),null);
    assert.equal((await read("page","company-27")).name,"Public company-27");
    await assert.rejects(read("edit","company-27"),{code:"22023"});
  }finally{await db.close();}
});

const browserVariables=process.env.TEAMHUB_PLAYWRIGHT_MODULE&&process.env.TEAMHUB_CHROMIUM;
test("preview is opt-in and real browser renders only the public directory and exact page",{skip:!browserVariables},async()=>{
  const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE).href);
  const tmp=await mkdtemp(join(tmpdir(),"public-fixture-"));
  let browser;
  try{
    const config={appOrigin:app,backendOrigin:backend,publishableKey:"sb_publishable_isolated_company_public_fixture"};
    const off=join(tmp,"off"),on=join(tmp,"on");
    await buildStagingPreview({outDir:off,...config});
    await assert.rejects(access(join(off,"companies.html")),{code:"ENOENT"});
    await buildStagingPreview({outDir:on,...config,publicCompanyDirectoryEnabled:true});
    assert.match(await readFile(join(on,"index.html"),"utf8"),/href="\/companies\.html"/);
    browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM,args:["--no-sandbox"]});
    const context=await browser.newContext({serviceWorkers:"block",viewport:{width:360,height:800}});
    const page=await context.newPage();page.setDefaultTimeout(5000);
    const calls=[];
    const handler=buildPublicCompanyDirectoryHandler({origin:app,enabled:()=>true,sanitizeLogo:()=>null,
      getService:()=>({async rpc(_,body){calls.push(body);return {data:body.p_action==="directory"?[sample]:
        body.p_slug===sample.slug?sample:null};}})});
    await context.route("**/*",async route=>{
      const url=new URL(route.request().url()),req=route.request();
      if(url.origin===backend&&url.pathname==="/functions/v1/public-company-directory"){
        assert.equal(req.headers().authorization,undefined);
        const result=await handler(new Request(url,{method:req.method(),headers:{...req.headers(),origin:app},
          ...(req.method()==="POST"?{body:req.postData()}:{} )}));
        return route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:await result.text()});
      }
      if(url.origin!==app||!["/companies.html","/platform/public-company-directory.mjs"].includes(url.pathname))return route.abort();
      return route.fulfill({contentType:url.pathname.endsWith(".mjs")?"application/javascript":"text/html",
        body:await readFile(join(on,url.pathname.slice(1)),"utf8")});
    });
    await page.goto(app+"/companies.html");
    await page.getByRole("link",{name:"Public North"}).click();
    await page.getByRole("heading",{name:"Public North"}).waitFor();
    assert.equal(await page.getByText("never exposed").count(),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.goto(app+"/companies.html?company=hidden-company");
    await page.getByText("الصفحة دي مش متاحة.").waitFor();
    assert.deepEqual(calls.map(x=>x.p_action),["directory","page","page"]);
  }finally{await browser?.close();await rm(tmp,{recursive:true,force:true});}
});
