import test from "node:test";
import assert from "node:assert/strict";
import {createProfileTextPostsClient} from "../platform/profile-text-posts-client.mjs";
import {mountProfileTextPostsView} from "../platform/profile-text-posts-view.mjs";

const fixturePost={id:"11111111-1111-4111-8111-111111111111",body:"<b>Literal draft</b>",visibility:"private",created_at:"2026-12-11T09:00:00Z"};
const user="signed-in-fixture";
class Node {
  constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.textContent="";this.value="";this.style={};}
  append(...items){this.children.push(...items);}
  replaceChildren(...items){
    for(const item of items){
      if(item.parent)item.parent.children=item.parent.children.filter(child=>child!==item);
      item.parent=this;
    }
    this.children=items;
  }
  setAttribute(){}
  addEventListener(event,fn){this.handlers[event]=fn;}
  fire(event){return this.handlers[event]?.({preventDefault(){}});}
}
const documentRef={createElement:tag=>new Node(tag)};
function fixture(p,{publicationEnabled,editingEnabled,removalEnabled,posts=[fixturePost]}={}){
  const calls=[],state={user},root=new Node("root");
  const supabase={auth:{async getSession(){return {data:{session:{user:{id:state.user},access_token:"fixture-token"}}};}},
    functions:{async invoke(name,options){
      calls.push([name,options]);
      if(p)return p(options.body);
      return {data:{success:true,...(options.body.action==="list"?
        {posts,page:options.body.page,has_next:false}:{post:{...fixturePost,body:options.body.body}})}};
    }},
  };
  const view=mountProfileTextPostsView({root,documentRef,locale:"en",supabase,sessionUserId:user,publicationEnabled,editingEnabled,removalEnabled});
  const details=root.children[0],[,status,form,items]=details.children,input=form.children[0].children[0];
  return {view,root,details,status,form,items,input,calls,state,supabase};
}
test("reads own posts only when opened, renders text, and saves only an explicit private draft",async()=>{
  const h=fixture();
  assert.equal(h.form.hidden,true);assert.deepEqual(h.calls,[]);
  h.details.open=true;await h.details.fire("toggle");
  assert.equal(h.items.children[0].children[1].textContent,"<b>Literal draft</b>");
  assert.equal(h.form.hidden,false);
  h.input.value="  مصر  ";await h.form.fire("submit");
  assert.equal(h.input.value,"");
  assert.equal(h.status.textContent,"Private draft saved.");
  assert.deepEqual(h.calls.map(c=>c[1].body),[{action:"list",page:0},{action:"create_private",body:"مصر"},{action:"list",page:0}]);
  for(const [name,options] of h.calls){
    assert.equal(name,"profile-text-posts");
    assert.deepEqual(options.headers,{Authorization:"Bearer fixture-token"});
  }
});
test("does not reveal defaults on failure and leaves draft text intact when save is uncertain",async()=>{
  let listFails=true;
  const h=fixture(body=>body.action==="list"&&!listFails?
    {data:{success:true,posts:[],page:0,has_next:false}}:{error:new Error("Unavailable")});
  h.details.open=true;await h.details.fire("toggle");
  assert.equal(h.form.hidden,true);
  listFails=false;await h.details.children.at(-1).fire("click");
  assert.equal(h.form.hidden,false);
  h.input.value="My draft";await h.form.fire("submit");
  assert.equal(h.input.value,"My draft");
  assert.match(h.status.textContent,/Could not confirm/);
});
test("changed session prevents request or display, and destruction clears the draft and late list result",async()=>{
  let resolve,started;
  const before=new Promise(r=>{started=r;});
  const h=fixture(()=>new Promise(r=>{resolve=r;started();}));
  h.details.open=true;
  const pending=h.details.fire("toggle");
  await before;h.state.user="other";h.input.value="old draft";h.view.destroy();
  resolve({data:{success:true,posts:[fixturePost],page:0,has_next:false}});
  await pending;
  assert.equal(h.input.value,"");assert.deepEqual(h.root.children,[]);
  const client=createProfileTextPostsClient({supabase:h.supabase,sessionUserId:user});
  await assert.rejects(client.createPrivate("old draft"),/session changed/);
  assert.equal(h.calls.length,1);
});
const secondId="22222222-2222-4222-8222-222222222222";
const listResponse=(body,posts)=>({data:{success:true,posts,page:body.page,has_next:false}});

