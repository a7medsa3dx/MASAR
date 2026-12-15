import {consumePersonalAccountLink,createPersonalAccountClient} from "./personal-account-auth.mjs";
import {mountPersonalAccountShell} from "./personal-account-shell.mjs";

export async function startPersonalAccount({
  config,windowRef=globalThis.window,
  loadSdk=()=>import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm"),
  loadProfile=()=>import("./personal-cv-view.mjs"),
}={}){
  if(config?.enabled!==true||windowRef.location.origin!==config.appOrigin||
    !/^\/personal(?:\.html|\/confirm)?\/?$/.test(windowRef.location.pathname)||windowRef.navigator.serviceWorker?.controller)return null;
  const root=windowRef.document.getElementById("personal-account");
  if(!root)return null;
  const interestUrl=new URL(windowRef.location.href);
  const link=consumePersonalAccountLink(windowRef);
  const [{createClient},{mountPersonalCv}]=await Promise.all([loadSdk(),loadProfile()]);
  const supabase=createPersonalAccountClient(createClient,config.backendOrigin,config.publishableKey);
  // Normalize the legacy workspace flag; explicit granular settings take precedence.
  // Keep the legacy customization route available only when explicitly selected.
  const useLegacyWorkspace=config.workspaceListEnabled===undefined&&config.workspaces===true;
  const mountWorkspaces=useLegacyWorkspace?(await import("./workspace-panel.mjs")).mountWorkspaces:undefined;
  config={...config,workspaceListEnabled:config.workspaceListEnabled===true};
  const [list,create,editor,inbox,interest,saleTypes,commissionSummary,commissionReview,targetReview,targetSave,reportsSetting]=await Promise.all([
    config.workspaceListEnabled===true?import("./personal-workspace-list.mjs"):null,
    config.workspaceListEnabled===true&&config.workspaceCreateEnabled===true?import("./personal-company-create.mjs"):null,
    config.workspaceListEnabled===true&&config.workspacePublicEditorEnabled===true?import("./personal-company-public-page.mjs"):null,
    config.workspaceListEnabled===true&&config.workspaceInterestInboxEnabled===true?import("./personal-company-interest-inbox.mjs"):null,
    config.companyInterestSendEnabled===true?import("./personal-company-interest-send.mjs"):null,
    config.workspaceListEnabled===true&&config.workspaceSaleTypesEnabled===true?import("./personal-company-sale-types.mjs"):null,
    config.workspaceListEnabled===true&&config.workspaceCommissionSummaryEnabled===true?import("./personal-company-commission-summary.mjs"):null,
    config.workspaceListEnabled===true&&config.workspaceCommissionSummaryEnabled===true&&config.workspaceCommissionReviewEnabled===true?
      import("./personal-company-commission-review.mjs"):null,
    config.workspaceListEnabled===true&&config.workspaceTargetReviewEnabled===true?import("./personal-company-monthly-target-review.mjs"):null,
    config.workspaceListEnabled===true&&config.workspaceTargetReviewEnabled===true&&config.workspaceTargetSaveEnabled===true?
      import("./personal-company-monthly-target-save.mjs"):null,
    config.workspaceListEnabled===true&&config.workspaceReportsSettingEnabled===true?
      import("./personal-company-reports-setting.mjs"):null,
  ]);
  const interestSlug=interest?.personalInterestSlug(interestUrl);
  return mountPersonalAccountShell({root,windowRef,supabase,enabled:true,link,mountWorkspaces,mountProfile:mountPersonalCv,
    mountInterestSend:interestSlug?args=>interest.mountPersonalCompanyInterestSend({...args,config,slug:interestSlug}):null,mountInterestInbox:inbox?args=>inbox.mountPersonalCompanyInterestInbox({...args,showSharedCv:config.workspaceInterestSharedCvEnabled===true}):null,mountPublicPageEditor:editor?.mountPersonalCompanyPublicPage,mountSaleTypes:saleTypes?.mountPersonalCompanySaleTypes,mountCommissionSummary:commissionSummary?args=>commissionSummary.mountPersonalCompanyCommissionSummary({...args,mountReview:commissionReview?.mountCommissionReview}):null,mountTargetReview:targetReview?args=>targetReview.mountPersonalCompanyMonthlyTargetReview({...args,showEmployeeReview:config.workspaceEmployeeTargetReviewEnabled===true,mountSave:targetSave?.mountPersonalCompanyMonthlyTargetSave}):null,mountReportsSetting:reportsSetting?.mountPersonalCompanyReportsSetting,showWorkspaceModules:config.workspaceModulesEnabled===true,mountWorkspaceList:list?.mountPersonalWorkspaceList,mountCompanyCreate:create?.mountPersonalCompanyCreate});
}

const configElement=globalThis.document?.getElementById("personal-account-config");
if(configElement){
  const config=JSON.parse(configElement.textContent);
  if(config?.enabled===true)void startPersonalAccount({config}).catch(()=>{
    // The unavailable message stays visible when the configured entry cannot start.
  });
}
