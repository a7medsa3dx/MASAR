import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { buildCompanyEmployeeDailyReportHandler } from "./handler.mjs";

function required(name: string): string {
  const value=Deno.env.get(name);
  if(!value)throw new Error("Company report service is not configured.");
  return value;
}
const auth={persistSession:false,autoRefreshToken:false};
const allowedOrigins=["https://teamhub-pro.pages.dev","https://el-lithy-group.pages.dev"];
const staged=allowStagingPreviewOrigin(name=>Deno.env.get(name));
if(staged)allowedOrigins.push(staged);
Deno.serve(buildCompanyEmployeeDailyReportHandler({
  enabled:()=>Deno.env.get("TENANT_EMPLOYEE_INITIAL_REPORT_ENABLED")==="true",
  linkedEnabled:()=>Deno.env.get("TENANT_EMPLOYEE_LINKED_REPORT_ENABLED")==="true",
  allowedOrigins,
  getUserClient:(authorization:string)=>createClient(required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),
    {auth,global:{headers:{Authorization:authorization}}}),
  getServiceClient:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
}));
