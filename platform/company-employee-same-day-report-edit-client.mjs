import {checkCompanyEmployeeReportCounts} from "./company-employee-report-payload.mjs";
const ID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=value=>typeof value==="string"&&ID.test(value);
const version=value=>typeof value==="string"&&/^(?:0|[1-9]\d{0,18})$/.test(value)&&
  BigInt(value)<=9223372036854775807n;
async function invoke({supabase,scope,current,token,date,payload}){
  if(!current()||!scope.isCurrent())return null;
  if(!id(scope.companyId)||typeof token!=="string"||!token.trim()||!/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new Error("Verify the report workspace.");
  const {data,error}=await supabase.functions.invoke("company-employee-daily-report-edit",{
    headers:{Authorization:"Bearer "+token},body:{...payload,company_id:scope.companyId,report_date:date},
  });
  if(!current()||!scope.isCurrent())return null;
  if(error||data?.success!==true||data.company_id!==scope.companyId||data.report_date!==date)
    throw new Error("Could not confirm report action.");
  return data;
}
export async function loadCompanySameDayEdit(options){
  const data=await invoke({...options,payload:{action:"read"}});
  if(!data||data.report===null)return null;
  const row=data.report;
  if(!id(row?.report_id)||!id(row.campaign_id)||!version(row.revision)||
    (row.notes!==null&&(typeof row.notes!=="string"||row.notes.length>8000)))throw new Error("Invalid report version.");
  return Object.freeze({report_id:row.report_id,campaign_id:row.campaign_id,revision:row.revision,
    ...checkCompanyEmployeeReportCounts(row),notes:row.notes});
}
export async function updateCompanySameDayEdit({opened,counts,notes,...options}){
  if(!id(opened?.report_id)||!id(opened.campaign_id)||!version(opened.revision))throw new Error("Refresh the report.");
  const {total_messages,interested,no_reply,not_interested}=checkCompanyEmployeeReportCounts({...counts,with_them:opened.with_them});
  const data=await invoke({...options,payload:{action:"update",report_id:opened.report_id,campaign_id:opened.campaign_id,
    revision:opened.revision,total_messages,interested,no_reply,not_interested,notes}});
  if(!data)return null;
  const r=data.report;
  if(r?.report_id!==opened.report_id||r.campaign_id!==opened.campaign_id||!version(r.revision)||
    (BigInt(r.revision)!==BigInt(opened.revision)&&BigInt(r.revision)!==BigInt(opened.revision)+1n))
    throw new Error("Could not confirm report edit.");
  return r.report_id;
}
