import test from "node:test";
import assert from "node:assert/strict";
import {mountOwnProfileCommentsView} from "../platform/own-profile-comments-view.mjs";
const user="my-fixture-user",id="11111111-1111-4111-8111-111111111111",second="33333333-3333-4333-8333-333333333333";
const post_id="22222222-2222-4222-8222-222222222222";
const row={id,post_id,body:"<b>My comment</b>",created_at:"2026-12-11T09:00:00Z",parent_body:"hidden parent fixture",title:"hidden title"};
class Element{
  constructor(tag){this.tag=tag;this.children=[];this.handlers={};this.style={};this.textContent="";}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(){}
  addEventListener(name,fn){this.handlers[name]=fn;}
  fire(name){return this.handlers[name]?.();}
}
const list=(body,comments=[row])=>({data:{success:true,page:body.page,has_next:false,comments}});
function fixture(handler=list){
  const calls=[],account={id:user},root=new Element("root");
  const supabase={auth:{async getSession(){return {data:{session:{user:account,access_token:"comment-fixture"}}};}},
    functions:{async invoke(name,options){calls.push([name,options]);return handler(options.body);}}};
  const view=mountOwnProfileCommentsView({root,supabase,sessionUserId:user,locale:"en",documentRef:{createElement:tag=>new Element(tag)}});
  const panel=root.children[0],[,status,items]=panel.children;
  return {root,view,panel,status,items,calls,account};
}
test("My Comments is lazy, displays only literal own text and removes only the confirmed pair",async()=>{
  const other={...row,id:second,body:"My second comment"};
  const h=fixture(body=>body.action==="list_own_comments"?list(body,[row,other]):
    {data:{success:true,post_id,comment_id:second,removed:true}});
  assert.deepEqual(h.calls,[]);
  h.panel.open=true;await h.panel.fire("toggle");
  assert.equal(h.items.children[0].children[0].textContent,"<b>My comment</b>");
  assert.equal(h.items.children[0].children.some(node=>node.tag==="a"||/hidden/.test(node.textContent)),false);
  const [,start,confirmBox]=h.items.children[1].children;
  start.fire("click");assert.equal(h.calls.length,1);
  const [note,confirm]=confirmBox.children;
  assert.match(note.textContent,/not permanent/);
  await confirm.fire("click");
  assert.deepEqual(h.calls[1],["profile-text-posts",{headers:{Authorization:"Bearer comment-fixture"},
    body:{action:"remove_own_comment",post_id,comment_id:second}}]);
  assert.equal(h.items.children.length,1);
  assert.equal(h.items.children[0].children[0].textContent,"<b>My comment</b>");
});
test("cancel, wrong response pair and stale confirmation do not remove or silently retry",async()=>{
  const h=fixture(body=>body.action==="list_own_comments"?list(body):
    {data:{success:true,post_id,comment_id:second,removed:true}});
  h.panel.open=true;await h.panel.fire("toggle");
  const [,start,confirmBox]=h.items.children[0].children;
  start.fire("click");
  const [,confirm,cancel]=confirmBox.children;
  cancel.fire("click");await confirm.fire("click");
  assert.equal(h.calls.length,1);
  start.fire("click");
  const actual=confirmBox.children[1];
  await actual.fire("click");await actual.fire("click");
  assert.equal(h.calls.length,2);
  assert.match(h.status.textContent,/Could not confirm removal/);
  assert.deepEqual(h.items.children,[]);
  h.view.close();await actual.fire("click");
  assert.equal(h.calls.length,2);
});
test("account switches and closing invalidate stale My Comments responses",async()=>{
  for(const mutate of [h=>h.view.close(),h=>h.view.destroy(),h=>{h.account.id="different";}]){
    let release,start;
    const started=new Promise(resolve=>{start=resolve;});
    const h=fixture(body=>new Promise(resolve=>{release=()=>resolve(list(body));start();}));
    h.panel.open=true;const pending=h.panel.fire("toggle");
    await started;mutate(h);release();await pending;
    assert.deepEqual(h.items.children,[]);
  }
});
