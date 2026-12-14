import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {resolve} from "node:path";
import {createInterface} from "node:readline";
import {fileURLToPath,pathToFileURL} from "node:url";
import {crc32,deflateSync} from "node:zlib";

const [mediaCheckout]=process.argv.slice(2);
assert.ok(mediaCheckout,"Pass a separate checkout of codex/post-media");
const entry=resolve(mediaCheckout,"supabase/functions/profile-post-images/index.ts");
const {chromium}=await import(pathToFileURL(resolve(process.env.TEAMHUB_PLAYWRIGHT_MODULE)));
const sdk=await readFile(process.env.TEAMHUB_BROWSER_SUPABASE_SDK,"utf8");
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const author=id(1),image=id(2),revision=id(3),post=id(4);
const ownerToken="owner-fixture-token",serviceKey="service-fixture-token";
const edgeBrowserOrigin="https://teamhub-pro.pages.dev"; // Origin header only; all requests go to loopback.
const bucket="teamhub-profile-post-images";
const postRow={id:post,body:"Synthetic private draft",visibility:"private",created_at:"2026-12-11T09:00:00Z",content_revision:revision};
const state={reservations:new Map(),objects:new Map(),requests:[],receipts:[],writes:0,finalizations:0,denyPreview:false};

function chunk(type,bytes){
  const output=Buffer.alloc(12+bytes.length);
  output.writeUInt32BE(bytes.length,0);
  output.write(type,4,"ascii");
  output.set(bytes,8);
  output.writeUInt32BE(crc32(output.subarray(4,-4)),output.length-4);
  return output;
}
const header=Buffer.alloc(13);
header.writeUInt32BE(1,0);header.writeUInt32BE(1,4);header.set([8,6],8);
const png=Buffer.concat([
  Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),
  chunk("tEXt",Buffer.from("Author\0fixture-only metadata")),
  chunk("IDAT",deflateSync(Buffer.of(0,34,65,17,255))),chunk("IEND",Buffer.alloc(0)),
]);

const html=`<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline'; connect-src 'self'; img-src blob:">
<body><main id="posts"></main><script src="/fixture-sdk.js"></script><script type="module">
import {mountProfileTextPostsView} from "/platform/profile-text-posts-view.mjs";
const client=supabase.createClient(location.origin,"anon-fixture-key",{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
const db={auth:{async getSession(){return {data:{session:{user:{id:${JSON.stringify(author)}},access_token:${JSON.stringify(ownerToken)}}}};}},
  functions:client.functions,supabaseUrl:client.supabaseUrl,supabaseKey:client.supabaseKey};
mountProfileTextPostsView({root:document.querySelector("#posts"),supabase:db,sessionUserId:${JSON.stringify(author)},
  locale:"en",editingEnabled:true,imageUploadEnabled:true});
</script></body></html>`;

function json(res,status,data){
  res.writeHead(status,{"Content-Type":"application/json"}).end(JSON.stringify(data));
}
async function collect(req){
  const pieces=[];
  for await(const part of req)pieces.push(part);
  return Buffer.concat(pieces);
}

function rpc(name,args){
  if(name==="reserve_private_profile_post_image"){
    if(args.p_actor!==author||args.p_post!==post)return [403,{code:"42501",message:"Fixture ownership rejected"}];
    const old=state.reservations.get(args.p_request);
    if(old){
      if(JSON.stringify(old.args)!==JSON.stringify(args))return [409,{code:"PT409",message:"Fixture reservation mismatch"}];
      return [200,[{image_id:image,finalized:old.finalized}]];
    }
    if([...state.reservations.values()].some(row=>row.args.p_ordinal===args.p_ordinal)){
      return [409,{code:"PT409",message:"Fixture slot occupied"}];
    }
    state.reservations.set(args.p_request,{args,finalized:false});
    return [200,[{image_id:image,finalized:false}]];
  }
  if(name==="finalize_private_profile_post_image"){
    const row=state.reservations.get(args.p_request);
    assert.equal(args.p_actor,author);
    assert.equal(args.p_post,post);
    assert.equal(row.args.p_sha256,args.p_verified_sha256);
    assert.equal(state.objects.size,1);
    assert.ok(state.objects.has([author,post,image].join("/")));
    row.finalized=true;
    state.finalizations++;
    return [200,image];
  }
  if(name==="resolve_profile_post_image"){
    const row=[...state.reservations.values()].find(value=>value.finalized);
    if(state.denyPreview||!row||args.p_viewer!==author||args.p_post!==post||args.p_image!==image)return [200,[]];
    return [200,[{object_name:[author,post,image].join("/"),mime_type:"image/png",byte_length:row.args.p_bytes}]];
  }
  if(name==="list_profile_post_images"){
    assert.equal(args.p_viewer,author);
    assert.equal(args.p_post,post);
    return [200,[...state.reservations.values()].filter(row=>row.finalized)
      .map(row=>({image_id:image,ordinal:row.args.p_ordinal,mime_type:"image/png"}))];
  }
  assert.fail("Unexpected RPC "+name);
}

