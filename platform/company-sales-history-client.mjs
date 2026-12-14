import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";
import {COMPANY_SALES_MONTHS} from "./company-sales-performance-client.mjs";

const PAGE_SIZE = 50, MAX_PAGE = 1999;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export async function loadCompanySalesHistory({supabase,contextProvider,companyId,employeeId,month,page=0}) {
  if (!COMPANY_SALES_MONTHS.includes(month) || typeof employeeId !== "string" || !uuid.test(employeeId) ||
      !Number.isInteger(page) || page < 0 || page > MAX_PAGE) throw new Error("Invalid sales history filters.");
  const scope = captureCompanyAdminScope(contextProvider);
  if (companyId !== scope.companyId) return null;
  const [year, m] = month.split("-").map(Number);
  const start = month + "-01";
  const end = m === 12 ? (year+1) + "-01-01" : year + "-" + String(m+1).padStart(2,"0") + "-01";
  const offset = page * PAGE_SIZE;
  const {data,error} = await supabase.from("company_sales_history")
    .select("id,company_id,employee_id,sale_date,sale_type,amount")
    .eq("company_id",companyId).eq("employee_id",employeeId)
    .gte("sale_date",start).lt("sale_date",end)
    .order("sale_date",{ascending:false}).order("id",{ascending:false})
    .range(offset,offset+PAGE_SIZE);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  const ids = new Set();
  if (!Array.isArray(data) || data.length > PAGE_SIZE+1 || data.some(row=>{
    if (row?.company_id !== companyId || row.employee_id !== employeeId ||
        row.id == null || ids.has(String(row.id)) || !isoDate.test(row.sale_date) ||
        row.sale_date < start || row.sale_date >= end ||
        !["plus","triple_zero"].includes(row.sale_type) || row.amount == null ||
        (typeof row.amount !== "number" && (typeof row.amount !== "string" || !row.amount.trim())) ||
        !Number.isFinite(Number(row.amount))) return true;
    ids.add(String(row.id));
    return false;
  })) throw new Error("Invalid company sales history response.");
  return {rows:data.slice(0,PAGE_SIZE),page,hasNext:data.length>PAGE_SIZE && page<MAX_PAGE,isCurrent:scope.isCurrent};
}
