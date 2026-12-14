import test from "node:test";
import assert from "node:assert/strict";
import {mountPersonalCv, mountPublicPersonalCv} from "../platform/personal-cv-view.mjs";

const userId = "00000000-0000-4000-8000-000000000001";

class Element {
  constructor(tag, doc) { this.tag = tag; this.ownerDocument = doc; }
  children = [];
  style = {};
  methods = {};
  text = "";
  checked = false;
  get childElementCount(){ return this.children.length; }
  get textContent(){ return this.text + this.children.map(child => child.textContent).join(""); }
  set textContent(value){ this.text = value; this.replaceChildren(); }
  append(...children){ this.children.push(...children); }
  replaceChildren(...children){ this.children = children; }
  setAttribute(){}
  addEventListener(event, fn){ this.methods[event] = fn; }
  fire(event){ return this.methods[event]?.({preventDefault(){}}); }
  find(tag){ return [...(this.tag === tag ? [this] : []), ...this.children.flatMap(child => child.find(tag))]; }
}

function fixture({invoke} = {}) {
  const calls = [];
  const auth = {async getSession(){ return {data:{session:{user:{id:userId},access_token:"fixture"}}}; }};
  const doc = {createElement:tag => new Element(tag,doc), defaultView:{URL:{revokeObjectURL(){}}}};
  const root = doc.createElement("div");
  const supabase = {auth,functions:{async invoke(name, request){ calls.push({name,...request}); return invoke(request); }}};
  let alive = true;
  const options = {root,supabase,userId,isCurrent:()=>alive,locale:"en"};
  return {root,calls,options,moveAway(){ alive=false; }};
}

test("disabled CV mount performs no work", () => {
  const h = fixture();
  assert.equal(mountPersonalCv(h.options), null);
  assert.deepEqual(h.calls, []);
  assert.equal(h.root.childElementCount, 0);
});

function cv({fields = {}, publicFields = [], hasImage = false, imagePublic = false} = {}) {
  return {data:{success:true,profile:{fields,public_fields:publicFields,has_image:hasImage,image_public:imagePublic}}};
}

test("six localized fields start private and the preview only shows explicitly selected content", async () => {
  const h = fixture({invoke:({body})=>{
    if (body.action === "get") return cv();
    assert.equal(body.action, "save");
    return cv({fields:body.fields,publicFields:body.public_fields});
  }});
  const view = mountPersonalCv({...h.options,enabled:true});
  await view.ready;
  const inputs = h.root.find("input");
  const textareas = h.root.find("textarea");
  const checkboxes = inputs.filter(input => input.type === "checkbox");
  assert.equal(inputs.filter(input => input.type === "text").length + textareas.length, 6);
  assert.equal(checkboxes.length, 7);
  assert.ok(checkboxes.every(input => !input.checked));
  assert.equal(inputs.find(input => input.type === "file").accept, "image/jpeg,image/png,image/webp");
  assert.match(h.root.textContent, /Professional title.*Bio.*Experience.*Education.*Skills.*Achievements/);

  const form = h.root.find("form")[0];
  const preview = h.root.find("details")[0];
  inputs.find(input => input.type === "text").value = "Designer <i>literal</i>";
  textareas[0].value = "private fixture body";
  checkboxes[0].checked = true;
  form.fire("input");
  assert.match(preview.textContent,/Designer <i>literal<\/i>/);
  assert.doesNotMatch(preview.textContent,/private fixture body/);
  assert.equal(h.calls.length,1);
  await form.fire("submit");
  assert.deepEqual(h.calls[1].body.public_fields,["title"]);
  assert.equal(h.calls[1].body.fields.bio,"private fixture body");
  assert.equal(h.calls[1].headers.Authorization,"Bearer fixture");
  assert.equal(h.root.find("i").length,0);
  view.destroy();
  assert.equal(h.root.childElementCount,0);
});

test("late CV data cannot render after the personal session becomes stale", async () => {
  const pending = Promise.withResolvers();
  const h = fixture({invoke:()=>pending.promise});
  const view = mountPersonalCv({...h.options,enabled:true});
  await new Promise(resolve=>setImmediate(resolve));
  h.moveAway();
  pending.resolve(cv({fields:{title:"Private delivery"},publicFields:["title"]}));
  await view.ready;
  assert.doesNotMatch(h.root.textContent,/Private delivery/);
  view.destroy();
});

test("visitor preview renders only backend-allowlisted fields and skips private photo", async () => {
  const target = "00000000-0000-4000-8000-000000000002";
  const h = fixture({invoke:({body})=>{
    assert.deepEqual(body,{action:"public",profile_id:target});
    return cv({fields:{title:"مهندس",bio:"private fixture"},publicFields:["title"],hasImage:true});
  }});
  const view = mountPublicPersonalCv({...h.options,enabled:true,profileId:target,locale:"ar"});
  await view.ready;
  assert.match(h.root.textContent,/المسمى المهني.*مهندس/);
  assert.doesNotMatch(h.root.textContent,/private fixture/);
  assert.equal(h.root.find("img").length,0);
  assert.equal(h.calls.length,1);
  view.destroy();
});
