import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";
import {COMPANY_SALES_MONTHS} from "./company-sales-performance-client.mjs";

const PAGE_SIZE = 40, MAX_PAGE = 499;
const integer = v => (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v))) &&
  Number.isSafeInteger(Number(v)) && Number(v) >= 0;
const amount = v => (typeof v === "number" || (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v))) && Number.isFinite(Number(v));

export async function loadCompanyCustomerCatalog({supabase,contextProvider,page=0}) {
  if (!Number.isInteger(page) || page<0 || page>MAX_PAGE) throw new Error("Invalid customer overview page.");
  const scope = captureCompanyAdminScope(contextProvider);
  const offset = page*PAGE_SIZE;
  const {data,error} = await supabase.from("company_customer_catalog_metrics")
    .select("company_id,application_type_id,app_name,customers_count,application_rows_count,registered_amount")
    .eq("company_id",scope.companyId).order("app_name").order("application_type_id").range(offset,offset+PAGE_SIZE);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  const types=new Set();
  if (!Array.isArray(data) || data.length>PAGE_SIZE+1 || data.some(row=>{
    if (row?.company_id!==scope.companyId || row.application_type_id==null ||
        types.has(String(row.application_type_id)) || typeof row.app_name!=="string" ||
        !integer(row.customers_count) || !integer(row.application_rows_count) ||
        Number(row.customers_count)>Number(row.application_rows_count) || !amount(row.registered_amount)) return true;
    types.add(String(row.application_type_id));return false;
  })) throw new Error("Invalid company customer overview response.");
  return {items:data.slice(0,PAGE_SIZE),page,hasNext:data.length>PAGE_SIZE && page<MAX_PAGE,isCurrent:scope.isCurrent};
}

const MAX_EXECUTION_APPS=200;
const validExecutionApp=name=>name===null||(typeof name==="string" && !!name.trim() && name===name.trim() && name.length<=160);

export async function loadCompanyCustomerExecutionApps({supabase,contextProvider,month}) {
  if (!COMPANY_SALES_MONTHS.includes(month)) throw new Error("Invalid executions filter.");
  const scope=captureCompanyAdminScope(contextProvider), first=month+"-01";
  const {data,error}=await supabase.from("company_customer_execution_metrics")
    .select("company_id,month_start,app_name")
    .eq("company_id",scope.companyId).eq("month_start",first)
    .order("app_name",{nullsFirst:false}).limit(MAX_EXECUTION_APPS+1);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  if (!Array.isArray(data)||data.length>MAX_EXECUTION_APPS+1) throw new Error("Invalid execution apps response.");
  const seen=new Set();
  for(const row of data){
    if(row?.company_id!==scope.companyId||row.month_start!==first||
        !validExecutionApp(row.app_name)||seen.has(row.app_name)) throw new Error("Invalid execution apps response.");
    seen.add(row.app_name);
  }
  // Never present a partial list as the complete set of available filters.
  return {apps:data.length>MAX_EXECUTION_APPS?[]:[...seen],isCurrent:scope.isCurrent};
}

export async function loadCompanyCustomerExecutions({supabase,contextProvider,month,page=0,app=undefined}) {
  if (!COMPANY_SALES_MONTHS.includes(month) || (app!==undefined&&!validExecutionApp(app)) || !Number.isInteger(page) || page<0 || page>MAX_PAGE) {
    throw new Error("Invalid executions filter.");
  }
  const scope=captureCompanyAdminScope(contextProvider), first=month+"-01", offset=page*PAGE_SIZE;
  let query= supabase.from("company_customer_execution_metrics")
    .select("company_id,month_start,app_name,execution_count,executed_amount")
    .eq("company_id",scope.companyId).eq("month_start",first);
  if(app!==undefined) query=app===null?query.is("app_name",null):query.eq("app_name",app);
  const {data,error}=await query.order("app_name",{nullsFirst:false}).range(offset,offset+PAGE_SIZE);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  const apps=new Set();
  if (!Array.isArray(data) || data.length>PAGE_SIZE+1 || data.some(row=>{
    if (row?.company_id!==scope.companyId || row.month_start!==first ||
        !validExecutionApp(row.app_name) || (app!==undefined && row.app_name!==app) ||
        apps.has(row.app_name) || !integer(row.execution_count) || Number(row.execution_count)<1 ||
        !amount(row.executed_amount) || Number(row.executed_amount)<=0) return true;
    apps.add(row.app_name);return false;
  })) throw new Error("Invalid company customer execution response.");
  return {items:data.slice(0,PAGE_SIZE),page,hasNext:data.length>PAGE_SIZE && page<MAX_PAGE,isCurrent:scope.isCurrent};
}
