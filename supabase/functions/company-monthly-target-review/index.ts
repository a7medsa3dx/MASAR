import {createClient} from "npm:@supabase/supabase-js@2.120.0";
import {allowStagingPreviewOrigin} from "../_shared/staging-preview-origin.mjs";
import {buildCompanyMonthlyTargetReview} from "./handler.mjs";

function required(name:string){
  const value=Deno.env.get(name);
  if(!value)throw new Error("Target review configuration missing");
  return value;
}
const auth={persistSession:false,autoRefreshToken:false};
Deno.serve(buildCompanyMonthlyTargetReview({
  origin:allowStagingPreviewOrigin(name=>Deno.env.get(name)),
  membersEnabled:()=>Deno.env.get("TENANT_COMPANY_TARGET_REVIEW_MEMBERS_ENABLED")==="true",
  enabled:()=>Deno.env.get("TENANT_COMPANY_MONTHLY_TARGET_REVIEW_ENABLED")==="true",
  getAuth:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),{auth}).auth,
  getUserClient:(token:string)=>createClient(required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),{
    accessToken:async()=>token,
  }),
}));
