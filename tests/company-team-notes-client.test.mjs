import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadCompanyTeamNotes} from "../platform/company-team-notes-client.mjs";

const company="11111111-1111-4111-8111-111111111111",person="22222222-2222-4222-8222-222222222222";
const note={company_id:company,id:"fixture",title:null,body:"Shared note",updated_at:"2026-12-11T05:00:00+00:00",employee_name:"Staff"};
function fixture() {
  const state={userId:person,company:{active:{id:company}},gate:{companyId:company,role:"admin",allowed:true,decision:"open_dashboard"}};
  const result={data:[note]},log=[],session={user:{id:person},access_token:"fixture"};
  const args={contextProvider:{enabled:true,getSnapshot:()=>state},supabase:{auth:{getSession:async()=>({data:{session}})},from(table){
    log.push(table);
    const q={};
    for (const f of ["select","eq","order"]) q[f]=(...p)=>(log.push([f,...p]),q);
    q.limit=async n=>(log.push(["limit",n]),result);
    return q;
  }}};
  return {state,result,log,args,session};
}
test("company notes use only the scoped read-only projection, latest 20",async()=>{
  const {args,log}=fixture();
  assert.deepEqual((await loadCompanyTeamNotes(args)).rows,[note]);
  assert.deepEqual(log,["company_team_notes",["select","company_id,id,title,body,updated_at,employee_name"],
    ["eq","company_id",company],["order","updated_at",{ascending:false}],["order","id",{ascending:false}],["limit",20]]);
});
test("company notes reject non-admin and invalid rows, and drop results after a company change",async()=>{
  const {args,state,result,log}=fixture();
  state.gate.role="member";
  await assert.rejects(loadCompanyTeamNotes(args),/owner or admin/);
  assert.deepEqual(log,[]);
  state.gate.role="owner";
  for (const data of [[{...note,company_id:person}],[{...note,body:" "}],[note,note],[{...note,updated_at:"invalid"}]]) {
    result.data=data;
    await assert.rejects(loadCompanyTeamNotes(args),/Invalid company team notes response/);
  }
  result.data=[note];
  const pending=loadCompanyTeamNotes(args);
  state.company.active={id:person};
  assert.equal(await pending,null);
});
test("home uses escaped company notes only, with no legacy notebook data calls",()=>{
  const html=readFileSync(new URL("../index.html",import.meta.url),"utf8");
  const fn=html.slice(html.indexOf("async function loadOwnerCompanyTeamNotes"),html.indexOf("// Clear old tenant output"));
  assert.match(fn,/if \(!current\(\) \|\| !result\?\.isCurrent\(\)\) return/);
  assert.match(fn,/esc\(note\.title/);
  assert.match(fn,/esc\(note\.body\)/);
  assert.doesNotMatch(fn,/db\.from|employee_note_replies|data-reply|setupRealtime/);
  assert.match(html,/loadOwnerCompanyTeamNotes\(\{\s*provider, current:canRender/);
});

test("manager notes discard an in-flight response on session change",async()=>{
  const {args,session}=fixture(),from=args.supabase.from;
  args.supabase.from=table=>{
    const q=from(table);const limit=q.limit;
    q.limit=async n=>{const result=await limit(n);session.access_token="replacement";return result;};
    return q;
  };
  assert.equal(await loadCompanyTeamNotes(args),null);
});
