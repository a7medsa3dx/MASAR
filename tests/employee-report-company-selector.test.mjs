import test from "node:test";
import assert from "node:assert/strict";
import {installEmployeeReportCompanySelector} from "../platform/employee-report-company-selector.mjs";

const a={id:"a",name:"<First>",role:"member"},b={id:"b",name:"Second",role:"member"},admin={id:"c",name:"Admin-only",role:"admin"};
class Node {
  constructor(){this.children=[];this.handlers={};this.attrs={};this.hidden=false;this.inert=false;this.textContent="";}
  setAttribute(k,v){this.attrs[k]=v;}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  addEventListener(k,fn){this.handlers[k]=fn;}
  click(){return this.handlers.click?.();}
  remove(){this.removed=true;}
}
const snapshot=(userId="u",company=null,status=company?"ready":"selection_required")=>({
  authStatus:userId?"authenticated":"unauthenticated",userId,
  company:{status,companies:[a,b,admin],active:company?{company,actor:{user_id:userId,company_id:company.id}}:null},
  gate:{allowed:!!company,decision:company?"open_dashboard":"select_company",companyId:company?.id,role:company?.role},
});
function fixture(opts={}){
  const report=new Node(),root=new Node(),domEvents={};
  report.parentNode={insertBefore(panel,node){assert.equal(node,report);root.append(panel);}};
  const doc={getElementById:()=>report,createElement:()=>new Node(),body:{dataset:{}},documentElement:{lang:"en"}};
  const windowRef={document:doc,addEventListener(k,fn){domEvents[k]=fn;},removeEventListener(k){delete domEvents[k];}};
  const state={snap:snapshot(),calls:[]};
  const emit=()=>domEvents["teamhub:company-context-change"]?.();
  const provider={enabled:opts.providerEnabled??true,getSnapshot:()=>state.snap,selectCompany(id){state.calls.push(id);return opts.select?.(id);}};
  const result=installEmployeeReportCompanySelector({windowRef,provider,enabled:opts.enabled??true});
  return {root,report,state,result,emit,doc,panel:root.children[0]};
}
test("stays off without both gates and never touches the legacy report box then",()=>{
  for(const opts of [{enabled:false},{providerEnabled:false}]){
    const h=fixture(opts);
    assert.equal(h.result,null);
    assert.equal(h.report.hidden,false);
    assert.deepEqual(h.root.children,[]);
  }
});
test("hides and clears reports before server selection and disables the current exact workspace",()=>{
  const h=fixture();
  const [,status,choices]=h.panel.children;
  assert.equal(h.report.hidden,true);
  assert.deepEqual(choices.children.map(b=>b.textContent),["<First>","Second"]);
  h.state.snap=snapshot("u",b);h.emit();
  assert.equal(h.report.hidden,false);
  assert.equal(choices.children[1].attrs["aria-pressed"],"true");
  assert.equal(choices.children[1].disabled,true);
  assert.equal(status.textContent,"Current workspace: Second");
  h.report.append("previous report");
  h.state.snap=snapshot("u",null,"loading");h.emit();
  assert.equal(h.report.hidden,true);assert.equal(h.report.inert,true);
  assert.deepEqual(h.report.children,[]);
});
test("stale buttons, concurrent selections and late results on sign-out cannot reopen the pane",async()=>{
  let finish;
  const h=fixture({select:()=>new Promise(resolve=>{finish=resolve;})});
  const choices=h.panel.children[2],[one,two]=choices.children;
  const choosing=one.click();
  assert.deepEqual(h.state.calls,["a"]);
  assert.ok(choices.children.every(button=>button.disabled));
  await two.click();
  h.state.snap=snapshot(null);h.emit();
  finish();await choosing;
  assert.equal(h.panel.hidden,true);
  assert.equal(h.report.hidden,true);
  assert.deepEqual(h.state.calls,["a"]);
  h.result.destroy();
  assert.equal(h.report.hidden,false);
});