let edgeOrigin,origin;
const errors=[];
const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,origin).pathname;
    if(path==="/")return res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"}).end(html);
    if(path==="/fixture-sdk.js")return res.writeHead(200,{"Content-Type":"text/javascript"}).end(sdk);
    if(/^\/platform\/[a-z-]+\.mjs$/.test(path)){
      return res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(new URL(".."+path,import.meta.url)));
    }

    const auth=req.headers.authorization;
    if(path==="/functions/v1/profile-text-posts"){
      assert.equal(auth,"Bearer "+ownerToken);
      const body=JSON.parse(await collect(req));
      if(body.action==="list")return json(res,200,{success:true,posts:[postRow],page:0,has_next:false});
      assert.equal(body.post_id,post);
      if(body.action==="edit_body"){
        assert.equal(body.expected_revision,postRow.content_revision);
        assert.equal(body.expected_visibility,"private");
        postRow.body=body.body;
        postRow.content_revision=id(5);
      }else assert.equal(body.action,"get_edit_state");
      return json(res,200,{success:true,post:postRow});
    }

    if(path==="/functions/v1/profile-post-images"){
      assert.equal(auth,"Bearer "+ownerToken);
      const raw=await collect(req);
      const upload=req.headers["content-type"]==="image/png";
      if(upload)state.requests.push({
        id:req.headers["x-teamhub-upload-id"],slot:req.headers["x-teamhub-image-slot"],post:req.headers["x-teamhub-post-id"],raw,
      });
      const headers=new Headers({origin:edgeBrowserOrigin});
      for(const name of ["authorization","content-type","x-teamhub-upload-id","x-teamhub-image-slot","x-teamhub-post-id"]){
        if(req.headers[name])headers.set(name,req.headers[name]);
      }
      const response=await fetch(edgeOrigin+path,{method:"POST",headers,body:raw,redirect:"error"});
      assert.equal(response.headers.get("access-control-allow-origin"),edgeBrowserOrigin);
      if(response.headers.get("content-type")==="image/png"){
        return res.writeHead(response.status,{"Content-Type":"image/png"}).end(Buffer.from(await response.arrayBuffer()));
      }
      const data=await response.json();
      if(upload&&response.ok){
        state.receipts.push(data);
        if(state.receipts.length===1)return json(res,503,{error:"Fixture drops the first committed receipt"});
      }
      return json(res,response.status,data);
    }

    if(path==="/auth/v1/user"){
      assert.equal(auth,"Bearer "+ownerToken);
      return json(res,200,{id:author,role:"authenticated",aud:"authenticated",is_anonymous:false});
    }
    assert.equal(auth,"Bearer "+serviceKey);
    const rpcPrefix="/rest/v1/rpc/";
    if(path.startsWith(rpcPrefix))return json(res,...rpc(path.slice(rpcPrefix.length),JSON.parse(await collect(req))));
    const objectPath=path.match(new RegExp("^/storage/v1/object/(?:authenticated/)?"+bucket+"/(.+)$"))?.[1];
    if(objectPath&&req.method==="POST"){
      assert.equal(req.headers["x-upsert"],"false");
      assert.equal(req.headers["content-type"],"image/png");
      assert.equal(state.objects.has(objectPath),false);
      state.writes++;
      state.objects.set(objectPath,await collect(req));
      return json(res,200,{Key:bucket+"/"+objectPath});
    }
    if(objectPath&&req.method==="GET"){
      const data=state.objects.get(objectPath);
      assert.ok(data,"Fixture object exists");
      return res.writeHead(200,{"Content-Type":"image/png","Content-Length":data.length}).end(data);
    }
    assert.fail("Unexpected fixture endpoint "+path);
  }catch(error){
    errors.push(error);
    res.writeHead(500).end("Fixture failure");
  }
});
server.listen(0,"127.0.0.1");await once(server,"listening");
origin="http://127.0.0.1:"+server.address().port;

