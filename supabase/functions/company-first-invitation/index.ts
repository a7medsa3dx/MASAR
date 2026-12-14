import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { buildFirstCompanyInvitationHandler } from "./handler.mjs";

const allowedOrigins=["https://teamhub-pro.pages.dev","https://el-lithy-group.pages.dev"];
const staging=allowStagingPreviewOrigin(name=>Deno.env.get(name));
if(staging)allowedOrigins.push(staging);
function required(name: string): string {
  const value=Deno.env.get(name);
  if(!value)throw new Error("First invitation service is not configured.");
  return value;
}
const auth={persistSession:false,autoRefreshToken:false,detectSessionInUrl:false};
Deno.serve(buildFirstCompanyInvitationHandler({
  enabled:()=>Deno.env.get("TENANT_INVITATIONS_ENABLED")==="true"&&Deno.env.get("TENANT_FIRST_COMPANY_INVITE_ENABLED")==="true",
  allowedOrigins,
  getAuthClient:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),{auth}),
  getServiceClient:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
}));