test("publication is off by default, but a public own post can be made private",async()=>{
  const publicPost={...fixturePost,id:secondId,visibility:"public"};
  const h=fixture(body=>body.action==="list"?listResponse(body,[fixturePost,publicPost]):
    {data:{success:true,post:{...publicPost,visibility:"private"}}});
  h.details.open=true;await h.details.fire("toggle");
  assert.equal(h.items.children[0].children.length,2);
  const [,,button,slot]=h.items.children[1].children;
  assert.equal(button.textContent,"Make private…");
  button.fire("click");
  const [message,confirm]=slot.children[0].children;
  assert.match(message.textContent,/Only you/);
  assert.equal(h.calls.length,1);
  await confirm.fire("click");
  assert.deepEqual(h.calls[1][1].body,{action:"set_visibility",post_id:secondId,visibility:"private"});
  assert.equal(h.items.children[1].children[0].textContent,"Private");
  assert.equal(h.items.children[1].children.length,2);
});

test("publication requires the explicit audience confirmation for the exact displayed draft",async()=>{
  const secondPost={...fixturePost,id:secondId,body:"Second draft"};
  const h=fixture(body=>body.action==="list"?listResponse(body,[fixturePost,secondPost]):
    {data:{success:true,post:{...secondPost,visibility:"public"}}},{publicationEnabled:true});
  h.details.open=true;await h.details.fire("toggle");
  const [,,first,firstSlot]=h.items.children[0].children;
  const [,,second,secondSlot]=h.items.children[1].children;
  first.fire("click");
  const [message,confirm,cancel]=firstSlot.children[0].children;
  assert.match(message.textContent,/Signed-in platform members/);
  cancel.fire("click");
  await confirm.fire("click");
  assert.equal(h.calls.length,1);
  second.fire("click");
  assert.deepEqual(secondSlot.children[0].children,[message,confirm,cancel]);
  h.details.open=false;h.details.fire("toggle");
  h.details.open=true;h.details.fire("toggle");
  await confirm.fire("click");
  assert.equal(h.calls.length,1);
  second.fire("click");await confirm.fire("click");
  assert.deepEqual(h.calls[1][1].body,{action:"set_visibility",post_id:secondId,visibility:"public"});
  assert.equal(h.items.children[0].children[0].textContent,"Private");
  assert.equal(h.items.children[1].children[0].textContent,"Public");
});

test("stale cards, changed accounts and mismatched mutation results cannot update the view",async()=>{
  const h=fixture(body=>body.action==="list"?listResponse(body,[fixturePost]):
    {data:{success:true,post:{...fixturePost,id:secondId,visibility:"public"}}},{publicationEnabled:true});
  h.details.open=true;await h.details.fire("toggle");
  const [,,oldButton,oldSlot]=h.items.children[0].children;
  oldButton.fire("click");
  const confirm=oldSlot.children[0].children[1];
  await h.details.children.at(-1).fire("click");
  oldButton.fire("click");await confirm.fire("click");
  assert.equal(h.calls.length,2);
  h.items.children[0].children[2].fire("click");await confirm.fire("click");
  assert.equal(h.calls.length,3);
  assert.deepEqual(h.items.children,[]);
  assert.match(h.status.textContent,/Could not confirm/);
  await h.details.children.at(-1).fire("click");
  h.items.children[0].children[2].fire("click");
  h.state.user="other";await confirm.fire("click");
  assert.equal(h.calls.length,4);
  assert.deepEqual(h.items.children,[]);
});

test("duplicate confirmation is ignored and a late response cannot restore a destroyed panel",async()=>{
  let resolve,markStarted;
  const started=new Promise(r=>{markStarted=r;});
  const h=fixture(body=>body.action==="list"?listResponse(body,[fixturePost]):
    new Promise(r=>{resolve=r;markStarted();}),{publicationEnabled:true});
  h.details.open=true;await h.details.fire("toggle");
  const [,,action,slot]=h.items.children[0].children;
  action.fire("click");
  const confirm=slot.children[0].children[1];
  const pending=confirm.fire("click");
  await started;
  await confirm.fire("click");
  assert.equal(h.calls.length,2);
  h.view.destroy();
  resolve({data:{success:true,post:{...fixturePost,visibility:"public"}}});
  await pending;
  assert.deepEqual(h.root.children,[]);
});

