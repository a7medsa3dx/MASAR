import test from "node:test";
import assert from "node:assert/strict";
import {createCompanyPrivateRatingAuthor} from "../platform/company-private-rating-author-client.mjs";
import {installCompanyPrivateRatingAuthor} from "../platform/company-private-rating-author-view.mjs";
const ids=Array.from({length:6},(_,i)=>"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"));
const [company_id,actor,employee_id,request_id,other,ratingId]=ids;
const employee={id:employee_id,full_name:"<Employee>",active:true};
class Node {
  constructor(){this.children=[];this.handlers={};this.attrs={};this.style={};this.textContent="";this.value="";}
  append(...nodes){for(const n of nodes)if(!this.children.includes(n))this.children.push(n);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(k,v){this.attrs[k]=v;}
  addEventListener(k,fn){this.handlers[k]=fn;}
  fire(k){return this.handlers[k]?.({preventDefault(){}});}
  remove(){this.removed=true;}
}
function fixture({failFirst=false,role="owner",late}={}){
  const calls=[],events={};
  let active={actor:{company_id,user_id:actor},company:{id:company_id,name:"Fixture company"}},signed=actor;
  const provider={enabled:true,getSnapshot:()=>({authStatus:"authenticated",userId:actor,company:{active},
    gate:{allowed:true,companyId:company_id,decision:"open_dashboard",role}})};
  let saves=0;
  const supabase={auth:{async getSession(){return {data:{session:{user:{id:signed},access_token:"pinned-token"}}};}},functions:{
    async invoke(name,opts){
      calls.push([name,opts]);
      if(name==="company-member-admin-directory")return {data:{success:true,company_id,
        employees:[employee,{id:other,full_name:"Suspended",active:false}]}};
      if(failFirst&&++saves===1)return {error:new Error("timeout")};
      if(late)await late;
      return {data:{success:true,rating:{id:ratingId,company_id,employee_id,score:4,feedback:"Fixture note"}}};
    },
  }};
  const section=new Node();section.classList={contains:()=>false};
  const doc={getElementById:()=>section,createElement:()=>new Node(),body:{dataset:{}},documentElement:{lang:"en"}};
  const windowRef={document:doc,crypto:{randomUUID:()=>request_id},addEventListener(k,fn){events[k]=fn;},removeEventListener(){}};
  return {calls,provider,supabase,windowRef,section,switchWorkspace(){active={...active};events["teamhub:company-context-change"]?.();},
    switchAccount(){signed=other;}};
}
test("unsafe or unoffered candidates are refused; owner/admin roster is pinned to the same company",async()=>{
  assert.throws(()=>createCompanyPrivateRatingAuthor(fixture({role:"manager"})),/owner or admin/);
  const h=fixture(),client=createCompanyPrivateRatingAuthor(h);
  assert.deepEqual(await client.listTargets(),[{id:employee_id,name:"<Employee>"}]);
  assert.throws(()=>client.prepare({employeeId:other,score:4,requestId:request_id}),/Invalid/);
  assert.throws(()=>client.prepare({employeeId:employee_id,score:6,requestId:request_id}),/Invalid/);
  const intent=client.prepare({employeeId:employee_id,score:4,feedback:" Fixture note ",requestId:request_id});
  await assert.rejects(client.submit({...intent}),/exact rating/);
  assert.equal(await client.submit(intent),ratingId);
  h.switchAccount();
  await assert.rejects(client.submit(intent),/account changed/);
  assert.equal(h.calls.length,2);
});
test("form waits for explicit confirmation and retries the identical request after ambiguous save",async()=>{
  const h=fixture({failFirst:true});
  assert.equal(installCompanyPrivateRatingAuthor({...h,enabled:false}),null);
  installCompanyPrivateRatingAuthor({...h,enabled:true});
  const panel=h.section.children[0],[,,status,form,review]=panel.children;
  panel.open=true;await panel.fire("toggle");
  const [person,score,feedback]=form.children.map(node=>node.children[0]);
  person.value=employee_id;score.value="4";feedback.value="Fixture note";
  form.fire("submit");
  const [privacy,value,,confirm,cancel]=review.children;
  assert.match(privacy.textContent,/not appear on a public profile/);
  assert.match(value.textContent,/Fixture company · <Employee> · 4/);
  assert.equal(h.calls.length,1);
  await confirm.fire("click");
  assert.match(status.textContent,/retry this exact request/);
  assert.equal(cancel.disabled,true);
  await confirm.fire("click");
  assert.deepEqual(h.calls[1],h.calls[2]);
  assert.equal(h.calls[2][1].body.request_id,request_id);
  assert.equal(status.textContent,"Private rating saved.");
  assert.equal(feedback.value,"");
});
test("switching workspace clears a pending rating and prevents a stale success display",async()=>{
  let resolve;
  const late=new Promise(r=>{resolve=r;});
  const h=fixture({late});
  installCompanyPrivateRatingAuthor({...h,enabled:true});
  const panel=h.section.children[0],[,,status,form,review]=panel.children;
  panel.open=true;await panel.fire("toggle");
  const [person,score,feedback]=form.children.map(node=>node.children[0]);
  person.value=employee_id;score.value="4";feedback.value="Fixture note";
  form.fire("submit");
  const pending=review.children[3].fire("click");
  await new Promise(r=>setImmediate(r));h.switchWorkspace();resolve();await pending;
  assert.equal(review.hidden,true);
  assert.equal(feedback.value,"");
  assert.doesNotMatch(status.textContent,/saved/);
});
