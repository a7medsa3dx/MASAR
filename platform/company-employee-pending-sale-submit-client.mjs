const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
const isId=value=>typeof value==="string"&&UUID.test(value);
const strip=value=>value.replace(/^ +| +$/g,"")||null;
const bounded=(value,max)=>typeof value==="string"&&[...value].length<=max&&!value.includes("\u0000");
const PH=/^\+?[0-9]{7,15}(?![\s\S])/;
const WA=/^@?[\p{L}\p{N}_.-]{1,64}(?![\s\S])/u;

export function normalizeEmployeePendingSale(fields) {
  if(!fields||!bounded(fields.phone,32)||!bounded(fields.whatsapp,128)||!bounded(fields.customerName,200)||!bounded(fields.note,2000))return null;
  const phone=strip(fields.phone),whatsapp=strip(fields.whatsapp),amount=fields.amount,sale_date=fields.saleDate;
  if((!phone&&!whatsapp)||(phone&&!PH.test(phone))||(whatsapp&&!WA.test(whatsapp))||
    typeof amount!=="string"||!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?(?![\s\S])/.test(amount)||Number(amount)<=0||
    typeof sale_date!=="string"||!/^[1-9]\d{3}-\d{2}-\d{2}(?![\s\S])/.test(sale_date)||sale_date<"1900-01-01")return null;
  const day=new Date(sale_date+"T00:00:00Z");
  if(!Number.isFinite(day.valueOf())||day.toISOString().slice(0,10)!==sale_date)return null;
  return {sale_date,amount,phone,whatsapp,customer_name:strip(fields.customerName),note:strip(fields.note)};
}

// Persist only an opaque attempt ID per actor/company in this tab. Keep the
// normalized input in memory solely to prevent changing an uncertain attempt.
export function createEmployeePendingSaleSubmit({supabase,getStorage,newId,enabled=()=>false}) {
  let epoch=0;
  let previous=null;
  let busy=false;
  const clear=()=>{++epoch;previous=null;};
  function storageKey(scope) {
    if(!isId(scope?.employeeId)||!isId(scope?.companyId))return null;
    return "teamhub.pending-sale-attempt.v1:"+scope.employeeId.toLowerCase()+":"+scope.companyId.toLowerCase();
  }
  const checkedStorage=()=>{try{return getStorage();}catch{return null;}};
  const hasPending=scope=>{
    const key=storageKey(scope);
    try{return !!key&&checkedStorage()?.getItem(key)!=null;}catch{return false;}
  };
  return Object.freeze({
    clear,hasPending,
    async submit({scope,review,fields,confirmed,current=()=>false}) {
      if(busy)return {state:"busy"};
      if(enabled()!==true||!scope?.isCurrent?.()||!current()||review?.scope!==scope)return {state:"unavailable"};
      const key=storageKey(scope),values=normalizeEmployeePendingSale(fields);
      if(confirmed!==true||!key||!values||!isId(review.applicationId)||
        (review.categoryId!==null&&!isId(review.categoryId)))return {state:"invalid"};
      const company_id=scope.companyId.toLowerCase(),employee_id=scope.employeeId.toLowerCase();
      const details={company_id,application_id:review.applicationId.toLowerCase(),category_id:review.categoryId?.toLowerCase()??null,...values};
      const reference=JSON.stringify(details);
      const ticket=epoch,still=()=>epoch===ticket&&enabled()===true&&scope.isCurrent()&&current();
      busy=true;
      try{
        const auth=await supabase.auth.getSession();
        if(!still())return {state:"stale"};
        const session=auth.data?.session,token=session?.access_token;
        if(auth.error||session?.user?.id!==scope.employeeId||session.user.is_anonymous===true||
          typeof token!=="string"||!token||/[\s,]/.test(token))return {state:"unavailable"};
        const storage=checkedStorage();
        if(!storage)return {state:"storage-unavailable"};
        let submission_id;
        try{
          const saved=storage.getItem(key);
          if(saved!==null&&!isId(saved))return {state:"storage-unavailable"};
          if(saved&&previous?.key===key&&previous.id===saved&&previous.reference!==reference)return {state:"retry-original"};
          submission_id=saved??newId();
          if(!isId(submission_id))return {state:"storage-unavailable"};
          submission_id=submission_id.toLowerCase();
          storage.setItem(key,submission_id);
          if(storage.getItem(key)!==submission_id)return {state:"storage-unavailable"};
        }catch{return {state:"storage-unavailable"};}
        if(!still())return {state:"stale"};
        previous={key,id:submission_id,reference};
        const {data,error}=await supabase.functions.invoke("company-employee-pending-sale-submit",{
          body:{...details,submission_id,confirmed:true},headers:{Authorization:`Bearer ${token}`}
        });
        if(!still())return {state:"stale"};
        const after=await supabase.auth.getSession();
        if(!still()||after.error||after.data?.session?.user?.id!==scope.employeeId||
          after.data.session.user.is_anonymous===true||after.data.session.access_token!==token)return {state:"stale"};
        if(error?.context?.status===409)return {state:"review-required"};
        if(error||Object.keys(data??{}).length!==5||data?.company_id!==company_id||data.employee_id!==employee_id||
          data.submission_id!==submission_id||!isId(data.request_id)||typeof data.replayed!=="boolean")return {state:"unconfirmed"};
        try{
          if(storage.getItem(key)!==submission_id)return {state:"unconfirmed"};
          storage.removeItem(key);
          if(storage.getItem(key)!==null)return {state:"unconfirmed"};
        }catch{return {state:"unconfirmed"};}
        previous=null;
        return {state:"submitted",requestId:data.request_id,replayed:data.replayed};
      }catch{return {state:still()?"unconfirmed":"stale"};}
      finally{busy=false;}
    },
  });
}
