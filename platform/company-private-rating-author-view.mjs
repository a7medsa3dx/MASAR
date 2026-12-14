import {createCompanyPrivateRatingAuthor} from "./company-private-rating-author-client.mjs";

export function installCompanyPrivateRatingAuthor({
  windowRef=globalThis.window,provider,supabase,
  enabled=windowRef?.TEAMHUB_PRIVATE_EMPLOYEE_RATINGS_AUTHORING_ENABLED===true,
}={}){
  if(enabled!==true||provider?.enabled!==true)return null;
  const doc=windowRef?.document,section=doc?.getElementById("employeesSection");
  if(!section||!doc?.createElement)return null;
  const tr=(ar,en)=>(windowRef.getAppLocale?.()??doc.documentElement?.lang)==="en"?en:ar;
  const el=(tag,copy)=>{
    const node=doc.createElement(tag);if(copy!==undefined)node.textContent=copy;return node;
  };
  const panel=el("details"),heading=el("summary"),workspace=el("p"),status=el("p"),form=el("form");
  const employeeLabel=el("label"),scoreLabel=el("label"),feedbackLabel=el("label");
  const employee=el("select"),score=el("select"),feedback=el("textarea"),preview=el("button");
  const review=el("div"),privacy=el("p"),value=el("p"),note=el("p"),confirm=el("button"),cancel=el("button");
  panel.className="card";panel.setAttribute("data-private-rating-author","");
  status.setAttribute("role","status");review.setAttribute("aria-live","polite");
  employee.required=score.required=true;feedback.maxLength=2000;feedback.rows=3;
  preview.type="submit";confirm.type=cancel.type="button";
  review.append(privacy,value,note,confirm,cancel);form.append(employeeLabel,scoreLabel,feedbackLabel,preview);
  panel.append(heading,workspace,status,form,review);section.append(panel);
  const randomId=()=>windowRef.crypto.randomUUID();

  let scope=null,version=0,busy=false,destroyed=false,intent=null,attempted=false;
  const sectionOpen=()=>!section.classList.contains("hidden")&&doc.body?.dataset?.preview!=="1";
  const visible=ticket=>!destroyed&&ticket===version&&panel.open&&sectionOpen()&&scope?.isCurrent();
  function lock(value){
    busy=value;preview.disabled=employee.disabled=score.disabled=feedback.disabled=value||intent!==null;
    confirm.disabled=value;cancel.disabled=value||attempted;
  }
  function clearReview(){
    intent=null;attempted=false;review.hidden=true;value.textContent="";note.textContent="";lock(false);
  }
  function reset(){
    ++version;clearReview();employee.replaceChildren();employee.value="";score.value="";feedback.value="";
    status.textContent="";form.hidden=true;
  }
  function labels(){
    heading.textContent=tr("اكتب تقييم خاص","Write a private rating");
    employeeLabel.textContent=tr("الموظف","Employee");employeeLabel.append(employee);
    scoreLabel.textContent=tr("التقييم من ١ لـ٥","Score from 1 to 5");scoreLabel.append(score);
    feedbackLabel.textContent=tr("ملاحظة اختيارية","Optional feedback");feedbackLabel.append(feedback);
    privacy.textContent=tr("التقييم خاص بينك وبين الموظف، ومش هيظهر على البروفايل العام.",
      "This rating is private between you and the employee. It will not appear on a public profile.");
    preview.textContent=tr("راجع التقييم قبل الحفظ","Review rating");
    confirm.textContent=tr("أكد حفظ التقييم الخاص","Confirm private rating");
    cancel.textContent=tr("رجوع","Back");
  }
  function sync(){
    if(destroyed)return;
    if(!sectionOpen()||!scope?.isCurrent()){
      panel.open=false;reset();scope=null;
      if(sectionOpen())try{scope=createCompanyPrivateRatingAuthor({provider,supabase});}catch{ /* No trusted roster. */ }
    }
    labels();panel.hidden=!scope;
    workspace.textContent=scope?tr("الشركة: ","Workspace: ")+scope.companyName:"";
  }
  const option=(name,id)=>{const o=el("option",name);o.value=id;return o;};
  async function load(){
    if(!visible(version)||busy)return;
    const current=++version;form.hidden=true;lock(true);
    status.textContent=tr("جارٍ تحميل موظفي الشركة…","Loading company employees…");
    try{
      const roster=await scope.listTargets();
      if(!visible(current)||!roster)return;
      employee.replaceChildren(option(tr("اختار الموظف","Choose an employee"),""),
        ...roster.map(row=>option(row.name,row.id)));
      score.replaceChildren(option(tr("اختار الدرجة","Choose a score"),""),
        ...[1,2,3,4,5].map(n=>option(String(n),String(n))));
      form.hidden=roster.length===0;
      status.textContent=roster.length?"":tr("مفيش موظفين متاحين للتقييم.","No eligible employees to rate.");
    }catch{
      if(visible(current))status.textContent=tr("تعذر تحميل الموظفين. اقفل القائمة وافتحها للمحاولة تاني.",
        "Could not load employees. Close and reopen to try again.");
    }finally{if(visible(current))lock(false);}
  }
  form.addEventListener("submit",event=>{
    event.preventDefault();
    if(!visible(version)||busy||intent)return;
    try{intent=scope.prepare({employeeId:employee.value,score:Number(score.value),feedback:feedback.value,requestId:randomId()});}
    catch{status.textContent=tr("اختار موظف ودرجة، والملاحظة لحد ١٠٠٠ حرف.","Choose an employee and score. Feedback can be up to 1,000 characters.");return;}
    value.textContent=scope.companyName+" · "+intent.person.name+" · "+intent.score+" / 5";
    note.textContent=intent.feedback??"";note.setAttribute("dir","auto");
    review.hidden=false;status.textContent="";lock(false);
  });
  confirm.addEventListener("click",async()=>{
    if(!visible(version)||busy||!intent)return;
    const ticket=++version,prepared=intent;attempted=true;lock(true);
    status.textContent=tr("جارٍ حفظ التقييم…","Saving private rating…");
    try{
      const saved=await scope.submit(prepared);
      if(!visible(ticket)||!saved)return;
      clearReview();feedback.value="";score.value="";employee.value="";
      status.textContent=tr("اتحفظ التقييم الخاص.","Private rating saved.");
    }catch{
      if(!visible(ticket))return;
      status.textContent=tr("ما قدرناش نأكد الحفظ. تقدر تعيد تأكيد نفس الطلب من غير ما يتكرر.",
        "Could not confirm the save. You can retry this exact request without making a duplicate.");
    }finally{if(visible(ticket))lock(false);}
  });
  cancel.addEventListener("click",()=>{if(!busy&&!attempted)clearReview();});
  panel.addEventListener("toggle",()=>{if(panel.open)return load();reset();});
  windowRef.addEventListener("teamhub:company-context-change",sync);
  const observer=typeof windowRef.MutationObserver==="function"?new windowRef.MutationObserver(sync):null;
  observer?.observe(section,{attributes:true,attributeFilter:["class"]});
  if(doc.body)observer?.observe(doc.body,{attributes:true,attributeFilter:["data-preview"]});
  if(doc.documentElement)observer?.observe(doc.documentElement,{attributes:true,attributeFilter:["lang"]});
  sync();
  return Object.freeze({destroy(){destroyed=true;reset();scope=null;panel.remove();observer?.disconnect();
    windowRef.removeEventListener("teamhub:company-context-change",sync);}});
}
