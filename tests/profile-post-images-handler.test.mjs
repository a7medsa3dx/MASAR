import test from "node:test";
import assert from "node:assert/strict";
import {buildProfilePostImagesHandler} from "../supabase/functions/profile-post-images/handler.mjs";

const ids=Array.from({length:5},(_,i)=>"00000000-0000-4000-8000-"+String(i+10).padStart(12,"0"));
const [actor,author,post,image,other]=ids;
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2QAAAAASUVORK5CYII=","base64");
const record={object_name:[author,post,image].join("/"),mime_type:"image/png",byte_length:png.length};
const list={action:"list",post_id:post},download={action:"download",post_id:post,image_id:image};

function fixture({enabled=()=>true,user={id:actor},secondUser=user,
  rows=[{image_id:image,ordinal:1,mime_type:"image/png"}],locations=[[record],[record]],bytes=png,
  listError=null,delay=null,keepOpen=false}={}){
  const calls=[];
  let canceled=false,userReads=0,lookups=0;
  const handle=buildProfilePostImagesHandler({enabled,allowedOrigins:["https://fixture.invalid"],
    getUserClient:header=>({auth:{async getUser(token){calls.push(["auth",header,token]);
      return {data:{user:userReads++?secondUser:user}};}}}),
    getServiceClient:()=>({async rpc(name,args){
      calls.push([name,args]);
      return name==="list_profile_post_images"?{data:rows,error:listError}:{data:locations[lookups++]};
    }}),
    openImage:async(_service,path)=>{
      calls.push(["open",path]);if(delay)await delay;
      return new ReadableStream({start(controller){
        controller.enqueue(bytes.subarray(0,32));controller.enqueue(bytes.subarray(32));
      },pull(controller){if(!keepOpen)controller.close();},cancel(){canceled=true;}});
    },
  });
  const request=(body,{origin="https://fixture.invalid",authorization="Bearer fixture",signal}={})=>handle(new Request(
    "https://fixture.invalid/functions/v1/profile-post-images",
    {method:"POST",headers:{origin,authorization},signal,body:JSON.stringify(body)}));
  return {request,calls,canceled:()=>canceled};
}

test("image read defaults off and rejects invalid signed-in requests before service lookup",async()=>{
  const disabled=fixture({enabled:()=>false});
  assert.equal((await disabled.request(list)).status,404);assert.deepEqual(disabled.calls,[]);
  const f=fixture();
  assert.equal((await f.request(list,{origin:"https://other.invalid"})).status,404);
  assert.equal((await f.request(list,{authorization:""})).status,401);
  for(const body of [{...list,actor_id:actor},{...download,mime_type:"image/png"},
    {...download,image_id:"invalid"},{action:"upload",post_id:post},null,[]]){
    assert.equal((await f.request(body)).status,400);
  }
  assert.equal((await f.request({...list,big:"x".repeat(4000)})).status,413);
  assert.deepEqual(f.calls,[]);
  const anon=fixture({user:{id:actor,is_anonymous:true}});
  assert.equal((await anon.request(list)).status,401);
  assert.equal(anon.calls.length,1);
});

test("listing only returns bounded image IDs, order and MIME, hiding inaccessible and nonexistent parents equally",async()=>{
  const f=fixture({rows:[{image_id:image,ordinal:1,mime_type:"image/png",object_name:record.object_name,author_id:author}]});
  const r=await f.request(list);
  assert.deepEqual(await r.json(),{images:[{image_id:image,ordinal:1,mime_type:"image/png"}]});
  assert.equal(r.headers.get("Cache-Control"),"private, no-store");
  assert.deepEqual(f.calls.at(-1),["list_profile_post_images",{p_viewer:actor,p_post:post}]);
  for(const options of [{rows:[]},{rows:[],listError:{code:"42501",message:"private"}}]){
    const none=await fixture(options).request(list);
    assert.equal(none.status,200);assert.deepEqual(await none.json(),{images:[]});
  }
  const unexpected=await fixture({rows:[{image_id:image,ordinal:1,mime_type:"image/svg+xml"}]}).request(list);
  assert.equal(unexpected.status,404);
});

test("exact download rechecks viewer and audience after bytes load; headers and body contain no locator",async()=>{
  const f=fixture();
  const r=await f.request(download);
  assert.equal(r.status,200);
  assert.equal(r.headers.get("Content-Type"),"image/png");
  assert.equal(r.headers.get("X-Content-Type-Options"),"nosniff");
  assert.equal(r.headers.get("Cache-Control"),"private, no-store");
  assert.equal(r.headers.get("Location"),null);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),png);
  const call=["resolve_profile_post_image",{p_viewer:actor,p_post:post,p_image:image}];
  assert.deepEqual(f.calls,[
    ["auth","Bearer fixture","fixture"],call,["open",record.object_name],["auth","Bearer fixture","fixture"],call,
  ]);
});

