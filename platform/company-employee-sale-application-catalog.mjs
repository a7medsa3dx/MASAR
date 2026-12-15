import {captureEmployeeSaleRequestHistoryScope} from "./company-employee-sale-request-history-client.mjs";

import {loadEmployeeSaleCategories,loadEmployeeSaleTerms} from "./company-employee-sale-terms-client.mjs";

import {installEmployeePendingSaleForm} from "./company-employee-pending-sale-submit-view.mjs";

const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const KEY = /^[A-Za-z0-9_-]{1,40}$/;
const AUTH = "teamhub:company-context-change";
const MAX_APPLICATIONS = 100;

/** Use only the pending-sale catalog, never reports or global applications. */
export async function loadEmployeeSaleApplications({supabase,scope,current=()=>true}){
  const active=()=>current()&&scope.isCurrent();
  async function verify(){
    if(!active())return false;
    const {data,error}=await supabase.auth.getSession();
    if(!active())return false;
    const session=data?.session;
    if(error||session?.user?.id!==scope.employeeId||session.user.is_anonymous===true||
      typeof session.access_token!=="string"||!session.access_token.trim())throw new Error("Verify employee session.");
    return true;
  }
  if(!await verify()||!active())return null;
  const {data,error}=await supabase.rpc("get_company_employee_sale_pending_catalog",{p_company_id:scope.companyId});
  if(!await verify()||!active())return null;
  if(error||!Array.isArray(data)||data.length>MAX_APPLICATIONS)throw new Error("Sale applications are unavailable.");
  const ids=new Set(), labels=new Set();
  return data.map(row=>{
    const id=row?.application_type_id, label=row?.label;
    if(row?.company_id!==scope.companyId||typeof id!=="string"||!KEY.test(id)||ids.has(id)||
      typeof label!=="string"||label!==label.trim()||!label||label.length>120||labels.has(label.toLowerCase())){
      throw new Error("Invalid application catalog.");
    }
    ids.add(id);labels.add(label.toLowerCase());
    return Object.freeze({id,label});
  });
}

