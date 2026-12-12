import {createClient} from "npm:@supabase/supabase-js@2.120.0";
import {allowStagingPreviewOrigin} from "../_shared/staging-preview-origin.mjs";
import {normaliseProfilePostPng} from "../_shared/normalise-profile-post-png.ts";
import {buildPublicCompaniesHandler} from "./handler.mjs";

function required(name:string){
  const value=Deno.env.get(name);
  if(!value)throw new Error("Public companies configuration missing");
  return value;
}
const auth={persistSession:false,autoRefreshToken:false};
const origins=["https://teamhub-pro.pages.dev","https://el-lithy-group.pages.dev"];
const staging=allowStagingPreviewOrigin(name=>Deno.env.get(name));
if(staging)origins.push(staging);
Deno.serve(buildPublicCompaniesHandler({
  enabled:()=>Deno.env.get("TENANT_PUBLIC_COMPANIES_INTEREST_ENABLED")==="true",
  origins,
  getAuth:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),{auth}).auth,
  getService:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
  normaliseLogo:async(encoded:string)=>{
    const input=Uint8Array.from(atob(encoded),char=>char.charCodeAt(0));
    if(input.length>131072)throw new Error("Logo exceeds budget");
    const {bytes,width,height}=await normaliseProfilePostPng(input,"image/png");
    if(bytes.length>131072||width>512||height>512)throw new Error("Logo exceeds budget");
    let binary="";
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return btoa(binary);
  },
}));
