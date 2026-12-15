import {mountPublicCompanies} from "./public-companies-view.mjs";

const configNode=globalThis.document?.getElementById("company-directory-config");
if(configNode){
  const config=JSON.parse(configNode.textContent);
  if(config?.enabled===true&&location.origin===config.appOrigin&&!navigator.serviceWorker?.controller){
    const {createClient}=await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm");
    const storageKey="teamhub-personal-auth-"+new URL(config.backendOrigin).host;
    const supabase=createClient(config.backendOrigin,config.publishableKey,
      {auth:{storageKey,detectSessionInUrl:false,flowType:"pkce"}});
    mountPublicCompanies({root:document.getElementById("company-directory"),supabase,windowRef:window,enabled:true});
  }
}