export function installEmployeeSaleApplicationCatalog({windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_EMPLOYEE_SALE_APPLICATION_CATALOG_ENABLED===true,
  termsEnabled=windowRef?.TEAMHUB_EMPLOYEE_SALE_TERMS_PREVIEW_ENABLED===true,
  categoriesEnabled=windowRef?.TEAMHUB_EMPLOYEE_SALE_CATEGORIES_ENABLED===true}={}){
  if(enabled!==true||provider?.enabled!==true||!supabase?.auth?.getSession||typeof supabase.rpc!=="function")return null;
  const doc=windowRef.document,section=doc?.getElementById("employeeDashboardSection"),
    tab=section?.querySelector('.emp-tab[data-tab="today"]');
  if(!tab)return null;
  const el=tag=>doc.createElement(tag), panel=el("details"),title=el("summary"),status=el("p"),
    label=el("label"), picker=el("select"), retry=el("button");
  panel.dataset.employeeSaleApplicationCatalog="";panel.className="card";panel.style.gridColumn="1/-1";
  status.setAttribute("role","status");retry.type="button";retry.className="btn sec";
  picker.id="employeeSaleApplicationChoice";label.htmlFor=picker.id;
  panel.append(title,status,label,picker,retry);tab.append(panel);
  const showTerms=termsEnabled===true&&typeof supabase.functions?.invoke==="function";
  const check=el("button"),terms=el("p");
  check.type="button";check.className="btn sec";terms.setAttribute("role","status");
  const showCategories=showTerms&&categoriesEnabled===true;
  const categoryLabel=el("label"),category=el("select"),categoryStatus=el("p");
  category.id="employeeSaleCategoryChoice";categoryLabel.htmlFor=category.id;
  categoryStatus.setAttribute("role","status");
  if(showCategories)panel.append(categoryLabel,category,categoryStatus);
  if(showTerms)panel.append(check,terms);
  let scope=null,revision=0,termRevision=0,disposed=false,locale;
  const language=()=>doc.documentElement.lang==="en"?"en":"ar";
  const tr=(ar,en)=>language()==="en"?en:ar;
  const submitEnabled=()=>showTerms&&windowRef.TEAMHUB_EMPLOYEE_PENDING_SALE_SUBMIT_ENABLED===true&&
    windowRef.TEAMHUB_COMPANY_SALE_REQUEST_LISTS_V2_ENABLED===true&&
    windowRef.TEAMHUB_EMPLOYEE_SALE_REQUEST_HISTORY_ENABLED===true;
  let pendingReview=null;
  const reviewCurrent=review=>!!review&&review===pendingReview&&review.scope===scope&&panel.open&&eligible()&&
    !picker.disabled&&picker.value===review.applicationId&&(!showCategories||(category.value||null)===review.categoryId);
  const submission=submitEnabled()?installEmployeePendingSaleForm({windowRef,host:panel,supabase,tr,
    enabled:submitEnabled,getReview:()=>pendingReview,reviewCurrent}):null;
  const visible=()=>!section.hidden&&!section.classList.contains("hidden")&&tab.classList.contains("on")&&doc.body?.dataset.preview!=="1";
  const eligible=()=>visible()&&scope?.isCurrent()&&windowRef.APP?.profile?.id===scope.employeeId;
  const option=(value,label)=>{const node=el("option");node.value=value;node.textContent=label;return node;};
  function clearTerms(){
    ++termRevision;terms.textContent="";
    pendingReview=null;submission?.clear();
    check.disabled=!UUID.test(picker.value)||picker.disabled;
  }
  async function verifyTerms(){
    clearTerms();
    if(!panel.open||!eligible()||check.disabled)return;
    const ticket=termRevision,captured=scope,applicationId=picker.value,saleTypeId=showCategories?category.value||null:null;
    const current=()=>!disposed&&termRevision===ticket&&scope===captured&&panel.open&&eligible()&&picker.value===applicationId&&(!showCategories||(category.value||null)===saleTypeId);
    check.disabled=true;terms.textContent=tr("جارٍ التحقق من التطبيق…","Checking the application…");
    try{
      const result=await loadEmployeeSaleTerms({supabase,scope:captured,applicationId,saleTypeId,current});
      if(!current())return;
      if(!result)throw Error("Session changed");
      terms.textContent=tr("التطبيق ما زال معتمد: ","Application is still approved: ")+result.label+(result.saleTypeLabel?" · "+result.saleTypeLabel:"")+
        tr("، لم يتم إرسال أي طلب بيع.","; no sale request was sent.");
      if(submission&&submitEnabled()){
        pendingReview={scope:captured,applicationId,categoryId:saleTypeId};
        submission.show();
      }
    }catch{if(current())terms.textContent=tr("التطبيق مش متاح دلوقتي. حدّث القائمة.","The application is unavailable. Refresh the list.");}
    finally{if(current())check.disabled=false;}
  }
  function clear(){
    ++revision;
    picker.disabled=true;
    picker.replaceChildren(option("",tr("اختار تطبيق","Choose an application")));
    status.textContent="";
    retry.disabled=false;clearTerms();
    category.disabled=true;category.replaceChildren(option("",tr("بدون فئة","No category")));
    categoryStatus.textContent="";
  }
  async function load(){
    clear();
    if(disposed||!panel.open||!eligible())return;
    const ticket=revision,captured=scope;
    const current=()=>!disposed&&revision===ticket&&panel.open&&scope===captured&&eligible();
    status.textContent=tr("جارٍ تحميل تطبيقات الشركة…","Loading company applications…");retry.disabled=true;
    try{
      const applications=await loadEmployeeSaleApplications({supabase,scope:captured,current});
      if(!current()||!applications)return;
      picker.append(...applications.map(({id,label})=>option(id,label)));
      picker.disabled=applications.length===0;
      status.textContent=applications.length?(submitEnabled()&&submission?
        tr("تحقّق من التطبيق الأول علشان تقدر تبعت طلب للمراجعة.","Check the application first to send a request for review."):
        tr("معاينة فقط. إرسال طلب بيع مش متاح هنا.","Preview only. A sale request cannot be submitted here.")):
        tr("مفيش تطبيقات معتمدة لشركتك لطلب البيع.","There are no approved sale applications for this workspace.");
      if(showCategories&&applications.length){
        try{
          const items=await loadEmployeeSaleCategories({supabase,scope:captured,current});
          if(!current())return;
          if(!items)throw Error("Category session changed");
          category.append(...items.map(({id,label})=>option(id,label)));category.disabled=items.length===0;
        }catch{
          if(current())categoryStatus.textContent=tr("فئات الشركة مش متاحة. تقدر تتحقق من التطبيق لوحده.",
            "Company categories are unavailable. You can check the application on its own.");
        }
      }
    }catch{
      if(current())status.textContent=tr("تعذر تحميل تطبيقات الشركة. حاول تاني.","Company applications could not load. Try again.");
    }finally{
      if(current())retry.disabled=false;
    }
  }
  function sync(){
    if(disposed)return;
    if(!eligible()){
      scope=null;panel.open=false;clear();
      if(visible())try{scope=captureEmployeeSaleRequestHistoryScope(provider,windowRef.APP?.profile?.id);}catch{/* Wait for exact employee. */}
    }
    const show=Boolean(eligible());
    panel.hidden=!show;panel.style.display=show?"":"none";
    const next=language();
    if(next!==locale){
      locale=next;title.textContent=tr("التطبيقات المعتمدة لطلب البيع","Approved sale applications");
      label.textContent=tr("التطبيق","Application");retry.textContent=tr("حدّث التطبيقات","Refresh applications");
      categoryLabel.textContent=tr("فئة البيع (اختياري)","Sale category (optional)");
      check.textContent=tr("تحقّق من التطبيق","Check application");
      if(panel.open&&show)void load();
      else clear();
    }
  }
  panel.addEventListener("toggle",()=>panel.open?void load():clear());
  retry.addEventListener("click",()=>{if(!retry.disabled)void load();});
  if(showTerms){picker.addEventListener("change",clearTerms);check.addEventListener("click",()=>{if(!check.disabled)void verifyTerms();});}
  if(showCategories)category.addEventListener("change",clearTerms);
  const authListener=showTerms?supabase.auth.onAuthStateChange?.(event=>{
    if(event!=="INITIAL_SESSION"){
      if(showCategories)clear();else clearTerms();
    }
  }):null;
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(section,{attributes:true,attributeFilter:["hidden","class"]});
  observer?.observe(tab,{attributes:true,attributeFilter:["class"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  windowRef.addEventListener(AUTH,sync);sync();
  return Object.freeze({destroy(){disposed=true;clear();observer?.disconnect();authListener?.data?.subscription?.unsubscribe();windowRef.removeEventListener(AUTH,sync);panel.remove();}});
}
