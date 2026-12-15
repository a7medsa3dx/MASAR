import {createClient} from "npm:@supabase/supabase-js@2.120.0";
import {allowStagingPreviewOrigin} from "../_shared/staging-preview-origin.mjs";
import {buildCompanyEmployeeTaskCompletion} from "./handler.mjs";

function required(name:string){
  const value=Deno.env.get(name);
  if(!value)throw new Error("Task completion configuration missing");
  return value;
}
const auth={persistSession:false,autoRefreshToken:false};
Deno.serve(buildCompanyEmployeeTaskCompletion({
  origin:allowStagingPreviewOrigin(name=>Deno.env.get(name)),
  enabled:()=>Deno.env.get("TENANT_COMPANY_EMPLOYEE_TASK_COMPLETION_ENABLED")==="true",
  getAuth:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_ANON_KEY"),{auth}).auth,
  getService:()=>createClient(required("SUPABASE_URL"),required("SUPABASE_SERVICE_ROLE_KEY"),{auth}),
}));
