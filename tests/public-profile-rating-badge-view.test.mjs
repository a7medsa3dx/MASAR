import assert from "node:assert/strict";
import test from "node:test";
import {mountPublicProfileRatingBadge} from "../platform/public-profile-rating-badge-view.mjs";

const actor="00000000-0000-4000-8000-000000000001",profileId="00000000-0000-4000-8000-000000000002";
const flushed=()=>new Promise(resolve=>setImmediate(resolve));
function fixture({data={score:4},error,user={id:actor},defer=false}={}){
  const nodes=[],calls=[],root={isConnected:true,append(node){nodes.push(node);}};
  let accessible=true,resolve;
  const documentRef={createElement(){return {attrs:{},setAttribute(k,v){this.attrs[k]=v;},remove(){nodes.splice(nodes.indexOf(this),1);}};}};
  const supabase={auth:{async getSession(){return {data:{session:{user,access_token:"fixture"}}};}},
    functions:{async invoke(name,opts){calls.push([name,opts]);if(defer)await new Promise(done=>{resolve=done;});return {data,error};}}};
  const mount=(opts={})=>mountPublicProfileRatingBadge({enabled:true,root,profileId,sessionUserId:actor,supabase,documentRef,
    locale:"en",isProfileOpen:()=>accessible,...opts});
  return {nodes,calls,mount,close(){accessible=false;},finish(){resolve();},changeUser(){user={id:profileId};}};
}
test("public score sends only the opened profile ID using the verified session",async()=>{
  const f=fixture(),view=f.mount();
  await flushed();
  assert.deepEqual(f.calls,[["company-employee-ratings",{headers:{Authorization:"Bearer fixture"},
    body:{action:"get_public_badge",profile_id:profileId}}]]);
  assert.equal(f.nodes[0]?.textContent,"Shared rating: 4 / 5");
  assert.deepEqual(f.nodes[0].attrs,{"data-public-profile-rating-badge":""});
  view.destroy();
  assert.deepEqual(f.nodes,[]);
});
test("disabled, self, unauthenticated or anonymous profiles do not dispatch",async()=>{
  const cases=[[{}, {enabled:false}],[{}, {profileId:actor}],[{}, {profileId:"invalid"}],
    [{user:{id:profileId}},{}],[{user:{id:actor,is_anonymous:true}},{}],[{}, {isProfileOpen:()=>false}]];
  for(const [config,options] of cases){
    const f=fixture(config);f.mount(options);await flushed();assert.deepEqual(f.calls,[]);
  }
});
test("unavailable and malformed public scores leave no empty badge or private fields",async()=>{
  for(const config of [{data:{score:null}},{data:{score:"4"}},{data:{score:6}},
    {data:{score:4,feedback:"private"}},{error:{status:403}}]){
    const f=fixture(config);f.mount();await flushed();assert.deepEqual(f.nodes,[]);
  }
});
test("closing, changing accounts and destroying the active profile drop late scores",async()=>{
  for(const invalidate of [(f)=>f.close(),(f)=>f.changeUser(),(_f,view)=>view.destroy()]){
    const f=fixture({defer:true}),view=f.mount();await flushed();assert.equal(f.calls.length,1);
    invalidate(f,view);f.finish();await flushed();assert.deepEqual(f.nodes,[]);
  }
});
