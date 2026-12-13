import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";

const PAGE_SIZE=30, MAX_PAGE=999;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?![\s\S])/i;
// Database generations may use native integer or UUID identifiers. Keep
// the returned type exact and fail closed on unsafe integers or mixed pages.
const idType=value=>typeof value==="number"&&Number.isSafeInteger(value)&&value>0?"integer":
  typeof value==="string"&&uuid.test(value)?"uuid":null;
const idKey=value=>typeof value==="string"?value.toLowerCase():value;

export async function loadCompanyCustomDepartments({supabase,contextProvider,page=0}) {
  if (!Number.isInteger(page) || page<0 || page>MAX_PAGE) throw new Error("Invalid department page.");
  const scope=captureCompanyAdminScope(contextProvider), offset=page*PAGE_SIZE;
  const {data,error}=await supabase.from("company_custom_departments")
    .select("company_id,id,title,description,active,field_count")
    .eq("company_id",scope.companyId).order("sort_order",{ascending:true})
    .order("id",{ascending:true}).range(offset,offset+PAGE_SIZE);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  const seen=new Set(), expectedType=idType(data?.[0]?.id);
  if (!Array.isArray(data) || data.length>PAGE_SIZE+1 || data.some(row=>{
    if (row?.company_id!==scope.companyId || !expectedType || idType(row.id)!==expectedType ||
        seen.has(idKey(row.id)) || typeof row.title!=="string" || !row.title.trim() ||
        (row.description!=null && typeof row.description!=="string") || typeof row.active!=="boolean" ||
        (typeof row.field_count!=="number" && (typeof row.field_count!=="string" || !/^\d+$/.test(row.field_count))) ||
        !Number.isSafeInteger(Number(row.field_count)) || Number(row.field_count)<0) return true;
    seen.add(idKey(row.id));return false;
  })) throw new Error("Invalid company department response.");
  return {companyId:scope.companyId,rows:data.slice(0,PAGE_SIZE),page,hasNext:data.length>PAGE_SIZE&&page<MAX_PAGE,isCurrent:scope.isCurrent};
}

export async function loadCompanyCustomDepartmentFields({supabase,contextProvider,companyId,sectionId,page=0}) {
  if (!idType(sectionId) ||
      !Number.isInteger(page) || page<0 || page>MAX_PAGE) throw new Error("Invalid department fields selection.");
  const scope=captureCompanyAdminScope(contextProvider);
  if (scope.companyId!==companyId) return null;
  const offset=page*PAGE_SIZE;
  const {data,error}=await supabase.from("company_custom_department_fields")
    .select("company_id,section_id,id,label,field_type,required,show_in_table")
    .eq("company_id",companyId).eq("section_id",sectionId)
    .order("sort_order",{ascending:true}).order("id",{ascending:true}).range(offset,offset+PAGE_SIZE);
  if (!scope.isCurrent()) return null;
  if (error) throw error;
  const seen=new Set(), expectedType=idType(data?.[0]?.id);
  if (!Array.isArray(data) || data.length>PAGE_SIZE+1 || data.some(row=>{
    if (row?.company_id!==companyId || idType(row.section_id)!==idType(sectionId) || idKey(row.section_id)!==idKey(sectionId) ||
        !expectedType || idType(row.id)!==expectedType || seen.has(idKey(row.id)) ||
        typeof row.label!=="string" || !row.label.trim() ||
        typeof row.field_type!=="string" || !row.field_type.trim() ||
        typeof row.required!=="boolean" || typeof row.show_in_table!=="boolean") return true;
    seen.add(idKey(row.id));return false;
  })) throw new Error("Invalid company department fields response.");
  return {rows:data.slice(0,PAGE_SIZE),page,hasNext:data.length>PAGE_SIZE&&page<MAX_PAGE,isCurrent:scope.isCurrent};
}
