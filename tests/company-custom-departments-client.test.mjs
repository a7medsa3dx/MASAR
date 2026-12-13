import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadCompanyCustomDepartments,loadCompanyCustomDepartmentFields} from "../platform/company-custom-departments-client.mjs";

const id=i=>"01111111-1111-4111-8111-"+String(i).padStart(12,"0");
const company=id(1),user=id(2);
const row={company_id:company,id:id(3),title:"Returns",description:null,active:false,field_count:"2"};
function fixture(){
  const state={userId:user,company:{active:{id:company}},gate:{companyId:company,role:"admin",allowed:true,decision:"open_dashboard"}};
  const log=[],result={data:[row]};
  const args={contextProvider:{enabled:true,getSnapshot:()=>state},supabase:{from(table){
    log.push(table);const q={};
    for(const f of ["select","eq","order"]) q[f]=(...a)=>(log.push([f,...a]),q);
    q.range=async (...a)=>(log.push(["range",...a]),result);return q;
  }}};
  return {args,log,result,state};
}
test("company department settings are selected from a scoped read-only view in bounded pages",async()=>{
  const {args,log,result}=fixture();
  result.data=Array.from({length:31},(_,i)=>({...row,id:id(i+3)}));
  const out=await loadCompanyCustomDepartments({...args,page:1});
  assert.equal(out.rows.length,30);
  assert.equal(out.hasNext,true);
  assert.deepEqual(log,["company_custom_departments",["select","company_id,id,title,description,active,field_count"],
    ["eq","company_id",company],["order","sort_order",{ascending:true}],["order","id",{ascending:true}],["range",30,60]]);
});
test("department client rejects invalid responses, does not read for employees, drops old company results",async()=>{
  const {args,state,log,result}=fixture();
  state.gate.role="member";await assert.rejects(loadCompanyCustomDepartments(args),/owner or admin/);
  assert.deepEqual(log,[]);
  state.gate.role="owner";
  for(const data of [[row,row],[{...row,company_id:id(4)}],[{...row,field_count:"-1"}],[{...row,active:"true"}]]){
    result.data=data;await assert.rejects(loadCompanyCustomDepartments(args),/Invalid company department response/);
  }
  result.data=[row];const pending=loadCompanyCustomDepartments(args);state.company.active={id:id(5)};
  assert.equal(await pending,null);
});
test("legacy department editor, records, and cached entries are not used in company mode",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const companyUi=html.slice(html.indexOf("async function stCompanyCustom"),html.indexOf("function stCustom("));
  const view=readFileSync(new URL("../platform/company-departments-view.mjs",import.meta.url),"utf8");
  assert.match(html,/TEAMHUB_COMPANY_DEPARTMENTS_NAV_ENABLED === true && canOpenTenantManagerReportRoute/);
  assert.match(view,/esc\(row.title\)/);
  assert.match(view,/!result\?\.isCurrent\(\)/);
  assert.match(companyUi,/A\.customSections = \[\]/);
  assert.doesNotMatch(view,/stCustom\(|db\.from|custom_records/);
  assert.doesNotMatch(companyUi,/stCustom\(|db\.from|custom_records/);
  assert.match(html,/Owner\.renderCustom = async function \(id, editRec\) \{\s*if \(companyCustomMode\(\)\) return;/);
  assert.match(html,/if \(!tenantShellEnabled\(\) && !companyCustomMode\(\)\) A\.customSections\.filter/);
});

test("field definitions are read by selected tenant and department, in configured order",async()=>{
  const {args,log,result}=fixture();
  const sectionId=id(25);
  const field={company_id:company,section_id:sectionId,id:id(26),label:"Reference",field_type:"text",required:true,show_in_table:false};
  result.data=[field];
  const out=await loadCompanyCustomDepartmentFields({...args,companyId:company,sectionId,page:1});
  assert.deepEqual(out.rows,[field]);
  assert.deepEqual(log,["company_custom_department_fields",
    ["select","company_id,section_id,id,label,field_type,required,show_in_table"],
    ["eq","company_id",company],["eq","section_id",sectionId],["order","sort_order",{ascending:true}],
    ["order","id",{ascending:true}],["range",30,60]]);
});
test("field definitions do not load for a previous company or mismatched section response",async()=>{
  const {args,log,result,state}=fixture(),sectionId=id(25);
  assert.equal(await loadCompanyCustomDepartmentFields({...args,companyId:id(5),sectionId}),null);
  assert.deepEqual(log,[]);
  const field={company_id:company,section_id:sectionId,id:id(26),label:"Reference",field_type:"text",required:true,show_in_table:false};
  result.data=[{...field,section_id:id(27)}];
  const request={...args,companyId:company,sectionId};
  await assert.rejects(loadCompanyCustomDepartmentFields(request),/Invalid company department fields response/);
  result.data=[field];
  const pending=loadCompanyCustomDepartmentFields(request);state.gate.allowed=false;
  assert.equal(await pending,null);
});


test("native numeric department and field keys remain scoped and exact",async()=>{
  const {args,log,result}=fixture();
  result.data=[{...row,id:10}];
  assert.equal((await loadCompanyCustomDepartments(args)).rows[0].id,10);
  const field={company_id:company,section_id:10,id:4,label:"Reference",field_type:"text",required:true,show_in_table:false};
  result.data=[field];
  const params={...args,companyId:company,sectionId:10};
  assert.deepEqual((await loadCompanyCustomDepartmentFields(params)).rows,[field]);
  assert.ok(log.some(entry=>Array.isArray(entry)&&entry[0]==="eq"&&entry[1]==="section_id"&&entry[2]===10));
  for(const value of [0,-1,1.5,NaN,Number.MAX_SAFE_INTEGER+1,"10"]){
    await assert.rejects(loadCompanyCustomDepartmentFields({...params,sectionId:value}),/Invalid department fields selection/);
    result.data=[{...row,id:value}];
    await assert.rejects(loadCompanyCustomDepartments(args),/Invalid company department response/);
  }
  result.data=[{...field,section_id:"10"}];
  await assert.rejects(loadCompanyCustomDepartmentFields(params),/Invalid company department fields response/);
  result.data=[row,{...row,id:10}];
  await assert.rejects(loadCompanyCustomDepartments(args),/Invalid company department response/);
});
