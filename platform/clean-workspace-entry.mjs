import {consumePersonalAccountLink,createPersonalAccountClient} from "./personal-account-auth.mjs";
import {mountPersonalAccountShell} from "./personal-account-shell.mjs";
import {mountPersonalWorkspaceList} from "./personal-workspace-list.mjs";
import {mountPersonalCompanyCreate} from "./personal-company-create.mjs";

const loopback=/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/;
const cleanApp="https://teamhub-pro-clean-preview.pages.dev";
const cleanBackend="https://fjtglmttcltvtwykdxea.supabase.co";

export function validateCleanWorkspaceConfig({appOrigin,backendOrigin,publishableKey}={}){
  const loopbackPair=loopback.test(appOrigin)&&loopback.test(backendOrigin)&&appOrigin!==backendOrigin;
  const cleanPair=appOrigin===cleanApp&&backendOrigin===cleanBackend;
  if(!loopbackPair&&!cleanPair)throw new Error("Clean workspace requires the dedicated origin pair or separate loopback fixtures.");
  if(new URL(appOrigin).origin!==appOrigin||new URL(backendOrigin).origin!==backendOrigin||
     typeof publishableKey!=="string"||!/^sb_publishable_[A-Za-z0-9_-]{20,100}$/.test(publishableKey)){
    throw new Error("Invalid clean browser origin or browser publishable key.");
  }
  return {appOrigin,backendOrigin,publishableKey};
}

export async function startCleanWorkspace(config,windowRef=globalThis.window){
  const {appOrigin,backendOrigin,publishableKey}=validateCleanWorkspaceConfig(config);
  if(windowRef.location.origin!==appOrigin||!/^\/(?:personal(?:\/confirm)?\/?)?$/.test(windowRef.location.pathname)||
     windowRef.navigator.serviceWorker?.controller)return null;
  const root=windowRef.document.getElementById("personal-account");
  if(!root)return null;
  const link=consumePersonalAccountLink(windowRef);
  const {createClient}=await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm");
  return mountPersonalAccountShell({root,windowRef,supabase:createPersonalAccountClient(createClient,backendOrigin,publishableKey),
    enabled:true,link,mountWorkspaceList:mountPersonalWorkspaceList,mountCompanyCreate:mountPersonalCompanyCreate,
    showInvitation:false,showReturnLink:false});
}

const config=globalThis.document?.getElementById("personal-account-config");
if(config)void Promise.resolve().then(()=>startCleanWorkspace(JSON.parse(config.textContent))).catch(()=>{});
