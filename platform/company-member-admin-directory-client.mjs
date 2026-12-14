/** Browser client for the owner/admin-only company employee roster. */
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function loadCompanyMemberAdminRoster({supabase,contextProvider}={}){
 if(typeof supabase?.functions?.invoke!=="function")throw new TypeError("A Supabase functions client is required");
 if(contextProvider?.enabled!==true||typeof contextProvider.getSnapshot!=="function")throw new Error("Company context is not enabled");
 const gate=contextProvider.getSnapshot()?.gate;
 if(gate?.allowed!==true||gate.decision!=="open_dashboard"||typeof gate.companyId!=="string"||!UUID.test(gate.companyId)||!["owner","admin"].includes(gate.role))throw new Error("An authorized active company owner/admin context is required");
 const {data,error}=await supabase.functions.invoke("company-member-admin-directory",{body:{company_id:gate.companyId}});
 if(error)throw error;
 if(data?.success!==true||data.company_id!==gate.companyId||!Array.isArray(data.employees)){
  const failure=new Error(data?.error||"Company employee roster was rejected");failure.code=data?.code||"COMPANY_MEMBER_ROSTER_REJECTED";throw failure;
 }
 return data.employees;
}
