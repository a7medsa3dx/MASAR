import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=value=>typeof value==="string"&&UUID.test(value);

/** Authoring currently uses the trusted owner/admin roster, not a global search. */
export function createCompanyPrivateRatingAuthor({provider,supabase}){
  const admin=captureCompanyAdminScope(provider),snap=provider.getSnapshot(),active=snap.company?.active;
  const actor=snap.userId,companyId=admin.companyId;
  if(snap.authStatus!=="authenticated"||active?.actor?.user_id!==actor||active.actor.company_id!==companyId||
    active.company?.id!==companyId||typeof active.company.name!=="string"||!active.company.name.trim()){
    throw new Error("Verify the selected company before authoring ratings.");
  }
  const choices=new Map(),intents=new WeakSet();
  async function invoke(name,body){
    const check=async()=>{
      if(!admin.isCurrent())return null;
      const {data,error}=await supabase.auth.getSession();
      if(!admin.isCurrent())return null;
      const s=data?.session;
      if(error||s?.user?.id!==actor||typeof s.access_token!=="string"||!s.access_token){
        throw new Error("Rating account changed.");
      }
      return s.access_token;
    };
    const token=await check();
    if(!token)return null;
    const {data,error}=await supabase.functions.invoke(name,{headers:{Authorization:"Bearer "+token},body});
    if(!await check())return null;
    if(error)throw error;
    return data;
  }
  return Object.freeze({
    companyId,companyName:active.company.name,isCurrent:admin.isCurrent,
    async listTargets(){
      choices.clear();
      const data=await invoke("company-member-admin-directory",{company_id:companyId});
      if(!admin.isCurrent())return null;
      if(data?.success!==true||data.company_id!==companyId||!Array.isArray(data.employees)){
        throw new Error("Company roster unavailable.");
      }
      const seen=new Set();
      for(const row of data.employees){
        if(!id(row?.id)||typeof row.active!=="boolean"||seen.has(row.id))throw new Error("Invalid company roster.");
        seen.add(row.id);
      }
      for(const row of data.employees){
        if(row.active!==true||row.id===actor)continue;
        const name=[row.full_name,row.username,row.employee_code].find(v=>typeof v==="string"&&v.trim());
        if(name)choices.set(row.id,Object.freeze({id:row.id,name:name.trim().slice(0,120)}));
      }
      return Object.freeze([...choices.values()]);
    },
    prepare({employeeId,score,feedback,requestId}){
      const person=choices.get(employeeId);
      const normalized=typeof feedback==="string"?feedback.trim():"";
      if(!admin.isCurrent()||!person||!id(requestId)||!Number.isInteger(score)||score<1||score>5||
        [...normalized].length>1000||normalized.includes("\u0000"))throw new Error("Invalid employee rating.");
      const intent=Object.freeze({person,score,feedback:normalized||null,requestId});
      intents.add(intent);return intent;
    },
    async submit(intent){
      if(!intents.has(intent)||choices.get(intent.person.id)!==intent.person)throw new Error("Review the exact rating before saving.");
      const data=await invoke("company-employee-ratings",{action:"create",company_id:companyId,employee_id:intent.person.id,
        score:intent.score,feedback:intent.feedback,request_id:intent.requestId});
      if(!admin.isCurrent())return null;
      const rating=data?.rating;
      if(data?.success!==true||!id(rating?.id)||rating.company_id!==companyId||rating.employee_id!==intent.person.id||
        rating.score!==intent.score||rating.feedback!==intent.feedback)throw new Error("Could not confirm the private rating.");
      return rating.id;
    },
  });
}
