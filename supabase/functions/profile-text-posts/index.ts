import { createClient } from "npm:@supabase/supabase-js@2";
import { buildProfileTextPostsHandler } from "./handler.mjs";

function required(name: string): string {
  const value=Deno.env.get(name);
  if(!value)throw new Error("Profile post service is not configured");
  return value;
}
const auth={persistSession:false,autoRefreshToken:false};
Deno.serve(buildProfileTextPostsHandler({
  enabled:()=>Deno.env.get("TENANT_PROFILE_TEXT_POSTS_ENABLED")==="true",
  publicationEnabled:()=>Deno.env.get("TENANT_PROFILE_TEXT_POST_PUBLICATION_ENABLED")==="true",
  publicReadingEnabled:()=>Deno.env.get("TENANT_PUBLIC_PROFILE_TEXT_POSTS_ENABLED")==="true",
  reactionsEnabled:()=>Deno.env.get("TENANT_PROFILE_TEXT_POST_REACTIONS_ENABLED")==="true",
  editingEnabled:()=>Deno.env.get("TENANT_PROFILE_TEXT_POST_EDITING_ENABLED")==="true",
  removalEnabled:()=>Deno.env.get("TENANT_PROFILE_TEXT_POST_REMOVAL_ENABLED")==="true",
  commentsEnabled:()=>Deno.env.get("TENANT_PROFILE_TEXT_POST_COMMENTS_ENABLED")==="true",
  commentRemovalEnabled:()=>Deno.env.get("TENANT_PROFILE_TEXT_POST_COMMENT_REMOVAL_ENABLED")==="true",
  getUserClient:(authorization:string)=>createClient(
    required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),
    {auth,global:{headers:{Authorization:authorization}}}
  ),
  getServiceClient:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
}));
