import {consumePersonalAccountLink,createPersonalAccountClient} from "./personal-account-auth.mjs";
import {mountPersonalAccountShell} from "./personal-account-shell.mjs";

export async function startPersonalAccount({
  config,windowRef=globalThis.window,
  loadSdk=()=>import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm"),
  loadProfile=()=>import("./personal-cv-view.mjs"),
}={}){
  if(config?.enabled!==true||windowRef.location.origin!==config.appOrigin||
    !/^\/personal(?:\/confirm)?\/?$/.test(windowRef.location.pathname)||windowRef.navigator.serviceWorker?.controller)return null;
  const root=windowRef.document.getElementById("personal-account");
  if(!root)return null;
  const link=consumePersonalAccountLink(windowRef);
  const [{createClient},{mountPersonalCv}]=await Promise.all([loadSdk(),loadProfile()]);
  const supabase=createPersonalAccountClient(createClient,config.backendOrigin,config.publishableKey);
  const mountWorkspaces=config.workspaces===true?(await import("./workspace-panel.mjs")).mountWorkspaces:undefined;
  return mountPersonalAccountShell({root,windowRef,supabase,enabled:true,link,mountWorkspaces,mountProfile:mountPersonalCv});
}

const configElement=globalThis.document?.getElementById("personal-account-config");
if(configElement){
  const config=JSON.parse(configElement.textContent);
  if(config?.enabled===true)void startPersonalAccount({config}).catch(()=>{
    // The unavailable message stays visible when the configured entry cannot start.
  });
}
