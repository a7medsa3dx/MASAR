import { createClient } from "npm:@supabase/supabase-js@2";
import { buildCompanyEmployeeRatingsHandler } from "./handler.mjs";

function required(name: string): string {
  const value=Deno.env.get(name);
  if(!value)throw new Error("Company rating service is not configured");
  return value;
}
const auth={persistSession:false,autoRefreshToken:false};
const allowedOrigins=["https://teamhub-pro.pages.dev","https://el-lithy-group.pages.dev"];
const stagedOrigin=Deno.env.get("TEAMHUB_STAGING_PREVIEW_ORIGIN");
if(stagedOrigin&&/^https:\/\/(?:[a-z0-9-]+-)?(?:staging|stage|qa|preview)(?:-[a-z0-9-]+)?\.pages\.dev$/.test(stagedOrigin)){
  allowedOrigins.push(stagedOrigin);
}
Deno.serve(buildCompanyEmployeeRatingsHandler({
  enabled:()=>Deno.env.get("TENANT_PRIVATE_EMPLOYEE_RATINGS_ENABLED")==="true",
  badgePublicationEnabled:()=>Deno.env.get("TENANT_EMPLOYEE_RATING_BADGE_PUBLICATION_ENABLED")==="true",
  badgeReadEnabled:()=>Deno.env.get("TENANT_EMPLOYEE_RATING_BADGE_READ_ENABLED")==="true",
  allowedOrigins,
  getUserClient:(authorization:string)=>createClient(required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),
    {auth,global:{headers:{Authorization:authorization}}}),
  getServiceClient:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
}));
