import {createClient} from "npm:@supabase/supabase-js@2.120.0";
import {allowStagingPreviewOrigin} from "../_shared/staging-preview-origin.mjs";
import {buildCompanyPendingSaleTerms} from "./handler.mjs";

function required(name:string){
  const value=Deno.env.get(name);
  if(!value)throw new Error("Pending sale preview configuration missing");
  return value;
}
const auth={persistSession:false,autoRefreshToken:false};
Deno.serve(buildCompanyPendingSaleTerms({
  origin:allowStagingPreviewOrigin(name=>Deno.env.get(name)),
  enabled:()=>Deno.env.get("TENANT_COMPANY_PENDING_SALE_TERMS_ENABLED")==="true",
  getAuth:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),{auth}).auth,
  getService:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
}));
