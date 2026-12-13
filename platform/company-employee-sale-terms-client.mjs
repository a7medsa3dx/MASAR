const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function employeeTokenReader({supabase,scope,current}){
  const active=()=>current()&&scope.isCurrent();
  return async()=>{
    if(!active())return null;
    const {data,error}=await supabase.auth.getSession();
    const s=data?.session;
    if(!active())return null;
    return !error&&s?.user?.id===scope.employeeId&&s.user.is_anonymous!==true&&
      typeof s.access_token==="string"&&s.access_token.trim()?s.access_token:null;
  };
}
const labelOk=label=>typeof label==="string"&&label===label.trim()&&[...label].length>0&&[...label].length<=120;

/** Read-only preflight, not a receipt or a customer-data submission. */
export async function loadEmployeeSaleTerms({supabase,scope,applicationId,saleTypeId=null,current=()=>true}){
  const company=scope?.companyId;
  if(!UUID.test(company??"")||!UUID.test(applicationId??"")||(saleTypeId!==null&&!UUID.test(saleTypeId)))
    throw Error("Choose an approved application and category.");
  const active=()=>current()&&scope.isCurrent(),token=employeeTokenReader({supabase,scope,current});
  const before=await token();
  if(!before||!active())return null;
  const expected=applicationId.toLowerCase(),companyId=company.toLowerCase(),expectedType=saleTypeId?.toLowerCase()??null;
  const {data,error}=await supabase.functions.invoke("company-pending-sale-terms",{
    headers:{Authorization:"Bearer "+before},body:{company_id:companyId,application_id:expected,sale_type_id:expectedType},
  });
  if(!active()||await token()!==before||!active())return null;
  const {id,label}=data?.application??{};
  const type=data?.sale_type;
  if(error||data?.company_id!==companyId||id!==expected||!labelOk(label)||
    (expectedType===null?type!==null:type?.id!==expectedType||!labelOk(type.label)))throw Error("Application or category is unavailable.");
  return expectedType===null?{label}:{label,saleTypeLabel:type.label};
}


export async function loadEmployeeSaleCategories({supabase,scope,current=()=>true}){
  if(!UUID.test(scope?.companyId??""))throw Error("Choose a company.");
  const active=()=>current()&&scope.isCurrent(),token=employeeTokenReader({supabase,scope,current});
  const before=await token();
  if(!before||!active())return null;
  const companyId=scope.companyId.toLowerCase();
  const {data,error}=await supabase.rpc("read_company_employee_sale_categories",{p_company:companyId});
  if(!active()||await token()!==before||!active())return null;
  if(error||data?.company_id!==companyId||!Array.isArray(data.categories)||data.categories.length>100)
    throw Error("Company sale categories unavailable.");
  const ids=new Set();
  return data.categories.map(row=>{
    if(!UUID.test(row?.id??"")||ids.has(row.id.toLowerCase())||!labelOk(row.label))
      throw Error("Invalid company category.");
    ids.add(row.id.toLowerCase());
    return {id:row.id.toLowerCase(),label:row.label};
  });
}
