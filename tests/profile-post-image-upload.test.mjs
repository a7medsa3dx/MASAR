import test from "node:test";
import assert from "node:assert/strict";
import {mountProfileTextPostsView} from "../platform/profile-text-posts-view.mjs";

const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const author=id(1),imageId=id(2),revision=id(3);
const post={id:id(4),body:"Synthetic private draft",visibility:"private",created_at:"2026-12-11T09:00:00Z"};
const png=new Blob([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==","base64")],{type:"image/png"});

class Element {
  constructor(tag){this.tag=tag;this.children=[];this.listeners={};this.style={};this.value="";}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(){}
  removeAttribute(name){delete this[name];}
  addEventListener(event,listener){this.listeners[event]=listener;}
  fire(event){return this.listeners[event]?.({preventDefault(){}});}
}

function lookup(node,predicate){
  if(predicate(node))return node;
  for(const child of node.children){
    const match=lookup(child,predicate);
    if(match)return match;
  }
}
async function fixture({enabled,visibility="private",reply}={}){
  const root=new Element("root"),requests=[],stored=new Map();
  const state={user:author,reply};
  const row={...post,visibility};
  const supabase={
    auth:{async getSession(){return {data:{session:{user:{id:state.user},access_token:"fixture-token"}}};}},
    functions:{async invoke(name,options){
      if(name==="profile-text-posts"){
        if(options.body.action==="list")return {data:{success:true,page:0,has_next:false,posts:[row]}};
        assert.deepEqual(options.body,{action:"get_edit_state",post_id:row.id});
        return {data:{success:true,post:{...row,content_revision:revision}}};
      }
      assert.equal(name,"profile-post-images");
      if(options.body.action==="list")return {data:{images:[]}};
      requests.push(options);
      return state.reply?.(options,stored)??{data:{image_id:imageId,ordinal:Number(options.headers["X-TeamHub-Image-Slot"]),mime_type:"image/png"}};
    }},
  };
  const view=mountProfileTextPostsView({root,supabase,sessionUserId:author,locale:"en",
    documentRef:{createElement:tag=>new Element(tag)},editingEnabled:true,
    publicationEnabled:visibility==="public",imageUploadEnabled:enabled});
  root.children[0].open=true;await root.children[0].fire("toggle");
  const findText=text=>lookup(root,node=>node.textContent===text);
  const findTag=tag=>lookup(root,node=>node.tag===tag);
  await findText("Edit text…").fire("click");
  const choose=async choice=>{
    const input=findTag("input");
    input.files=[choice];input.value="selected";
    await input.fire("change");
    return input;
  };
  return {view,findText,findTag,choose,requests,stored,state};
}

test("image upload is absent by default and on public posts when opted in",async()=>{
  for(const settings of [{},{enabled:true,visibility:"public"}]){
    const f=await fixture(settings);
    assert.equal(f.findTag("input"),undefined);
    assert.equal(f.findTag("img"),undefined);
    assert.deepEqual(f.requests,[]);
    f.view.destroy();
  }
});

test("chooses and cancels a local PNG preview without contacting the service",async()=>{
  const f=await fixture({enabled:true});
  await f.choose(new Blob(["fixture"],{type:"image/jpeg"}));
  assert.ok(f.findText("Choose a PNG file up to 5 MiB."));
  assert.equal(f.findTag("img").hidden,true);
  const input=await f.choose(png);
  const preview=f.findTag("img");
  assert.equal(preview.hidden,false);
  assert.equal(await (await fetch(preview.src)).blob().then(blob=>blob.type),"image/png");
  const url=preview.src;
  await f.findText("Cancel image selection").fire("click");
  assert.equal(input.value,"");
  assert.equal(preview.hidden,true);
  assert.equal(preview.src,undefined);
  await assert.rejects(fetch(url));
  assert.deepEqual(f.requests,[]);
  f.view.destroy();
});

test("a lost receipt retains the upload ID, bytes and slot after reopening and stores one image",async()=>{
  const f=await fixture({enabled:true,reply:async(options,stored)=>{
    const key=options.headers["X-TeamHub-Upload-Id"];
    if(!stored.has(key)){
      stored.set(key,{body:options.body,ordinal:3});
      throw new Error("fixture lost the response after storage");
    }
    assert.equal(stored.get(key).body,options.body);
    return {data:{image_id:imageId,ordinal:stored.get(key).ordinal,mime_type:"image/png"}};
  }});
  const slot=f.findTag("select");
  slot.value="3";await slot.fire("change");
  await f.choose(png);
  await f.findText("Upload image").fire("click");
  assert.ok(f.findText("Could not confirm the upload. Retry with the same image."));
  assert.equal(f.findTag("img").hidden,false);

  await f.findText("Close editor").fire("click");
  await f.findText("Edit text…").fire("click");
  assert.equal(f.findTag("select").value,"3");
  await f.findText("Retry upload").fire("click");
  assert.ok(f.findText("Image uploaded."));
  assert.equal(f.findTag("img").hidden,true);
  const [original,retry]=f.requests;
  assert.deepEqual(original,retry);
  assert.deepEqual(original,{
    method:"POST",body:png,headers:{
      Authorization:"Bearer fixture-token","Content-Type":"image/png",
      "X-TeamHub-Post-Id":post.id,"X-TeamHub-Upload-Id":original.headers["X-TeamHub-Upload-Id"],"X-TeamHub-Image-Slot":"3",
    },
  });
  assert.match(original.headers["X-TeamHub-Upload-Id"],/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/);
  assert.equal(f.stored.size,1);
  await f.findText("Upload image").fire("click");
  assert.equal(f.requests.length,2);
  f.view.destroy();
});

test("blocks duplicate clicks in flight and rejects a mismatched receipt",async()=>{
  let release,started;
  const requestStarted=new Promise(resolve=>{started=resolve;});
  const f=await fixture({enabled:true,reply:()=>new Promise(resolve=>{release=resolve;started();})});
  await f.choose(png);
  const button=f.findText("Upload image");
  const pending=button.fire("click");
  await requestStarted;
  await button.fire("click");
  assert.equal(button.disabled,true);
  assert.equal(f.requests.length,1);
  release({data:{image_id:imageId,ordinal:2,mime_type:"image/png"}});
  await pending;
  assert.ok(f.findText("Could not confirm the upload. Retry with the same image."));
  f.view.destroy();
});

test("a changed signed-in account prevents an upload request",async()=>{
  const f=await fixture({enabled:true});
  await f.choose(png);
  f.state.user=id(9);
  await f.findText("Upload image").fire("click");
  assert.deepEqual(f.requests,[]);
  assert.equal(f.findText("Retry upload").disabled,false);
  f.view.destroy();
});

test("a definitive PNG rejection requires replacement and uses a new upload ID",async()=>{
  let submissions=0;
  const f=await fixture({enabled:true,reply:()=>{
    if(++submissions===1)return {error:{context:{status:400}}};
    return {data:{image_id:imageId,ordinal:1,mime_type:"image/png"}};
  }});
  const rejected=new Blob(["invalid"],{type:"image/png"});
  const input=await f.choose(rejected);
  await f.findText("Upload image").fire("click");
  assert.ok(f.findText("Invalid PNG. Choose another file."));
  assert.equal(f.findText("Retry upload"),undefined);
  assert.equal(input.value,"");
  assert.equal(f.findTag("img").hidden,true);
  await f.choose(png);
  await f.findText("Upload image").fire("click");
  assert.ok(f.findText("Image uploaded."));
  const [first,replacement]=f.requests;
  assert.equal(first.body,rejected);
  assert.equal(replacement.body,png);
  assert.notEqual(first.headers["X-TeamHub-Upload-Id"],replacement.headers["X-TeamHub-Upload-Id"]);
  f.view.destroy();
});
