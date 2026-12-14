// TEAMHUB_PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs node tests/personal-account-browser.mjs
import assert from "node:assert/strict";
import {access,mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {buildStagingPreview} from "../scripts/build-staging-preview.mjs";

const {chromium}=await import(pathToFileURL(resolve(process.env.TEAMHUB_PLAYWRIGHT_MODULE??"node_modules/playwright-core/index.mjs")).href);
const artifacts=await mkdtemp(join(tmpdir(),"teamhub-personal-test-"));
const appOrigin="http://127.0.0.1:19301",backendOrigin="http://127.0.0.1:19302";
const settings={appOrigin,backendOrigin,publishableKey:"sb_publishable_synthetic_personal_browser_fixture"};
const off=join(artifacts,"off"),on=join(artifacts,"on");
const sdkUrl="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm";
const sdk=`
export function createClient(url,key,{auth}){
  if(url!==${JSON.stringify(backendOrigin)}||!key.includes("synthetic")||
    auth.storageKey!=="teamhub-personal-auth-127.0.0.1:19302"||auth.flowType!=="pkce")throw new Error("Unexpected auth configuration");
  const userId="00000000-0000-4000-8000-000000000001";
  const user={id:userId,is_anonymous:false};
  let session=JSON.parse(sessionStorage.getItem("fixture-session")??"null"),subscribed=()=>{},
    provisioned=sessionStorage.getItem("fixture-provisioned")==="true";
  const loadCv=()=>JSON.parse(localStorage.getItem("fixture-cv")??'{"fields":{},"public_fields":[],"has_image":false,"image_public":false}');
  window.fixtureCalls=[];
  return {auth:{
    async getSession(){return {data:{session}};},
    onAuthStateChange(fn){subscribed=fn;return {data:{subscription:{unsubscribe(){}}}};},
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
    async signOut(){sessionStorage.removeItem("fixture-session");session=null;subscribed("SIGNED_OUT",null);return {};},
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
        return {data:{success:true,membership:{company_id:"00000000-0000-4000-8000-000000000002",role:"member",team_id:null,status:"accepted"}}};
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
  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM??"/usr/bin/chromium",
    args:["--no-sandbox","--disable-background-networking"]});
  const context=await browser.newContext({serviceWorkers:"block"});
  let requests=0;
  await context.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.href===sdkUrl){requests++;return route.fulfill({contentType:"text/javascript",body:sdk,
      headers:{"Access-Control-Allow-Origin":appOrigin}});}
    if(url.origin!==appOrigin)return route.abort();
    if(/^\/personal(?:\/confirm)?$/.test(url.pathname)){
      return route.fulfill({contentType:"text/html",body:await readFile(join(on,"personal.html"),"utf8")});
    }
    if(!/^\/platform\/[a-z-]+\.mjs$/.test(url.pathname))return route.abort();
    return route.fulfill({contentType:"text/javascript",body:await readFile(join(on,url.pathname.slice(1)),"utf8")});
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

  await page.getByLabel("رابط الدعوة",{exact:true}).fill(appOrigin+"/invite?token="+"a".repeat(64));
  await page.getByRole("button",{name:"اقبل الدعوة",exact:true}).click();
  await page.getByText("الدعوة اتقبلت على نفس حسابك.",{exact:true}).waitFor();
  assert.deepEqual((await page.evaluate(()=>window.fixtureCalls)).at(-1),["company-invitations","accept",sameUser]);
  assert.equal(await page.getByLabel("رابط الدعوة",{exact:true}).inputValue(),"");
  await page.getByRole("button",{name:"تسجيل الخروج",exact:true}).click();
  await page.getByRole("button",{name:"سجّل دخول",exact:true}).waitFor();
  assert.equal(await page.getByRole("heading",{name:"السيرة المهنية"}).count(),0);
  assert.ok(requests>0);
  console.log("Personal signup, confirmation, username recovery, CV persistence and photo replacement, and same-session invitation passed in isolated Chromium.");
}finally{
  await browser?.close();
  await rm(artifacts,{force:true,recursive:true});
}
