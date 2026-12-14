import {captureCompanyAdminScope} from "./company-attendance-report-client.mjs";
import {resolveTenantDashboardRoute} from "./company-dashboard-entry.mjs";

const clock=value=>{
  if(typeof value!=="string")return null;
  return /^(?:(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?|24:00(?::00(?:\.0{1,6})?)?)$/.test(value)?value.slice(0,5):null;
};
const minutes=value=>Number.isInteger(value)&&value>=0&&value<=1440?value:null;
function timezone(value){
  if(typeof value!=="string"||!/^[-+a-z0-9_/]{1,80}$/i.test(value))return null;
  try{new Intl.DateTimeFormat("en",{timeZone:value});return value;}catch{return null;}
}

export function readCompanyWorkSchedule(provider,expectedUserId){
  const scope=captureCompanyAdminScope(provider);
  const snapshot=provider.getSnapshot(),active=snapshot.company?.active;
  if(snapshot.authStatus!=="authenticated"||!expectedUserId||snapshot.userId!==expectedUserId||
    resolveTenantDashboardRoute(snapshot,expectedUserId)?.shell!=="manager"||
    active?.actor?.user_id!==expectedUserId||active.actor.company_id!==scope.companyId||
    active.actor.role!==snapshot.gate.role||active.company?.id!==scope.companyId||
    typeof active.company.name!=="string"||!active.company.name.trim()||!scope.isCurrent())return null;
  const settings=active.company_settings;
  return Object.freeze({
    company:active.company.name.trim().slice(0,120),
    start:clock(settings?.work_start),end:clock(settings?.work_end),zone:timezone(settings?.timezone),
    grace:minutes(settings?.grace_minutes),rest:minutes(settings?.break_minutes),
  });
}
