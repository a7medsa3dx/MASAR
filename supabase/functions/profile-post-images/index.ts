import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { allowStagingPreviewOrigin } from "../_shared/staging-preview-origin.mjs";
import { buildProfilePostImagesHandler } from "./handler.mjs";

import { normaliseProfilePostPng } from "../_shared/normalise-profile-post-png.ts";

function required(name: string): string {
  const value=Deno.env.get(name);
  if(!value)throw new Error("Post image service is not configured.");
  return value;
}
const auth={persistSession:false,autoRefreshToken:false};
const allowedOrigins=["https://teamhub-pro.pages.dev","https://el-lithy-group.pages.dev"];
const staged=allowStagingPreviewOrigin(name=>Deno.env.get(name));
if(staged)allowedOrigins.push(staged);
Deno.serve(buildProfilePostImagesHandler({
  enabled:()=>Deno.env.get("TENANT_PROFILE_POST_IMAGE_READ_ENABLED")==="true",
  uploadEnabled:()=>Deno.env.get("TENANT_PROFILE_POST_IMAGE_UPLOAD_ENABLED")==="true",
  normalizePng:normaliseProfilePostPng,
  writeImage:async(_service:SupabaseClient,path:string,bytes:Uint8Array<ArrayBuffer>,requestSignal:AbortSignal)=>{
    const signal=AbortSignal.any([requestSignal,AbortSignal.timeout(10000)]);
    const key=required("SUPABASE_SERVICE_ROLE_KEY");
    const response=await fetch(new URL("/storage/v1/object/teamhub-profile-post-images/"+path,required("SUPABASE_URL")),{
      method:"POST",body:bytes,signal,redirect:"error",
      headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"image/png","x-upsert":"false","Cache-Control":"max-age=0"},
    });
    await response.body?.cancel();
  },
  allowedOrigins,
  getUserClient:(authorization:string)=>createClient(required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),
    {auth,global:{headers:{Authorization:authorization}}}),
  getServiceClient:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
  openImage:async(service:SupabaseClient,path:string,requestSignal:AbortSignal)=>{
    const signal=AbortSignal.any([requestSignal,AbortSignal.timeout(10000)]);
    const {data,error}=await service.storage.from("teamhub-profile-post-images")
      .download(path,{}, {cache:"no-store",signal}).asStream();
    return error?null:data;
  },
}));
