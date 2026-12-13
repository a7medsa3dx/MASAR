const uuid=value=>typeof value==="string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/.test(value);
const stamp=/^([1-9]\d{3}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|\+00:00)(?![\s\S])/;
const date=value=>typeof value==="string"&&/^[1-9]\d{3}-\d{2}-\d{2}(?![\s\S])/.test(value)&&
  Number.isFinite(Date.parse(value+"T00:00:00Z"))&&new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
const rev=value=>typeof value==="string"&&date(stamp.exec(value)?.[1]);
const sortable=value=>{
  const [instant,fraction=""]=value.replace(/(?:Z|\+00:00)$/,"").split(".");
  return instant+"."+fraction.padEnd(6,"0");
};
const amountKey=value=>{
  const fields=/^(\d{1,12})(?:\.(\d{1,2})0*)?(?![\s\S])/.exec(String(value));
  if(!fields)return null;
  const cents=Number(fields[1])*100+Number((fields[2]??"").padEnd(2,"0"));
  return cents>0 ? cents : null;
};

export function createCompanySaleRequestReview({contextProvider,supabase,viewCurrent,enabled=()=>false,approvalEnabled=()=>false}) {
  let generation=0,reviewed=null,submitting=false;
  const clear=()=>{++generation;reviewed=null;submitting=false;};
  function scope(row) {
    if (!viewCurrent()||enabled()!==true||contextProvider?.enabled!==true||row?.status!=="pending"||
        !uuid(row.id)||!date(row.sale_date)||amountKey(row.amount)===null)return null;
    const snapshot=contextProvider.getSnapshot(),gate=snapshot?.gate;
    if(gate?.allowed!==true||gate.decision!=="open_dashboard"||!["owner","admin"].includes(gate.role)||
       !uuid(snapshot.userId)||!uuid(gate.companyId)||row.company_id!==gate.companyId)return null;
    return {actor:snapshot.userId,company_id:gate.companyId,request_id:row.id,role:gate.role};
  }
  const current=(ticket,row,pinned)=>{
    if(generation!==ticket)return false;
    const active=scope(row);
    return !!active&&Object.entries(pinned).every(([key,v])=>active[key]===v);
  };
  async function send(row,pinned,ticket,body) {
    try{
      const {data:auth,error}=await supabase.auth.getSession();
      if(!current(ticket,row,pinned))return {state:"stale"};
      if(body.action==="approve"&&approvalEnabled()!==true)return {state:"unavailable"};
      const token=auth?.session?.access_token;
      if(error||auth?.session?.user?.id!==pinned.actor||typeof token!=="string"||!token||/[\s,]/.test(token))
        return {state:"unavailable"};
      const {data,error:failure}=await supabase.functions.invoke("company-sale-request-review",{body:{
        company_id:pinned.company_id,request_id:pinned.request_id,...body
      },headers:{Authorization:`Bearer ${token}`}});
      if(!current(ticket,row,pinned))return {state:"stale"};
      if(failure?.context?.status===409)return {state:"refresh"};
      if(failure||data?.company_id!==pinned.company_id||data.request_id!==pinned.request_id||!rev(data.updated_at))
        return {state:"unconfirmed"};
      if(body.action==="reject"||body.action==="approve"){
        const status=body.action==="approve"?"recorded":"rejected";
        if(data.status!==status||sortable(data.updated_at)<=sortable(body.expected_updated_at))return {state:"unconfirmed"};
        return {state:status};
      }
      const cents=amountKey(data.amount);
      if(data.status!=="pending"||data.sale_date!==row.sale_date||typeof data.amount!=="string"||
          cents===null||cents!==amountKey(row.amount))return {state:"refresh"};
      return {state:"reviewed",updatedAt:data.updated_at,saleDate:data.sale_date,amount:data.amount};
    }catch{return {state:current(ticket,row,pinned)?"unconfirmed":"stale"};}
  }
  async function decide(action,confirmed,comment) {
    if(submitting)return {state:"busy"};
    if(action==="approve"&&approvalEnabled()!==true)return {state:"unavailable"};
    if(!reviewed||!current(generation,reviewed.row,reviewed.pinned))return {state:"refresh"};
    if(confirmed!==true||(action==="reject"&&(typeof comment!=="string"||[...comment].length>2000)))return {state:"invalid"};
    const {row,pinned,version}=reviewed,ticket=++generation;
    reviewed=null;submitting=true;
    const input={action,confirmed:true,expected_updated_at:version};
    const response=await send(row,pinned,ticket,action==="reject"?{...input,comment}:input);
    if(generation===ticket)submitting=false;
    return current(ticket,row,pinned)?response:{state:"stale"};
  }
  return Object.freeze({
    clear,
    canReview:row=>!!scope(row),
    async review(row) {
      if(submitting)return {state:"busy"};
      clear();
      const pinned=scope(row),ticket=generation;
      if(!pinned)return {state:"unavailable"};
      const response=await send(row,pinned,ticket,{action:"read"});
      if(!current(ticket,row,pinned))return {state:"stale"};
      if(response.state==="reviewed")reviewed={row,pinned,version:response.updatedAt};
      return response;
    },
    async reject(comment,confirmed) {
      return decide("reject",confirmed,comment);
    },
    async approve(confirmed) {
      return decide("approve",confirmed);
    }
  });
}

