import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";

const PAGE_SIZE=30,MAX_PAGE=99;
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DAY=/^\d{4}-\d{2}-\d{2}$/;
const textOrNull=value=>value===null||typeof value==="string";

export async function loadCompanyEmployeeCustomers({supabase,provider,employeeId,page=0}){
  if(!Number.isInteger(page)||page<0||page>MAX_PAGE)throw new Error("Invalid customer page.");
  const scope=captureCompanyAttendanceScope(provider,employeeId);
  const snapshot=provider.getSnapshot();
  const ctx=snapshot.company?.active;
  if(snapshot.authStatus!=="authenticated"||ctx?.actor?.user_id!==scope.employeeId||
      ctx.actor.company_id!==scope.companyId||ctx.company?.id!==scope.companyId)throw new Error("Confirm an active employee workspace.");
  const offset=page*PAGE_SIZE;
  const {data,error}=await supabase.from("employee_customers")
    .select("id,company_id,employee_id,phone,whatsapp_username,report_date")
    .eq("company_id",scope.companyId).eq("employee_id",scope.employeeId)
    .order("report_date",{ascending:false}).order("id",{ascending:false}).range(offset,offset+PAGE_SIZE);
  if(!scope.isCurrent())return null;
  if(error)throw error;
  const ids=new Set();
  if(!Array.isArray(data)||data.length>PAGE_SIZE+1||data.some(row=>{
    if(row?.company_id!==scope.companyId||row.employee_id!==scope.employeeId||
        typeof row.id!=="string"||!UUID.test(row.id)||ids.has(row.id)||
        typeof row.report_date!=="string"||!DAY.test(row.report_date)||
        !textOrNull(row.phone)||!textOrNull(row.whatsapp_username))return true;
    ids.add(row.id);return false;
  }))throw new Error("Customer records do not match the employee workspace.");
  return {items:data.slice(0,PAGE_SIZE).map(({id,phone,whatsapp_username,report_date})=>({id,phone,whatsapp_username,report_date})),
    page,hasNext:data.length>PAGE_SIZE&&page<MAX_PAGE,isCurrent:scope.isCurrent};
}