const bootstrap=fileURLToPath(new URL("./fixtures/profile-post-image-edge.mjs",import.meta.url));
const names=["SUPABASE_URL","SUPABASE_ANON_KEY","SUPABASE_SERVICE_ROLE_KEY","TENANT_PROFILE_POST_IMAGE_UPLOAD_ENABLED",
  "TENANT_PROFILE_POST_IMAGE_READ_ENABLED","TEAMHUB_STAGING_PREVIEW_ORIGIN","TEAMHUB_STAGING_SUPABASE_ORIGIN"];
const child=spawn(process.env.TEAMHUB_DENO??"deno",[
  "run","--no-config","--no-lock","--cached-only","--allow-read="+resolve(mediaCheckout,"supabase/functions"),"--allow-net=127.0.0.1","--allow-env="+names.join(","),bootstrap,entry,
],{env:{
  PATH:process.env.PATH,DENO_DIR:process.env.DENO_DIR,
  SUPABASE_URL:origin,SUPABASE_ANON_KEY:"anon-fixture-key",SUPABASE_SERVICE_ROLE_KEY:serviceKey,
  TENANT_PROFILE_POST_IMAGE_UPLOAD_ENABLED:"true",TENANT_PROFILE_POST_IMAGE_READ_ENABLED:"true",
},stdio:["ignore","pipe","inherit"]});
const lines=createInterface({input:child.stdout});
let browser;
try{
  const [line]=await Promise.race([
    once(lines,"line",{signal:AbortSignal.timeout(15000)}),
    once(child,"exit").then(([code])=>{throw new Error("Edge fixture exited before listening ("+code+")");}),
  ]);
  assert.match(line,/^EDGE_PORT=\d+$/);
  edgeOrigin="http://127.0.0.1:"+line.split("=")[1];
  const preflight=await fetch(edgeOrigin+"/functions/v1/profile-post-images",{method:"OPTIONS",headers:{origin:edgeBrowserOrigin,
    "access-control-request-method":"POST","access-control-request-headers":"authorization, content-type, x-teamhub-upload-id, x-teamhub-image-slot, x-teamhub-post-id"}});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get("access-control-allow-origin"),edgeBrowserOrigin);
  for(const expected of ["x-teamhub-upload-id","x-teamhub-image-slot","x-teamhub-post-id"]){
    assert.ok(preflight.headers.get("access-control-allow-headers").split(",").map(value=>value.trim()).includes(expected));
  }

  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM??"/usr/bin/chromium",
    args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
  const context=await browser.newContext({serviceWorkers:"block"});
  await context.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await context.routeWebSocket("**/*",socket=>socket.close());
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(origin);
  await page.locator("summary").getByText("My posts",{exact:true}).click();
  await page.getByRole("button",{name:"Edit text…",exact:true}).click();
  const editor=page.locator("article");
  const file=editor.locator("input[type=file]");
  const selectFile=()=>file.setInputFiles({name:"fixture.png",mimeType:"image/png",buffer:png});
  const preview=editor.getByRole("img",{name:"Selected image preview"});
  await selectFile();
  await preview.waitFor();
  await page.waitForFunction(()=>document.querySelector("article img")?.naturalWidth===1);
  await editor.getByRole("button",{name:"Cancel image selection"}).click();
  await preview.waitFor({state:"hidden"});
  assert.equal(await file.inputValue(),"");
  assert.equal(state.requests.length,0);

  await selectFile();
  await editor.getByRole("button",{name:"Upload image",exact:true}).click();
  await editor.getByText("Could not confirm the upload. Retry with the same image.").waitFor();
  assert.equal(state.receipts.length,1);
  assert.equal(state.writes,1);
  await editor.getByRole("button",{name:"Retry upload",exact:true}).click();
  await editor.getByText("Image uploaded.",{exact:true}).waitFor();
  assert.equal(state.requests.length,2);
  assert.deepEqual(state.requests[0],state.requests[1]);
  assert.deepEqual(state.requests[0].raw,png);
  assert.equal(state.requests[0].post,post);
  assert.equal(state.requests[0].slot,"1");
  assert.match(state.requests[0].id,/^[0-9a-f-]{36}$/i);
  assert.equal(state.reservations.size,1);
  assert.equal(state.writes,1);
  assert.equal(state.finalizations,2); // The handler rechecks and finalizes exact retries idempotently.
  assert.deepEqual(state.receipts,[{image_id:image,ordinal:1,mime_type:"image/png"},{image_id:image,ordinal:1,mime_type:"image/png"}]);
  assert.ok(![...state.objects.values()][0].includes("fixture-only metadata"));

  await editor.getByRole("textbox",{name:"Post text"}).fill("Saved synthetic draft");
  await editor.getByRole("button",{name:"Save private edit"}).click();
  await editor.getByText("Saved synthetic draft",{exact:true}).waitFor();
  await editor.getByRole("button",{name:"Edit text…",exact:true}).click();
  await editor.getByText("Image uploaded.",{exact:true}).waitFor();
  assert.equal(await editor.getByRole("textbox",{name:"Post text"}).inputValue(),"Saved synthetic draft");
  assert.equal(state.requests.length,2);

  const response=await fetch(origin+"/functions/v1/profile-post-images",{method:"POST",
    headers:{Authorization:"Bearer "+ownerToken,"Content-Type":"application/json"},body:JSON.stringify({action:"list",post_id:post})});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{images:[{image_id:image,ordinal:1,mime_type:"image/png"}]});
  const download=await fetch(origin+"/functions/v1/profile-post-images",{method:"POST",
    headers:{Authorization:"Bearer "+ownerToken,"Content-Type":"application/json"},
    body:JSON.stringify({action:"download",post_id:post,image_id:image})});
  assert.equal(download.status,200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()),[...state.objects.values()][0]);

  await editor.getByRole("combobox",{name:"Image slot"}).selectOption("2");
  await file.setInputFiles({name:"corrupt-fixture.png",mimeType:"image/png",buffer:Buffer.from("not a PNG")});
  const rejected=page.waitForResponse(result=>result.url().endsWith("/functions/v1/profile-post-images"));
  await editor.getByRole("button",{name:"Upload image",exact:true}).click();
  const invalid=await rejected;
  assert.equal(invalid.status(),400);
  assert.deepEqual(await invalid.json(),{error:"Invalid PNG."});
  await editor.getByText("Invalid PNG. Choose another file.",{exact:true}).waitFor();
  await file.waitFor({state:"visible"});
  assert.equal(await file.inputValue(),"");
  assert.equal(await editor.getByRole("button",{name:"Retry upload",exact:true}).count(),0);
  assert.equal(await editor.getByRole("button",{name:"Upload image",exact:true}).isDisabled(),true);
  assert.equal(state.requests.length,3);
  await selectFile();
  await preview.waitFor();
  assert.equal(await editor.getByRole("button",{name:"Upload image",exact:true}).isEnabled(),true);
  await editor.getByRole("button",{name:"Cancel image selection"}).click();
  assert.equal(state.requests.length,3);
  assert.equal(state.reservations.size,1);
  assert.equal(state.writes,1);

  await page.reload();
  await page.locator("summary").getByText("My posts",{exact:true}).click();
  await page.getByRole("button",{name:"Edit text…",exact:true}).click();
  await editor.getByRole("textbox",{name:"Post text"}).waitFor();
  assert.equal(await editor.getByRole("textbox",{name:"Post text"}).inputValue(),"Saved synthetic draft");
  await editor.getByRole("option",{name:"1 — Occupied",exact:true}).waitFor({state:"attached"});
  await editor.getByText("Image slot occupied.",{exact:true}).waitFor();
  const savedPreview=editor.getByRole("img",{name:"Saved image"});
  await savedPreview.waitFor();
  await page.waitForFunction(()=>document.querySelector('article img[alt="Saved image"]')?.naturalWidth===1);
  assert.match(await savedPreview.getAttribute("src"),/^blob:/);
  assert.equal(await editor.getByRole("button",{name:"Upload image",exact:true}).isDisabled(),true);
  const savedUrl=await savedPreview.getAttribute("src");
  await editor.getByRole("button",{name:"Close editor",exact:true}).click();
  assert.equal(await page.evaluate(url=>fetch(url).then(()=>true,()=>false),savedUrl),false);

  state.denyPreview=true;
  const denied=page.waitForResponse(result=>result.url().endsWith("/functions/v1/profile-post-images")&&
    result.request().postDataJSON()?.action==="download");
  await editor.getByRole("button",{name:"Edit text…",exact:true}).click();
  assert.equal((await denied).status(),404);
  await editor.getByText("Image slot occupied.",{exact:true}).waitFor();
  assert.equal(await savedPreview.isVisible(),false);
  assert.equal(await editor.getByRole("button",{name:"Upload image",exact:true}).isDisabled(),true);

  assert.deepEqual(errors,[]);
  console.log("PASS: preview and cancel, raw PNG upload, lost receipt and identical retry, text save and editor reopen, Edge attachment list and download, saved image and occupied slot after reload, denied preview, and invalid PNG replacement.");
}finally{
  await browser?.close();
  lines.close();child.kill();
  if(child.pid&&child.exitCode===null&&child.signalCode===null)await once(child,"exit");
  await new Promise(resolve=>server.close(resolve));
}
