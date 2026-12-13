const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** Read-only preflight, not a receipt or a customer-data submission. */
export async function loadEmployeeSaleTerms({supabase,scope,applicationId,current=()=>true}){
  const company=scope?.companyId;
  if(!UUID.test(company??"")||!UUID.test(applicationId??""))throw Error("Choose an approved application.");
  const active=()=>current()&&scope.isCurrent();
  const token=async()=>{
    if(!active())return null;
    const {data,error}=await supabase.auth.getSession();
    const s=data?.session;
    if(!active())return null;
    return !error&&s?.user?.id===scope.employeeId&&s.user.is_anonymous!==true&&
      typeof s.access_token==="string"&&s.access_token.trim()?s.access_token:null;
  };
  const before=await token();
  if(!before||!active())return null;
  const expected=applicationId.toLowerCase(),companyId=company.toLowerCase();
  const {data,error}=await supabase.functions.invoke("company-pending-sale-terms",{
    headers:{Authorization:"Bearer "+before},body:{company_id:companyId,application_id:expected,sale_type_id:null},
  });
  if(!active()||await token()!==before||!active())return null;
  const {id,label}=data?.application??{};
  if(error||data?.company_id!==companyId||id!==expected||data.sale_type!==null||
    typeof label!=="string"||label!==label.trim()||![...label].length||[...label].length>120)throw Error("Application is unavailable.");
  return {label};
}
