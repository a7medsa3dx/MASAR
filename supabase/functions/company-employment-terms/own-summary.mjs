// The existing full read includes drafts and signature links. The employee
// summary is intentionally separate and never loads those resources.
export async function readOwnPublishedEmploymentSummary({admin,actor,requestedCompanyId,employeeId,stillAuthorized}){
  if(actor?.role!=="member"||!requestedCompanyId||actor.companyId!==requestedCompanyId||
      actor.userId!==employeeId||actor.accountStatus!=="active"||actor.membershipStatus!=="active") {
    return {status:403,body:{code:"EMPLOYMENT_SUMMARY_ACCESS_DENIED"}};
  }
  const {data,error}=await admin.from("employee_employment_terms")
    .select("company_id,employee_id,status,job_title,effective_from,work_start,work_end,break_minutes")
    .eq("company_id",actor.companyId).eq("employee_id",actor.userId).eq("status","published")
    .order("version_number",{ascending:false}).order("id").limit(1).maybeSingle();
  if(error||data&&(data.company_id!==actor.companyId||data.employee_id!==actor.userId||data.status!=="published")){
    return {status:500,body:{code:"EMPLOYMENT_SUMMARY_UNAVAILABLE"}};
  }
  if(!await stillAuthorized())return {status:403,body:{code:"EMPLOYMENT_SUMMARY_ACCESS_DENIED"}};
  const fields=data&&{status:"published",job_title:data.job_title??null,effective_from:data.effective_from??null,
    work_start:data.work_start??null,work_end:data.work_end??null,break_minutes:data.break_minutes??null};
  return {status:200,body:{success:true,company_id:actor.companyId,employee_id:actor.userId,summary:fields??null}};
}
