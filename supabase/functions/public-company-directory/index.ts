import {createClient} from "npm:@supabase/supabase-js@2.120.0";
import {allowStagingPreviewOrigin} from "../_shared/staging-preview-origin.mjs";
import {normaliseProfilePostPng} from "../_shared/normalise-profile-post-png.ts";
import {buildPublicCompanyDirectoryHandler} from "./handler.mjs";

function required(name:string){
  const value=Deno.env.get(name);
  if(!value)throw new Error("Public directory configuration missing");
  return value;
}
Deno.serve(buildPublicCompanyDirectoryHandler({
  origin:allowStagingPreviewOrigin(name=>Deno.env.get(name)),
  enabled:()=>Deno.env.get("TENANT_PUBLIC_COMPANY_DIRECTORY_ENABLED")==="true",
  getService:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_SERVICE_ROLE_KEY"),
    {auth:{persistSession:false,autoRefreshToken:false}}),
  sanitizeLogo:async(encoded:string)=>{
    const input=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    if(input.length>131072)throw Error("Logo exceeds budget");
    const {bytes,width,height}=await normaliseProfilePostPng(input,"image/png");
    if(bytes.length>131072||width>512||height>512)throw Error("Logo exceeds budget");
    let binary="";
    for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
    return btoa(binary);
  },
}));
