const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const MONTH=/^202[67]-(?:0[1-9]|1[0-2])(?![\s\S])/;
const EXACT_AMOUNT=/^(?:0|[1-9][0-9]{0,11})\.[0-9]{2}(?![\s\S])/;
const STATES=new Set(["ready","unset","closed","unavailable"]);

export function projectCompanyMonthlyTargetReview(data,companyId,month,employeeId=null){
  if(!data||!UUID.test(companyId)||!MONTH.test(month)||data.company_id!==companyId.toLowerCase()||
    data.month!==month+"-01"||data.employee_id!==employeeId||!STATES.has(data.state))return null;
  if(data.state==="ready"){
    if(typeof data.amount!=="string"||!EXACT_AMOUNT.test(data.amount)||data.amount==="0.00")return null;
  }else if(data.amount!==null)return null;
  return {state:data.state,amount:data.amount};
}

export function mountPersonalCompanyMonthlyTargetReview({root,supabase,company,locale,isCurrent,sessionToken,showEmployeeReview=false,mountSave}){
  const doc=root.ownerDocument,t=(ar,en)=>locale==="en"?en:ar;
  const panel=doc.createElement("section"),heading=doc.createElement("h3"),label=doc.createElement("label"),month=doc.createElement("input");
  const retry=doc.createElement("button"),status=doc.createElement("p"),note=doc.createElement("p");
  panel.dataset.personalCompanyTargetReview="";
  heading.textContent=t("تارجت الشركة: ","Company target: ")+company.name;
  label.textContent=t("شهر التارجت","Target month");month.type="month";month.min="2026-01";month.max="2027-12";label.append(month);
  retry.type="button";retry.textContent=t("اعرض التارجت","View target");
  note.textContent=mountSave?t("الحفظ محتاج مراجعة الرقم وتأكيدك.","Saving requires a review and your confirmation."):
    t("عرض فقط. مفيش تعديل من الشاشة دي.","Read only. This screen does not change targets.");
  status.setAttribute("role","status");
  const staffLabel=doc.createElement("label"),staff=doc.createElement("select");
  const chooseStaff=doc.createElement("button"),more=doc.createElement("button");
  staffLabel.textContent=t("الموظف","Employee");staff.setAttribute("aria-label",staffLabel.textContent);staffLabel.append(staff);
  chooseStaff.type=more.type="button";
  chooseStaff.textContent=t("اعرض الموظفين","Show employees");more.textContent=t("الموظفين التاليين","Next employees");
  const editor=doc.createElement("section");
  panel.replaceChildren(heading,label,...(showEmployeeReview?[chooseStaff,staffLabel,more]:[]),retry,note,status,...(mountSave?[editor]:[]));
  root.replaceChildren(panel);
  let closed=false,version=0,pinnedToken=null,next=null,eligible=new Set(),saveView=null,savePending=false;
  const clearSave=()=>{
    saveView?.destroy();saveView=null;savePending=false;editor.replaceChildren();
    retry.disabled=chooseStaff.disabled=more.disabled=false;
  };
  const resetPicker=()=>{
    eligible.clear();next=null;more.hidden=true;
    const option=doc.createElement("option");
    option.value="";option.textContent=t("تارجت الشركة الإجمالي","Overall company target");
    staff.replaceChildren(option);staffLabel.hidden=true;
  };
  resetPicker();
  const missing=()=>{status.textContent=t("عرض التارجت مش متاح للشركة والشهر دول.","Target review is unavailable for this company and month.");};
  const choose=()=>{status.textContent=t("اختار شهر التارجت.","Choose a target month.");};
  async function loadEmployees(after=null){
    if(!showEmployeeReview||savePending)return;
    clearSave();
    const value=month.value,ticket=++version;
    const current=()=>!closed&&isCurrent()&&version===ticket&&month.value===value;
    if(!current())return;
    resetPicker();retry.disabled=false;
    if(!MONTH.test(value)){choose();return;}
    status.textContent=t("بنحمّل الموظفين المؤهلين…","Loading eligible employees…");chooseStaff.disabled=true;
    try{
      const token=await sessionToken();if(!current())return;
      if(!token){missing();return;}
      pinnedToken=token;
      const result=await supabase.functions.invoke("company-monthly-target-review",{headers:{Authorization:"Bearer "+token},
        body:{company_id:company.id,month:value+"-01",action:"list_members",after}});
      if(!current())return;
      if(await sessionToken()!==token){if(current())missing();return;}
      if(!current())return;
      const page=result.data;
      if(result.error||page?.company_id!==company.id.toLowerCase()||page.month!==value+"-01"||page.after!==after||
        !["ready","closed","unavailable"].includes(page.state)||!Array.isArray(page.members)||page.members.length>25||
        (page.state!=="ready"&&(page.members.length||page.next_after!==null))){missing();return;}
      if(page.state==="closed"){status.textContent=t("الشهر ده مقفول.","This month is closed.");return;}
      if(page.state!=="ready"){missing();return;}
      let last=after;
      const options=[];
      for(const row of page.members){
        if(typeof row?.id!=="string"||!UUID.test(row.id)||row.id!==row.id.toLowerCase()||
          (last&&row.id<=last)||typeof row.label!=="string"||[...row.label].length>120||/[\u0000-\u001f\u007f]/.test(row.label)){
          resetPicker();missing();return;
        }
        last=row.id;
        const option=doc.createElement("option");option.value=row.id;
        // A missing or duplicate name must not be silently treated as another employee.
        const duplicate=page.members.filter(item=>item?.label===row.label).length>1;
        option.textContent=(row.label||t("موظف","Employee"))+(!row.label||duplicate?" ("+row.id.slice(-8)+")":"");
        options.push(option);
      }
      if(page.next_after!==null&&(options.length!==25||page.next_after!==last)){missing();return;}
      options.forEach(option=>{eligible.add(option.value);staff.append(option);});
      next=page.next_after;more.hidden=!next;staffLabel.hidden=!options.length;
      status.textContent=options.length?t("اختار موظف أو اعرض تارجت الشركة.","Choose an employee or view the company target."):
        t("مفيش موظفين مؤهلين في الصفحة دي.","No eligible employees on this page.");
    }catch{if(current())missing();}
    finally{if(current())chooseStaff.disabled=false;}
  }
  async function read(){
    if(savePending)return;
    clearSave();
    const value=month.value,ticket=++version;
    const employee=showEmployeeReview?staff.value||null:null;
    const current=()=>!closed&&isCurrent()&&version===ticket&&month.value===value&&(!showEmployeeReview||(staff.value||null)===employee);
    if(!current())return;
    if(employee&&!eligible.has(employee)){missing();return;}
    chooseStaff.disabled=false;
    status.textContent="";retry.disabled=false;
    if(!MONTH.test(value)){choose();return;}
    retry.disabled=true;status.textContent=t("بنحمّل التارجت…","Loading target…");
    try{
      const token=await sessionToken();
      if(!current())return;
      if(!token){missing();return;}
      pinnedToken=token;
      const result=await supabase.functions.invoke("company-monthly-target-review",{headers:{Authorization:"Bearer "+token},
        body:{company_id:company.id,month:value+"-01",...(employee?{employee_id:employee}:{})}});
      if(!current())return;
      if(await sessionToken()!==token){if(current())missing();return;}
      if(!current())return;
      const data=result.error?null:projectCompanyMonthlyTargetReview(result.data,company.id,value,employee);
      if(!data||data.state==="unavailable"){missing();return;}
      if(data.state==="closed"){status.textContent=t("الشهر ده مقفول.","This month is closed.");return;}
      if(data.state==="unset")status.textContent=t("مفيش تارجت متحدد للشهر ده.","No target set for this month.");
      else{
        status.textContent=t("التارجت الحالي: ","Current target: ");
        const amount=doc.createElement("bdi");amount.dir="ltr";amount.textContent=data.amount;status.append(amount);
      }
      if(mountSave){
        saveView=mountSave({root:editor,supabase,company,date:value+"-01",employee,
          employeeLabel:employee?staff.selectedOptions[0]?.textContent:null,baseline:data.amount,
          locale,isCurrent:current,sessionToken,pinnedToken:token,
          setPending:pending=>{
            if(!current())return;savePending=pending;
            retry.disabled=chooseStaff.disabled=more.disabled=pending;
          },
          forgetReview:()=>{if(current())status.textContent="";}});
      }
    }catch{if(current())missing();}
    finally{if(current())retry.disabled=false;}
  }
  month.oninput=()=>{++version;clearSave();retry.disabled=chooseStaff.disabled=false;resetPicker();choose();};
  staff.onchange=()=>{++version;clearSave();retry.disabled=chooseStaff.disabled=false;
    status.textContent=t("اضغط «اعرض التارجت».","Select View target.");};
  chooseStaff.onclick=()=>void loadEmployees();
  more.onclick=()=>{if(next)void loadEmployees(next);};
  retry.onclick=()=>void read();
  choose();
  const subscription=supabase.auth.onAuthStateChange?.((event,session)=>{
    if(closed||!isCurrent()||event==="INITIAL_SESSION")return;
    if(event==="SIGNED_OUT"||event==="USER_UPDATED"||(pinnedToken&&session?.access_token!==pinnedToken)){
      pinnedToken=null;++version;clearSave();retry.disabled=chooseStaff.disabled=false;resetPicker();missing();
    }
  });
  return {destroy(){closed=true;++version;clearSave();subscription?.data?.subscription?.unsubscribe();panel.remove();}};
}
