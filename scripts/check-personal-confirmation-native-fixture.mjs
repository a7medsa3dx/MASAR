import assert from "node:assert/strict";
import {createHmac,randomBytes} from "node:crypto";
import {createServer} from "node:net";
import {once} from "node:events";
import {realpath} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {confirmPersonalAccount,consumePersonalAccountLink,createPersonalAccountClient,registerPersonalAccount}
  from "../platform/personal-account-auth.mjs";
import {withDisposableGoTrue} from "./check-operational-auth-fixture.mjs";

const recipient="personal@fixture.example.com";

async function captureLocalConfirmation(){
  const sockets=new Set(),messages=[];
  const server=createServer(socket=>{
    sockets.add(socket);socket.on("close",()=>sockets.delete(socket));socket.on("error",()=>socket.destroy());
    socket.setTimeout(3000,()=>socket.destroy());socket.setEncoding("utf8");
    const reply=line=>socket.write(line+"\r\n");
    let buffer="",text="",inData=false,accepted=false;
    reply("220 loopback fixture");
    socket.on("data",chunk=>{
      buffer+=chunk;
      if(buffer.length+text.length>65536){socket.destroy();return;}
      for(let br; (br=buffer.indexOf("\r\n"))>=0;){
        const line=buffer.slice(0,br);buffer=buffer.slice(br+2);
        if(inData){
          if(line==="."){messages.push(text);text="";inData=false;accepted=false;reply("250 captured locally");}
          else text+=line+"\r\n";
        }else if(/^(EHLO|HELO|MAIL FROM:)/i.test(line))reply("250 loopback");
        else if(/^RCPT TO:/i.test(line)){
          accepted=line.toLowerCase()==="rcpt to:<"+recipient+">";
          reply(accepted?"250 local test recipient":"550 fixture recipient only");
        }else if(line==="DATA"&&accepted){inData=true;reply("354 send local fixture data");}
        else if(line==="QUIT"){socket.end("221 loopback\r\n");return;}
        else reply("503 command not accepted");
      }
    });
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  return {port:server.address().port,messages,close:async()=>{
    for(const socket of sockets)socket.destroy();
    await new Promise(resolve=>server.close(resolve));
  }};
}

export async function checkPersonalConfirmationNative(options,sdkPath,postgrestBinary,verifiedScenario=null){
  const mail=await captureLocalConfirmation();
  try{
    const appOrigin="http://127.0.0.1:"+await options.loopbackPort();
    const callback=appOrigin+"/personal/confirm";
    await withDisposableGoTrue({...options,mail:{port:mail.port,appOrigin}},async({authOrigin,request,database})=>{
      const {createClient}=await import(pathToFileURL(await realpath(sdkPath)));
      if(options.browserScenario){
        await options.connected(database,db=>options.browserScenario({db,database,createClient,authOrigin,appOrigin,request,recipient,
          getConfirmationLink:()=>{
            assert.equal(mail.messages.length,1);
            const html=mail.messages[0].replace(/=\r\n/g,"").replace(/=3D/g,"=").replace(/&amp;/g,"&");
            const href=html.match(/href="([^"]+\/verify\?[^"]+)"/)?.[1];
            assert.ok(href,"No verification link was captured");
            return new URL(href);
          }}));
        return;
      }
      const storage=new Map();
      const supabase=createPersonalAccountClient((url,key,config)=>createClient(url,key,{
        ...config,auth:{...config.auth,autoRefreshToken:false,storage:{
          getItem:key=>storage.get(key)??null,setItem:(key,value)=>{storage.set(key,value);},removeItem:key=>{storage.delete(key);},
        }},
        global:{fetch:(input,init)=>{
          const route=new URL(input);
          if(route.origin!==authOrigin||!route.pathname.startsWith("/auth/v1/"))throw Error("Only fixture Auth requests are allowed");
          return fetch(authOrigin+route.pathname.slice(8)+route.search,{...init,redirect:"error"});
        }},
      }),authOrigin,"sb_publishable_isolated_confirmation_fixture");
      const rejected=await request("/signup",{body:{email:recipient,password:"lowercase1234"}});
      assert.ok([400,422].includes(rejected.status));
      assert.equal(mail.messages.length,0);
      const password="Aa0!"+randomBytes(12).toString("hex");
      assert.equal(await registerPersonalAccount({supabase,email:recipient,username:"fixture-personal",password,emailRedirectTo:callback}),"check_email");
      assert.equal((await supabase.auth.getSession()).data.session,null);
      assert.equal((await request("/token?grant_type=password",{body:{email:recipient,password}})).status,400);
      assert.equal(mail.messages.length,1);
      const html=mail.messages[0].replace(/=\r\n/g,"").replace(/=3D/g,"=").replace(/&amp;/g,"&");
      const href=html.match(/href="([^"]+\/verify\?[^"]+)"/)?.[1];
      assert.ok(href,"No verification link was captured");
      const link=new URL(href);
      assert.equal(link.origin,authOrigin);assert.equal(link.pathname,"/verify");
      assert.equal(link.searchParams.get("redirect_to"),callback);
      const verified=await fetch(link,{redirect:"manual",signal:AbortSignal.timeout(2500)});
      assert.ok([302,303,307].includes(verified.status));
      const redirected=new URL(verified.headers.get("location"));
      assert.equal(redirected.origin,appOrigin);assert.equal(redirected.pathname,"/personal/confirm");
      assert.equal(redirected.hash,"");
      let cleanPath=null;
      const {code,invalidConfirmation}=consumePersonalAccountLink({location:{href:redirected.href},
        history:{state:null,replaceState(_state,_unused,path){cleanPath=path;}}});
      assert.ok(code);assert.equal(invalidConfirmation,false);assert.equal(cleanPath,"/personal");
      const userId=await confirmPersonalAccount({supabase,code});
      assert.ok(userId,"The actual SDK could not exchange the confirmation code");
      const {data:{session}}=await supabase.auth.getSession();
      assert.equal(session.user.id,userId);
      const identity=await request("/user",{bearer:session.access_token});
      assert.equal(identity.status,200);
      const user=await identity.json();
      assert.equal(user.id,userId);assert.equal(user.email,recipient);assert.ok(user.email_confirmed_at);
      if(verifiedScenario){
        await options.connected(database,db=>verifiedScenario({db,database,session,createClient,authOrigin,appOrigin,request}));
        return;
      }
      // Create synthetic owners in the local Auth instance without sending any SMTP mail.
      const fixtureOwner=async suffix=>{
        const base64=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
        const encoded=base64({alg:"HS256",typ:"JWT"})+"."+base64({role:"service_role",exp:Math.floor(Date.now()/1000)+60});
        const bearer=encoded+"."+createHmac("sha256",options.secret).update(encoded).digest("base64url");
        const email="interest-"+suffix+"@fixture.example.com",password="Aa0!"+randomBytes(16).toString("hex");
        const created=await request("/admin/users",{bearer,body:{email,password,email_confirm:true}});
        assert.ok(created.ok,"Synthetic owner creation status "+created.status);
        const login=await request("/token?grant_type=password",{body:{email,password}});
        assert.equal(login.status,200);
        const ownerSession=await login.json();
        assert.equal(ownerSession.user.email,email);
        assert.ok(ownerSession.user.email_confirmed_at);
        return ownerSession;
      };
      await options.connected(database,async db=>{
        assert.deepEqual((await db.query("select id,email from auth.users")).rows,[{id:userId,email:recipient}]);
        assert.equal((await db.query("select to_regclass('public.company_memberships') as membership")).rows[0].membership,null);
        const {checkPersonalCvNative}=await import("./check-personal-cv-native-fixture.mjs");
        await checkPersonalCvNative({db,dbPort:options.dbPort,database,authOrigin,appOrigin,postgrestBinary,
          loopbackPort:options.loopbackPort,createClient,session,fixtureOwner,authJwtSecret:options.secret,sdkModule:await realpath(sdkPath)});
      });
      console.log("Real GoTrue signup: local SMTP confirmation, no pre-confirmation session, PKCE callback scrubbing and actual SDK exchange.");
    });
  }finally{await mail.close();}
}