test("missing, revoked and mismatched locators never return image bytes",async()=>{
  const options=[{locations:[[]]},{locations:[[record],[]]},{secondUser:null},
    {locations:[[{...record,object_name:[author,other,image].join("/")}]]},
    {locations:[[{...record,object_name:[author,post,other].join("/")}]]},
    {locations:[[{...record,byte_length:5242881}]]},
    {locations:[[{...record,mime_type:"image/svg+xml"}]]},
    {bytes:png.subarray(0,png.length-1)},{bytes:Buffer.alloc(png.length)},
    {locations:[[record],[{...record,byte_length:png.length+1}]]}];
  for(const setup of options){
    const response=await fixture(setup).request(download);
    assert.equal(response.status,404);assert.deepEqual(await response.json(),{error:"Image unavailable."});
  }
  const f=fixture({locations:[[]]});
  await f.request(download);assert.equal(f.calls.some(c=>c[0]==="open"),false);
});

test("oversized object stream is rejected and cancellation stops reading further bytes",async()=>{
  const f=fixture({bytes:Buffer.concat([png,png]),keepOpen:true,locations:[[record],[record]]});
  const r=await f.request(download);
  assert.equal(r.status,404);
  assert.equal(f.canceled(),true);
  assert.equal(f.calls.filter(c=>c[0]==="resolve_profile_post_image").length,1);
});

function uploadFixture({uploadEnabled=()=>true,viewer=author,corrupt=false,loseWriteResponse=false}={}){
  const calls=[], objects=new Map();
  let reserved,finalized=false,currentViewer=viewer;
  const handle=buildProfilePostImagesHandler({
    enabled:()=>true,uploadEnabled,
    getUserClient:()=>({auth:{getUser:async()=>({data:{user:{id:currentViewer}}})}}),
    getServiceClient:()=>({async rpc(name,args){
      calls.push(name);
      if(name==="reserve_private_profile_post_image"){
        if(args.p_actor!==author)return {error:{code:"42501"}};
        if(reserved&&JSON.stringify(reserved)!==JSON.stringify(args))return {error:{code:"PT409"}};
        reserved=args;
        return {data:[{image_id:image,finalized}]};
      }
      if(name==="finalize_private_profile_post_image"){
        assert.equal(args.p_verified_sha256,reserved.p_sha256);
        finalized=true;
        return {data:image};
      }
      return {data:args.p_viewer===author&&finalized?[record]:[]};
    }}),
    normalizePng:async input=>({bytes:input}),
    writeImage:async(_service,path,bytes)=>{
      calls.push("write");
      assert.equal(objects.has(path),false);
      objects.set(path,corrupt?new Uint8Array(bytes.length):bytes);
      if(loseWriteResponse)throw new Error("fixture response lost");
    },
    openImage:async(_service,path)=>{
      calls.push("open");
      const bytes=objects.get(path);
      return bytes?new Response(bytes).body:null;
    },
  });
  const url="https://fixture.invalid/functions/v1/profile-post-images";
  const upload=(body=png)=>handle(new Request(url,{method:"POST",body,headers:{
    authorization:"Bearer fixture","content-type":"image/png",
    "x-teamhub-post-id":post,"x-teamhub-upload-id":other,"x-teamhub-image-slot":"1",
  }}));
  const read=()=>handle(new Request(url,{method:"POST",headers:{authorization:"Bearer fixture"},
    body:JSON.stringify(download)}));
  return {upload,read,calls,setViewer(user){currentViewer=user;}};
}

test("PNG upload defaults off and rejects oversized bytes before storage",async()=>{
  const disabled=uploadFixture({uploadEnabled:undefined});
  const defaultHandler=buildProfilePostImagesHandler({enabled:()=>true});
  const req=new Request("https://fixture.invalid",{method:"POST",headers:{"content-type":"image/png"},body:png});
  assert.equal((await defaultHandler(req)).status,404);
  assert.equal((await disabled.upload(new Uint8Array(5*1024*1024+1))).status,413);
  assert.deepEqual(disabled.calls,[]);
});

test("PNG exact retry verifies the same stored bytes without rewriting and rejects changed bytes",async()=>{
  const f=uploadFixture({loseWriteResponse:true});
  const receipt={image_id:image,ordinal:1,mime_type:"image/png"};
  for(let i=0;i<2;i++){
    const response=await f.upload();
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),receipt);
  }
  assert.equal(f.calls.filter(name=>name==="write").length,1);
  assert.equal(f.calls.filter(name=>name==="open").length,2);
  assert.equal((await f.upload(Buffer.concat([png,Buffer.of(0)]))).status,409);
  assert.deepEqual(Buffer.from(await (await f.read()).arrayBuffer()),png);
});

test("a non-owner cannot reserve or download and corrupt stored bytes never finalize",async()=>{
  const denied=uploadFixture();
  assert.equal((await denied.upload()).status,200);
  denied.setViewer(actor);
  denied.calls.length=0;
  assert.equal((await denied.upload()).status,404);
  assert.equal((await denied.read()).status,404);
  assert.deepEqual(denied.calls,["reserve_private_profile_post_image","resolve_profile_post_image"]);
  const corrupt=uploadFixture({corrupt:true});
  assert.equal((await corrupt.upload()).status,404);
  assert.equal((await corrupt.read()).status,404);
  assert.equal(corrupt.calls.includes("finalize_private_profile_post_image"),false);
});
