import {createClient} from "npm:@supabase/supabase-js@2.120.0";
import {allowStagingPreviewOrigin} from "../_shared/staging-preview-origin.mjs";
import {buildCompanyEmployeePendingSaleSubmit} from "./handler.mjs";

function required(name:string){
  const value=Deno.env.get(name);
  if(!value)throw Error("Pending sale submission gateway configuration missing");
  return value;
}
const auth={persistSession:false,autoRefreshToken:false};
Deno.serve(buildCompanyEmployeePendingSaleSubmit({
  origin:allowStagingPreviewOrigin(name=>Deno.env.get(name)),
  enabled:()=>Deno.env.get("TENANT_COMPANY_PENDING_SALE_SUBMIT_ENABLED")==="true",
  readListsReady:()=>Deno.env.get("TENANT_COMPANY_SALE_REQUEST_LISTS_V2_READY")==="true",
  getAuth:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),{auth}).auth,
  getService:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
}));
