import {captureCompanyAttendanceScope} from "./company-attendance-client.mjs";
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function captureReceivedRatingScope(provider,employeeId){
  const scope=captureCompanyAttendanceScope(provider,employeeId);
  const current=provider.getSnapshot(),active=current.company?.active;
  if(current.authStatus!=="authenticated"||active?.actor?.user_id!==scope.employeeId||
    active.actor.company_id!==scope.companyId||active.company?.id!==scope.companyId||
    typeof active.company.name!=="string"||!active.company.name.trim())throw new Error("Verify the selected employee workspace.");
  return Object.freeze({...scope,companyName:active.company.name});
}
async function verifiedRatingToken(supabase,scope,isCurrent=scope.isCurrent){
  if(!isCurrent())return null;
  const {data,error}=await supabase.auth.getSession();
  const session=data?.session;
  if(!isCurrent())return null;
  if(error||session?.user?.id!==scope.employeeId||typeof session.access_token!=="string"||!session.access_token)
    throw new Error("Employee rating session was not verified.");
  return session.access_token;
}

export async function updateOwnRatingBadge({supabase,scope,action,ratingId,isCurrent=()=>true}){
  const stillCurrent=()=>scope.isCurrent()&&isCurrent();
  const share=action==="share_badge";
  if(share?typeof ratingId!=="string"||!UUID.test(ratingId):action!=="revoke_badge"||ratingId!==undefined)
    throw new Error("Invalid badge selection.");
  const token=await verifiedRatingToken(supabase,scope,stillCurrent);
  if(!token||!stillCurrent())return null;
  const {data,error}=await supabase.functions.invoke("company-employee-ratings",{
    headers:{Authorization:"Bearer "+token},
    body:share?{action,company_id:scope.companyId,rating_id:ratingId}:{action},
  });
  if(!await verifiedRatingToken(supabase,scope,stillCurrent))return null;
  if(error)throw error;
  const key=share?"shared":"revoked";
  if(!data||Object.keys(data).length!==1||data[key]!==true)throw new Error("Badge change was not confirmed.");
  return true;
}

export async function loadReceivedCompanyRatings({supabase,scope,page=0}){
  if(!Number.isInteger(page)||page<0||page>99)throw new Error("Invalid rating page.");
  const token=await verifiedRatingToken(supabase,scope);
  if(!token)return null;
  const {data,error}=await supabase.functions.invoke("company-employee-ratings",{
    headers:{Authorization:"Bearer "+token},
    body:{action:"list",company_id:scope.companyId,page},
  });
  if(!await verifiedRatingToken(supabase,scope))return null;
  if(error)throw error;
  if(data?.success!==true||data.company_id!==scope.companyId||data.page!==page||
    typeof data.has_next!=="boolean"||!Array.isArray(data.ratings)||data.ratings.length>20||
    (data.has_next&&(page>=99||data.ratings.length<20)))throw new Error("Invalid rating response.");
  const seen=new Set();
  if(data.ratings.some(row=>{
    if(row?.company_id!==scope.companyId||row.employee_id!==scope.employeeId||row.relationship!=="received"||
      typeof row.id!=="string"||!UUID.test(row.id)||seen.has(row.id)||!Number.isInteger(row.score)||row.score<1||row.score>5||
      (row.feedback!==null&&(typeof row.feedback!=="string"||[...row.feedback].length>1000))||
      typeof row.created_at!=="string"||!Number.isFinite(Date.parse(row.created_at)))return true;
    seen.add(row.id);return false;
  }))throw new Error("Rating rows do not match the employee workspace.");
  return {page,hasNext:data.has_next,items:data.ratings.map(({id,score,feedback,created_at})=>({id,score,feedback,created_at}))};
}
