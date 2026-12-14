import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { buildPersonalIdentityHandler } from "./handler.mjs";

const allowedOrigins = ["https://teamhub-pro.pages.dev", "https://el-lithy-group.pages.dev"];
const stagingOrigin = allowStagingPreviewOrigin(name => Deno.env.get(name));
if (stagingOrigin) allowedOrigins.push(stagingOrigin);
const auth = { persistSession:false, autoRefreshToken:false };
function config(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error("Personal identity service configuration missing.");
  return value;
}

Deno.serve(buildPersonalIdentityHandler({
  enabled:()=>Deno.env.get("PERSONAL_IDENTITY_ENABLED")==="true",
  provisionEnabled:()=>Deno.env.get("TENANT_PERSONAL_SIGNUP_CV_ENABLED")==="true",
  allowedOrigins,
  getAuthClient:()=>createClient(config("SUPABASE_URL"),config("SUPABASE_ANON_KEY"),{auth}),
  getAccountClient:()=>createClient(config("SUPABASE_URL"),config("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
}));
