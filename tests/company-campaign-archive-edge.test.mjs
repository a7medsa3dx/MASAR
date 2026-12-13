import test from "node:test";
import assert from "node:assert/strict";
import {buildCompanyCampaignArchive} from "../supabase/functions/company-campaign-archive/handler.mjs";

const origin="http://127.0.0.1:3100";
const [company,campaign,actor]=[1,2,3].map(n=>"00000000-0000-4000-8000-00000000000"+n);
const body={company_id:company,campaign_id:campaign,action:"archive",expected_archived_at:null,confirmed:true};
const request=(overrides={},o=origin)=>new Request(origin+"/campaign-archive",{
  method:"POST",headers:{Origin:o,Authorization:"Bearer verified-test"},body:JSON.stringify({...body,...overrides})
});
const actorData={id:actor,is_anonymous:false,email_confirmed_at:"2026-12-10T00:00:00Z"};
test("archive handler default-off and wrong-origin paths use no auth or write",async()=>{
  let authCalls=0;
  const base={origin,getAuth:()=>{authCalls++;},getUserClient:()=>{throw Error("must not write");}};
  assert.equal((await buildCompanyCampaignArchive(base)(request())).status,403);
  const wrong=await buildCompanyCampaignArchive({...base,enabled:()=>true})(request({},"https://unpaired.invalid"));
  assert.equal(wrong.status,403);
  assert.equal(wrong.headers.get("Access-Control-Allow-Origin"),null);
  assert.equal(authCalls,0);
});
test("verified MFA and receipt scope are required; no server retry",async()=>{
  let calls=0,aal="aal1",claim=actor;
  const handler=buildCompanyCampaignArchive({origin,enabled:()=>true,
    getAuth:()=>({getUser:async()=>({data:{user:{...actorData,factors:[{status:"verified"}]}}}),
      getClaims:async()=>({data:{claims:{aal,sub:claim}}})}),
    getUserClient:token=>({rpc:async(name,args)=>{
      assert.equal(token,"verified-test");
      assert.equal(name,"set_reviewed_company_campaign_archive");
      assert.deepEqual(args,{p_company:company,p_campaign:campaign,p_expected_archived_at:null,p_archive:true,p_confirmed:true});
      calls++;return {data:{company_id:company,campaign_id:actor,status:"closed",archived_at:"2026-12-11T01:02:03.123456Z"}};
    }})});
  assert.equal((await handler(request())).status,403);
  aal="aal2";claim=company;
  assert.equal((await handler(request())).status,403);
  assert.equal(calls,0);
  claim=actor;
  const wrong=await handler(request());
  assert.equal(wrong.status,503);
  assert.equal((await wrong.json()).code,"CAMPAIGN_ARCHIVE_UNCONFIRMED");
  assert.equal(calls,1);
});
