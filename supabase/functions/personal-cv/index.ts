import {createClient} from "npm:@supabase/supabase-js@2.120.0";
import {allowStagingPreviewOrigin} from "../_shared/staging-preview-origin.mjs";
import {buildPersonalCvHandler} from "./handler.mjs";
import {normalisePersonalCvImage} from "./normalise-image.ts";

const allowedOrigins=["https://teamhub-pro.pages.dev","https://el-lithy-group.pages.dev"];
const stagingOrigin=allowStagingPreviewOrigin(name=>Deno.env.get(name));
if(stagingOrigin)allowedOrigins.push(stagingOrigin);
const auth={persistSession:false,autoRefreshToken:false};
function config(name:string){
  const value=Deno.env.get(name);
  if(!value)throw new Error("CV service configuration missing.");
  return value;
}

Deno.serve(buildPersonalCvHandler({
  enabled:()=>Deno.env.get("TENANT_PERSONAL_SIGNUP_CV_ENABLED")==="true",
  allowedOrigins,
  getAuthClient:()=>createClient(config("SUPABASE_URL"),config("SUPABASE_ANON_KEY"),{auth}),
  getAccountClient:()=>createClient(config("SUPABASE_URL"),config("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
  normaliseImage:normalisePersonalCvImage,
}));