export function mountCompanySaleRequestReview({host,tr,contextProvider,supabase,viewCurrent,enabled,approvalEnabled=()=>false,onRejected,onApproved}) {
  const api=createCompanySaleRequestReview({contextProvider,supabase,viewCurrent,enabled,approvalEnabled});
  let generation=0,disposed=false,busy=false;
  const current=ticket=>ticket===generation&&!disposed&&host.isConnected&&viewCurrent()&&enabled();
  const element=(name,text)=>{const node=host.ownerDocument.createElement(name);node.textContent=text;return node;};
  const clear=()=>{++generation;busy=false;api.clear();host.replaceChildren();};
  const subscription=supabase.auth.onAuthStateChange?.(()=>{if(!disposed)clear();})?.data?.subscription;
  const message=(ar,en)=>element("p",tr(ar,en));
  const button=(ar,en)=>{const b=element("button",tr(ar,en));b.type="button";b.className="btn sec";return b;};
  return Object.freeze({
    canReview:row=>!disposed&&api.canReview(row),
    clear,
    dispose(){disposed=true;clear();subscription?.unsubscribe();},
    async open(row){
      if(disposed||busy||!api.canReview(row))return;
      const ticket=++generation;
      host.replaceChildren(message("جارٍ مراجعة الطلب…","Reviewing the request…"));
      const reviewed=await api.review(row);
      if(!current(ticket))return;
      if(reviewed.state==="busy") {
        host.replaceChildren(message("في قرار بيتحفظ دلوقتي. استنى النتيجة وحدث القائمة.","A decision is being saved. Wait for the result and refresh the list."));
        return;
      }
      if(reviewed.state!=="reviewed"){
        host.replaceChildren(message("الطلب مش مؤكد للمراجعة. حدّث القائمة وحاول تاني.","Request could not be confirmed for review. Refresh the list and try again."));
        return;
      }
      const reviewNote=message("رفض الطلب مش هيسجل بيعة أو عمولة.","Rejecting the request does not record a sale or commission.");
      const details=message(`تاريخ البيع: ${reviewed.saleDate} · المبلغ: ${reviewed.amount}`,
        `Sale date: ${reviewed.saleDate} · Amount: ${reviewed.amount}`);
      const label=element("label",tr("سبب الرفض (اختياري)","Reason for rejection (optional)"));
      const comment=element("textarea","");comment.maxLength=2000;comment.rows=2;label.append(comment);
      const confirm=button("أكد رفض الطلب","Confirm rejection"),cancel=button("إلغاء","Cancel");
      const status=element("p","");status.setAttribute("role","status");
      cancel.addEventListener("click",clear);
      confirm.addEventListener("click",async()=>{
        if(!current(ticket)||busy||!confirm.isConnected||confirm.disabled)return;
        approve.disabled=true;
        busy=true;confirm.disabled=true;cancel.disabled=true;comment.disabled=true;
        status.textContent=tr("جارٍ حفظ الرفض…","Saving rejection…");
        const outcome=await api.reject(comment.value,true);
        if(!current(ticket)||outcome.state==="stale")return;
        busy=false;
        if(outcome.state==="rejected"){
          clear();
          onRejected();
        }else if(outcome.state==="invalid"){
          confirm.disabled=false;cancel.disabled=false;comment.disabled=false;approve.disabled=false;
          status.textContent=tr("راجع سبب الرفض.","Check the rejection reason.");
        }else{
          cancel.disabled=false;
          status.textContent=tr("حفظ الرفض ما اتأكدش. راجع حالة الطلب من القائمة قبل أي محاولة.",
            "Rejection was not confirmed. Review the request status in the list before trying again.");
        }
      });
      const approve=button("اعتماد البيع","Approve sale");
      const openReview=()=>{
        if(!current(ticket))return;
        host.replaceChildren(details,reviewNote,label,confirm,cancel,status);
        if(approvalEnabled()===true)host.insertBefore(approve,status);
        comment.focus();
      };
      approve.addEventListener("click",()=>{
        if(!current(ticket)||busy||!approve.isConnected||approvalEnabled()!==true)return;
        const note=message("التأكيد هيسجّل بيعة للطلب ده في الشركة المختارة. لو النتيجة ما اتأكدتش، راجع حالة الطلب قبل ما تحاول تاني.",
          "Confirmation records this request as a sale in the selected company. If the result is unclear, check the request status before trying again.");
        const submit=button("أكد اعتماد البيع","Confirm sale approval"),back=button("رجوع للمراجعة","Back to review");
        const approvalStatus=element("p","");approvalStatus.setAttribute("role","status");
        back.addEventListener("click",()=>{if(current(ticket)&&!busy&&back.isConnected)openReview();});
        submit.addEventListener("click",async()=>{
          if(!current(ticket)||busy||!submit.isConnected||submit.disabled)return;
          if(approvalEnabled()!==true){clear();return;}
          busy=true;submit.disabled=true;back.disabled=true;
          approvalStatus.textContent=tr("جارٍ تسجيل البيع…","Recording sale…");
          const outcome=await api.approve(true);
          if(!current(ticket)||outcome.state==="stale")return;
          busy=false;
          if(outcome.state==="recorded"){
            clear();
            onApproved?.();
          }else{
            const dismiss=button("إغلاق","Close");dismiss.addEventListener("click",clear);
            back.replaceWith(dismiss);
            approvalStatus.textContent=tr("تسجيل البيع ما اتأكدش. حدّث القائمة وراجع حالة الطلب قبل أي محاولة تانية.",
              "The sale was not confirmed. Refresh the list and check the request status before trying again.");
          }
        });
        host.replaceChildren(details,note,submit,back,approvalStatus);
        back.focus();
      });
      openReview();
    }
  });
}