const editRevision="33333333-3333-4333-8333-333333333333",updatedRevision="44444444-4444-4444-8444-444444444444";
const editReply=(post=fixturePost,revision=editRevision)=>({data:{success:true,post:{...post,content_revision:revision}}});
test("edits private text only after explicit open and save, without altering its audience",async()=>{
  const h=fixture(body=>{
    if(body.action==="list")return listResponse(body,[fixturePost]);
    if(body.action==="get_edit_state")return editReply();
    return editReply({...fixturePost,body:body.body},updatedRevision);
  },{editingEnabled:true});
  h.details.open=true;await h.details.fire("toggle");
  assert.equal(h.calls.length,1);
  const [,,edit,slot]=h.items.children[0].children;
  await edit.fire("click");
  const editor=slot.children[0],[audience,,label,,save]=editor.children;
  assert.equal(audience.textContent,"This post will stay private.");
  assert.equal(save.disabled,false);
  assert.equal(label.children[0].value,fixturePost.body);
  label.children[0].value="   النص الجديد  ";
  await editor.fire("submit");
  assert.deepEqual(h.calls.map(call=>call[1].body),[{action:"list",page:0},
    {action:"get_edit_state",post_id:fixturePost.id},
    {action:"edit_body",post_id:fixturePost.id,expected_revision:editRevision,expected_visibility:"private",body:"النص الجديد"}]);
  assert.equal(h.items.children[0].children[0].textContent,"Private");
  assert.equal(h.items.children[0].children[1].textContent,"النص الجديد");
  assert.equal(label.children[0].value,"");
});
test("a failed save keeps the draft, requires review, and will not silently overwrite after a privacy change",async()=>{
  let fetches=0;
  const h=fixture(body=>{
    if(body.action==="list")return listResponse(body,[fixturePost]);
    if(body.action==="get_edit_state")return ++fetches===1?editReply():editReply({...fixturePost,visibility:"public",body:"Other device"},updatedRevision);
    return {error:new Error("conflict")};
  },{editingEnabled:true});
  h.details.open=true;await h.details.fire("toggle");
  const [,,edit,slot]=h.items.children[0].children;
  await edit.fire("click");
  const editor=slot.children[0],[,status,label,,save,reload]=editor.children;
  label.children[0].value="My unsaved text";
  await editor.fire("submit");
  assert.equal(label.children[0].value,"My unsaved text");
  await editor.fire("submit");
  assert.equal(h.calls.length,3);
  assert.equal(reload.hidden,false);
  await reload.fire("click");
  assert.match(status.textContent,/audience changed/);
  assert.equal(save.disabled,true);
  assert.equal(label.children[0].value,"My unsaved text");
});
test("public edits require the publication flag; collapsing clears a pending editor",async()=>{
  const publicPost={...fixturePost,visibility:"public"};
  const closed=fixture(undefined,{editingEnabled:true,posts:[publicPost]});
  closed.details.open=true;await closed.details.fire("toggle");
  assert.equal(closed.items.children[0].children[2].textContent,"Make private…");
  let release,entered;
  const started=new Promise(resolve=>{entered=resolve;});
  const h=fixture(body=>body.action==="list"?listResponse(body,[publicPost]):new Promise(resolve=>{release=resolve;entered();}),
    {editingEnabled:true,publicationEnabled:true});
  h.details.open=true;await h.details.fire("toggle");
  const [,,edit,slot]=h.items.children[0].children;
  const pending=edit.fire("click");
  await started;
  const [audience,,label,,save]=slot.children[0].children;
  assert.match(audience.textContent,/public post/);
  assert.equal(save.textContent,"Save public post edit");
  h.details.open=false;h.details.fire("toggle");
  release(editReply(publicPost));await pending;
  assert.equal(label.children[0].value,"");
  assert.deepEqual(slot.children,[]);
});

