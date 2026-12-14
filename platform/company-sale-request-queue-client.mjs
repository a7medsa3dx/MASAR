import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";
import {COMPANY_SALES_MONTHS} from "./company-sales-performance-client.mjs";

const SIZE=40, MAX_PAGE=999;
const statuses=["pending","recorded","rejected"];
const isoDate=/^\d{4}-\d{2}-\d{2}$/;

export async function loadCompanySaleRequestQueue({supabase,contextProvider,month,status="pending",page=0}) {
  if (!COMPANY_SALES_MONTHS.includes(month) || !statuses.includes(status) ||
      !Number.isInteger(page) || page<0 || page>MAX_PAGE) throw new Error("Invalid sale request filters.");
  const scope=captureCompanyAdminScope(contextProvider), start=month+"-01", offset=page*SIZE;
  const [y,m]=month.split("-").map(Number);
  const end=m===12 ? (y+1)+"-01-01" : y+"-"+String(m+1).padStart(2,"0")+"-01";
  const {data,error,status:httpStatus}=await supabase.from("company_sale_request_queue")
    .select("company_id,id,sale_date,sale_type,amount,status,employee_name")
    .eq("company_id",scope.companyId).eq("status",status).gte("sale_date",start).lt("sale_date",end)
    .order("sale_date",{ascending:false}).order("id",{ascending:false}).range(offset,offset+SIZE);
  if (!scope.isCurrent()) return null;
  if (error) {
    const failure=new Error("Company sale requests could not load.",{cause:error});
    // Keep a previously authorized page only for transient transport/service errors.
    failure.retryable=httpStatus===0||httpStatus===429||(httpStatus>=500&&httpStatus<=599);
    throw failure;
  }
  const ids=new Set();
  if (!Array.isArray(data) || data.length>SIZE+1 || data.some(row=>{
    if (row?.company_id!==scope.companyId || row.id==null || ids.has(String(row.id)) || row.status!==status ||
        !isoDate.test(row.sale_date) || row.sale_date<start || row.sale_date>=end ||
        !["plus","triple_zero"].includes(row.sale_type) ||
        (row.employee_name!=null && typeof row.employee_name!=="string") ||
        (typeof row.amount!=="number" && (typeof row.amount!=="string" || !/^\d+(\.\d+)?$/.test(row.amount))) ||
        !Number.isFinite(Number(row.amount)) || Number(row.amount)<=0) return true;
    ids.add(String(row.id));return false;
  })) throw new Error("Invalid company sale request response.");
  return {rows:data.slice(0,SIZE),page,hasNext:data.length>SIZE && page<MAX_PAGE,isCurrent:scope.isCurrent};
}
