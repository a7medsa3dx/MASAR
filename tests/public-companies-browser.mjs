// Requires the isolated local service fixture in docs/TEAMHUB_PUBLIC_COMPANIES.md.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createServer} from "node:http";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";

const {chromium}=await import(pathToFileURL(resolve(process.env.TEAMHUB_PLAYWRIGHT_MODULE)).href);
const sdk=await readFile(process.env.TEAMHUB_BROWSER_SUPABASE_SDK,"utf8");
const fixture=await mkdtemp(join(tmpdir(),"teamhub-recruiting-"));
const artifact=join(fixture,"preview");
const backendOrigin="http://127.0.0.1:19440",appOrigin="http://127.0.0.1:19441";
const publishableKey="sb_publishable_synthetic_personal_browser_fixture";
const north="00000000-0000-4000-8000-000000000011";
const south="00000000-0000-4000-8000-000000000022";
const password="Synthetic-only-company-123!";
const recruiterId=process.env.TEAMHUB_FIXTURE_RECRUITER_ID;
assert.match(recruiterId,/^[0-9a-f-]{36}$/i);

const server=createServer(async(req,res)=>{
  const path=new URL(req.url,appOrigin).pathname.slice(1);
  if(!/^(companies\.html|platform\/[a-z-]+\.mjs)$/.test(path))return res.writeHead(404).end();
  try{
    const body=await readFile(join(artifact,path));
    res.writeHead(200,{"Content-Type":path.endsWith(".html")?"text/html; charset=utf-8":"text/javascript"}).end(body);
  }catch{res.writeHead(404).end();}
});
let browser;
try{
  execFileSync(process.execPath,["scripts/build-public-companies-preview.mjs",artifact],{env:{...process.env,
    TEAMHUB_PUBLIC_COMPANIES_INTEREST_ENABLED:"true",TEAMHUB_PREVIEW_ORIGIN:appOrigin,
    TEAMHUB_STAGING_SUPABASE_ORIGIN:backendOrigin,TEAMHUB_STAGING_SUPABASE_PUBLISHABLE_KEY:publishableKey,
  }});
  await new Promise(resolve=>server.listen(19441,"127.0.0.1",resolve));
  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM??"/usr/bin/chromium",
    args:["--no-sandbox","--disable-background-networking"]});
  async function open(){
    const context=await browser.newContext({serviceWorkers:"block"});
    await context.route("**/*",route=>{
      const url=route.request().url();
      if(url==="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm")
        return route.fulfill({contentType:"text/javascript",body:sdk+"\nexport const createClient=supabase.createClient;"});
      return [appOrigin,backendOrigin].includes(new URL(url).origin)?route.continue():route.abort();
    });
    const page=await context.newPage();
    page.setDefaultTimeout(7500);
    page.on("response",r=>{if(r.url().startsWith(backendOrigin)&&r.status()>=400)console.error("Local HTTP",r.status(),new URL(r.url()).pathname);});
    await page.goto(appOrigin+"/companies.html");
    return page;
  }
  async function login(page,name){
    await page.getByLabel("البريد الإلكتروني",{exact:true}).fill("companies-"+name+"@example.com");
    await page.getByLabel("كلمة المرور",{exact:true}).fill(password);
    await page.getByRole("button",{name:"سجّل دخول",exact:true}).click();
    await page.getByRole("button",{name:"تسجيل الخروج",exact:true}).waitFor();
  }
  const choose=(page,id)=>page.getByRole("combobox").selectOption(id);
  const chooseNorth=page=>choose(page,north);
  async function edit(page,company,name,publish,withLogo=false){
    await choose(page,company);
    await page.getByLabel("اسم الشركة المعروض",{exact:true}).fill(name);
    await page.getByLabel("نبذة الشركة",{exact:true}).fill("Fixture public summary");
    if(withLogo){
      const base64=await page.evaluate(()=>{
        const canvas=document.createElement("canvas");
        canvas.width=canvas.height=16;
        const ctx=canvas.getContext("2d");
        ctx.fillStyle="#16685c";ctx.fillRect(0,0,16,16);
        return canvas.toDataURL("image/png").split(",")[1];
      });
      await page.locator('input[type="file"]').setInputFiles({name:"logo.png",mimeType:"image/png",buffer:Buffer.from(base64,"base64")});
    }
    await page.getByLabel("انشر الصفحة",{exact:true}).setChecked(publish);
    await page.getByRole("button",{name:"احفظ الصفحة",exact:true}).click();
    await page.getByText("الصفحة اتحفظت.",{exact:true}).waitFor();
  }
  const n=await open(),s=await open();
  await login(n,"north-owner");await login(s,"south-owner");
  await edit(n,north,"Public North",true,true);
  await edit(s,south,"Hidden South",false);

  const visitor=await open();
  await visitor.getByRole("heading",{name:"Public North",exact:true}).waitFor();
  assert.equal(await visitor.getByText("Hidden South",{exact:true}).count(),0);
  const logo=visitor.getByRole("img",{name:"شعار Public North"});
  await logo.waitFor();
  await visitor.waitForFunction(()=>document.querySelector("article img")?.naturalWidth===16);
  await visitor.goto(appOrigin+"/companies.html?company=south");
  await visitor.getByText("الصفحة غير متاحة.",{exact:true}).waitFor();
  await visitor.goto(appOrigin+"/companies.html?company=north");
  await login(visitor,"applicant");
  const hello="Fixture applicant message";
  const submit=async()=>{
    await visitor.getByLabel("رسالة قصيرة",{exact:true}).fill(hello);
    await visitor.getByLabel("شارك النبذة",{exact:true}).check();
    await visitor.getByRole("button",{name:"ابعت طلب اهتمام",exact:true}).click();
    await visitor.locator("form").getByText("طلب الاهتمام اتبعت.",{exact:true}).waitFor();
  };
  await submit();
  await visitor.reload();
  await submit();
  assert.equal(await visitor.getByRole("combobox").count(),0);
  const internalCompanies=await visitor.evaluate(async({backendOrigin,publishableKey})=>{
    const {access_token}=JSON.parse(localStorage.getItem("teamhub-personal-auth-127.0.0.1:19440"));
    const reply=await fetch(backendOrigin+"/rest/v1/companies?select=id",{
      headers:{apikey:publishableKey,Authorization:"Bearer "+access_token},
    });
    return {status:reply.status,rows:await reply.json()};
  },{backendOrigin,publishableKey});
  assert.deepEqual(internalCompanies,{status:200,rows:[]});

  await n.reload();
  await chooseNorth(n);
  await n.getByText(hello,{exact:true}).waitFor();
  assert.equal(await n.getByText(hello,{exact:true}).count(),1);
  await n.getByText("Opted-in fixture bio",{exact:true}).waitFor();
  assert.equal(await n.getByText("Unshared private skills",{exact:true}).count(),0);
  await s.reload();
  await choose(s,south);
  await s.getByText("مفيش طلبات اهتمام.",{exact:true}).waitFor();
  assert.equal(await s.getByText(hello,{exact:true}).count(),0);
  assert.equal(await s.getByRole("combobox").locator("option").count(),2);

  const member=await open();
  await login(member,"recruiter");
  assert.equal(await member.getByRole("combobox").count(),0);
  await n.getByLabel("معرّف حساب عضو الشركة",{exact:true}).fill(recruiterId);
  await n.getByRole("button",{name:"احفظ الصلاحية",exact:true}).click();
  await n.getByText("الصلاحية اتحدّثت.",{exact:true}).waitFor();
  await member.reload();await chooseNorth(member);
  await member.getByText(hello,{exact:true}).waitFor();
  assert.equal(await member.getByLabel("اسم الشركة المعروض",{exact:true}).count(),0);
  await n.getByLabel("يسمح له بقراءة طلبات الاهتمام",{exact:true}).uncheck();
  await n.getByRole("button",{name:"احفظ الصلاحية",exact:true}).click();
  await n.getByText("الصلاحية اتحدّثت.",{exact:true}).waitFor();
  await member.reload();
  await member.getByRole("heading",{name:"Public North",exact:true}).waitFor();
  assert.equal(await member.getByText(hello,{exact:true}).count(),0);

  await n.getByLabel("انشر الصفحة",{exact:true}).uncheck();
  await n.getByRole("button",{name:"احفظ الصفحة",exact:true}).click();
  await n.getByText("الصفحة اتحفظت.",{exact:true}).waitFor();
  await visitor.reload();
  await visitor.getByText("الصفحة غير متاحة.",{exact:true}).waitFor();
  console.log("PASS Chromium + local Auth/PostgREST/Edge: directory, logo, hide, opt-in CV sharing, retry, private inbox, delegation and no membership");
}finally{
  await browser?.close();
  if(server.listening)await new Promise(resolve=>server.close(resolve));
  await rm(fixture,{recursive:true,force:true});
}