test("review loads the newer revision but retains unsaved edits until a second explicit save",async()=>{
  let fetches=0,saves=0;
  const finalRevision="55555555-5555-4555-8555-555555555555";
  const h=fixture(body=>{
    if(body.action==="list")return listResponse(body,[fixturePost]);
    if(body.action==="get_edit_state")return ++fetches===1?editReply():editReply({...fixturePost,body:"Current on server"},updatedRevision);
    return ++saves===1?{error:new Error("conflict")}:editReply({...fixturePost,body:body.body},finalRevision);
  },{editingEnabled:true});
  h.details.open=true;await h.details.fire("toggle");
  const [,,edit,slot]=h.items.children[0].children;
  await edit.fire("click");
  const editor=slot.children[0],[,,label,latest,save,reload]=editor.children;
  label.children[0].value="Keep my text";
  await editor.fire("submit");
  await reload.fire("click");
  assert.equal(saves,1);
  assert.equal(save.disabled,false);
  assert.match(latest.textContent,/Current on server/);
  assert.equal(label.children[0].value,"Keep my text");
  await editor.fire("submit");
  assert.equal(saves,2);
  assert.equal(h.calls.at(-1)[1].body.expected_revision,updatedRevision);
  assert.equal(h.items.children[0].children[1].textContent,"Keep my text");
});

test("removal confirms the latest exact row and hides it only after a verified response",async()=>{
  const publicPost={...fixturePost,visibility:"public"};
  const h=fixture(body=>{
    if(body.action==="list")return listResponse(body,[publicPost]);
    if(body.action==="get_removal_state")return editReply({...publicPost,body:"<b>Latest version</b>"});
    return {data:{success:true,post_id:publicPost.id,removed:true}};
  },{removalEnabled:true});
  h.details.open=true;await h.details.fire("toggle");
  assert.equal(h.calls.length,1);
  const [,,remove,slot]=h.items.children[0].children;
  await remove.fire("click");
  const [status,audience,excerpt,confirm]=slot.children[0].children;
  assert.match(status.textContent,/not permanent/);
  assert.match(audience.textContent,/Public/);
  assert.equal(excerpt.textContent,"<b>Latest version</b>");
  assert.equal(h.calls.length,2);
  await confirm.fire("click");
  assert.deepEqual(h.calls.at(-1)[1].body,{action:"remove_post",post_id:publicPost.id,
    expected_revision:editRevision,expected_visibility:"public"});
  assert.equal(h.items.children[0].tag,"p");
  assert.equal(h.status.textContent,"Post removed from view.");
});

test("abandoned and changed-audience confirmations cannot submit",async()=>{
  for(const changed of [false,true]){
    const h=fixture(body=>body.action==="list"?listResponse(body,[fixturePost]):
      editReply({...fixturePost,visibility:changed?"public":"private"}),{removalEnabled:true});
    h.details.open=true;await h.details.fire("toggle");
    const [,,remove,slot]=h.items.children[0].children;
    await remove.fire("click");
    const [, , ,confirm,cancel]=slot.children[0].children;
    if(!changed)cancel.fire("click");
    await confirm.fire("click");
    assert.equal(h.calls.length,2);
    assert.equal(h.items.children[0].children[1].textContent,fixturePost.body);
  }
});

test("an uncertain remove never retries or hides the row, and close clears confirmation",async()=>{
  const h=fixture(body=>body.action==="list"?listResponse(body,[fixturePost]):
    body.action==="get_removal_state"?editReply():{error:new Error("timeout")},{removalEnabled:true});
  h.details.open=true;await h.details.fire("toggle");
  const [,,remove,slot]=h.items.children[0].children;
  await remove.fire("click");
  const [status,,,confirm]=slot.children[0].children;
  await confirm.fire("click");
  await confirm.fire("click");
  assert.match(status.textContent,/Could not confirm/);
  assert.equal(h.calls.length,3);
  assert.equal(h.items.children[0].children[1].textContent,fixturePost.body);
  h.details.open=false;h.details.fire("toggle");
  assert.deepEqual(slot.children,[]);
  await confirm.fire("click");
  assert.equal(h.calls.length,3);
});
