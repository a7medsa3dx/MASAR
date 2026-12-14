import assert from "node:assert/strict";
import test from "node:test";
import {captureBadgePermissionScope,installCompanyRatingBadgePermission} from "../platform/company-rating-badge-permission-view.mjs";
const actor="00000000-0000-4000-8000-000000000001",companyId="00000000-0000-4000-8000-000000000002";
function fixture(initial=false){
  const active={actor:{user_id:actor,company_id:companyId},company:{id:companyId,name:"North"}};
  let snap={userId:actor,authStatus:"authenticated",gate:{companyId,role:"owner",decision:"open_dashboard",allowed:true},company:{active}};
  let allowed=initial;
  const calls=[];
  const supabase={auth:{async getSession(){return {data:{session:{user:{id:actor},access_token:"fixture"}}};}},
    functions:{async invoke(name,opts){calls.push([name,opts]);
      if(opts.body.action==="set_badge_permission")allowed=opts.body.allowed;
      return {data:{allowed}};
    }}};
  return {supabase,provider:{enabled:true,getSnapshot:()=>snap},calls,
    setRole(role){snap={...snap,gate:{...snap.gate,role}};},switchWorkspace(){snap={...snap,company:{active:{...active}}};}};
}

test("owner/admin client reads exact trusted policy and sends only company and boolean on change",async()=>{
  const f=fixture(),scope=captureBadgePermissionScope(f.provider,f.supabase);
  assert.equal(await scope.read(),false);
  assert.equal(await scope.set(true),true);
  assert.equal(await scope.read(),true);
  assert.deepEqual(f.calls[0],["company-employee-ratings",{headers:{Authorization:"Bearer fixture"},
    body:{action:"get_badge_permission",company_id:companyId}}]);
  assert.deepEqual(f.calls[1][1].body,{action:"set_badge_permission",allowed:true,company_id:companyId});
  f.setRole("manager");assert.equal(await scope.set(false),null);
  assert.throws(()=>captureBadgePermissionScope(f.provider,f.supabase),/owner or admin/);
  assert.equal(f.calls.length,3);
});

test("a switched workspace drops the late result and cannot dispatch stale writes",async()=>{
  const f=fixture(),scope=captureBadgePermissionScope(f.provider,f.supabase);
  let finish;
  f.supabase.functions.invoke=()=>new Promise(resolve=>{finish=resolve;});
  const read=scope.read();
  await new Promise(resolve=>setImmediate(resolve));
  f.switchWorkspace();
  finish({data:{allowed:true}});
  assert.equal(await read,null);
  assert.equal(await scope.set(false),null);
});

function dom(){
  class Element{
    children=[];classList={contains:()=>false};listeners=new Map();
    append(...nodes){this.children.push(...nodes);}
    setAttribute(){}
    remove(){}
    addEventListener(name,fn){this.listeners.set(name,fn);}
    removeEventListener(){}
    trigger(name){return this.listeners.get(name)?.();}
  }
  const section=new Element(),windowRef=new Element();
  windowRef.document={getElementById:()=>section,createElement:()=>new Element(),documentElement:{lang:"en"}};
  return {section,windowRef};
}

test("admin UI stays hidden by default; during publication pause it can confirm disable but not enable",async()=>{
  const f=fixture(true),{section,windowRef}=dom();
  assert.equal(installCompanyRatingBadgePermission({windowRef,...f}),null);
  assert.equal(section.children.length,0);
  let accept=false,copy="";
  windowRef.confirm=message=>(copy=message,accept);
  installCompanyRatingBadgePermission({windowRef,...f,enabled:true,canAllow:false});
  const [panel]=section.children,[,,,allow,disable]=panel.children;
  assert.equal(disable.hidden,true);
  panel.open=true;await panel.trigger("toggle");
  assert.equal(disable.hidden,false);
  assert.equal(allow.hidden,true);
  const n=f.calls.length;
  await disable.trigger("click");
  assert.match(copy,/North.*opt in again/);
  assert.equal(f.calls.length,n);
  accept=true;await disable.trigger("click");
  assert.equal(f.calls.at(-1)[1].body.allowed,false);
  assert.equal(disable.hidden,true);
  assert.equal(allow.hidden,true);
});
