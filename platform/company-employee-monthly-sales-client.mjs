import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";

const MONTH=/^(?:20\d\d)-(?:0[1-9]|1[0-2])$/;
const DECIMAL=/^-?\d{1,26}(?:\.\d{1,8})?$/;
const COUNT=/^(?:0|[1-9]\d{0,18})$/;
const decimal=value=>typeof value==="string"&&DECIMAL.test(value);
export class EmployeeSalesModuleDisabled extends Error {}

export async function loadCompanyEmployeeMonthlySales({supabase,provider,employeeId,month,current=()=>true}){
  if(typeof month!=="string"||!MONTH.test(month))throw new Error("Select a valid sales month.");
  const scope=captureCompanyAttendanceScope(provider,employeeId);
  const snap=provider.getSnapshot(),active=snap.company?.active;
  if(snap.authStatus!=="authenticated"||active?.actor?.user_id!==scope.employeeId||
    active.actor.company_id!==scope.companyId||active.company?.id!==scope.companyId)
    throw new Error("Confirm an active employee workspace.");
  const still=()=>current()&&scope.isCurrent()&&provider.getSnapshot().authStatus==="authenticated";
  const checkSession=async()=>{
    const {data,error}=await supabase.auth.getSession();
    if(!still())return null;
    const s=data?.session;
    if(error||s?.user?.id!==scope.employeeId||s.user.is_anonymous===true||
      typeof s.access_token!=="string"||!s.access_token.trim())throw new Error("Confirm your employee session.");
    return s;
  };
  const before=await checkSession();
  if(!before||!still())return null;
  const month_start=month+"-01";
  const {data,error}=await supabase.rpc("get_company_employee_monthly_sales",{p_company_id:scope.companyId,p_month_start:month_start});
  if(!still()||(await checkSession())?.access_token!==before.access_token||!still())return null;
  if(error?.code==="PT403"&&error.message==="Company sales module disabled")
    throw new EmployeeSalesModuleDisabled("Company sales module disabled");
  const row=data?.[0];
  if(error||!Array.isArray(data)||data.length!==1||row?.company_id!==scope.companyId||row.employee_id!==scope.employeeId||
    row.month_start!==month_start||!decimal(row.plus_sales)||!decimal(row.triple_zero_sales)||!decimal(row.total_sales)||
    typeof row.plus_count!=="string"||!COUNT.test(row.plus_count)||typeof row.triple_zero_count!=="string"||!COUNT.test(row.triple_zero_count)||
    typeof row.target_enabled!=="boolean"||(row.target_amount!==null&&!decimal(row.target_amount))||
    (row.achievement_percentage!==null&&!decimal(row.achievement_percentage))||
    (!row.target_enabled&&(row.target_amount!==null||row.achievement_percentage!==null))||
    (row.achievement_percentage!==null&&(row.target_amount===null||Number(row.target_amount)<=0)))
    throw new Error("The monthly totals do not match this workspace.");
  // Money remains exact decimal text from PostgreSQL; never pass through a general sales row.
  const {plus_sales,triple_zero_sales,plus_count,triple_zero_count,total_sales,target_enabled,target_amount,achievement_percentage}=row;
  return Object.freeze({company_id:scope.companyId,month_start,plus_sales,triple_zero_sales,plus_count,triple_zero_count,
    total_sales,target_enabled,target_amount,achievement_percentage,isCurrent:still});
}
