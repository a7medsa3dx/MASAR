const keys=(value,names)=>value!==null&&typeof value==="object"&&!Array.isArray(value)&&
  Object.keys(value).length===names.length&&names.every(key=>Object.hasOwn(value,key));
const bounded=(value,length)=>value===null||(typeof value==="string"&&[...value].length<=length&&!value.includes("\u0000"));
const amount=value=>typeof value==="number"&&Number.isFinite(value)&&value>0&&/^[0-9]{1,10}(?:\.\d{1,2})?$/.test(String(value));
export const companyReportAppKey=value=>typeof value==="string"&&
  /^(?:[1-9][0-9]{0,19}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(value);

export function checkLinkedReportCustomers(customers,count){
  if(!Array.isArray(customers)||!Number.isInteger(count)||count<1||count>100||customers.length!==count)return null;
  const phones=new Set(),handles=new Set(),result=[];
  for(const row of customers){
    if(!keys(row,["phone","whatsapp_username","is_foreign","notes","apps"])||!bounded(row.phone,20)||
      !bounded(row.whatsapp_username,41)||!bounded(row.notes,2000)||typeof row.is_foreign!=="boolean"||
      !Array.isArray(row.apps)||row.apps.length<1||row.apps.length>16)return null;
    const phone=row.phone?.trim()||null,handle=row.whatsapp_username?.trim().replace(/^@/,"").toLowerCase()||null;
    if((!phone&&!handle)||(row.is_foreign&&(!phone||!/^\+[1-9]\d{4,14}$/.test(phone)||handle))||
       (!row.is_foreign&&phone&&!/^01[0125]\d{8}$/.test(phone))||
       (handle&&!/^[a-z0-9._]{3,40}$/.test(handle))||(phone&&phones.has(phone))||(handle&&handles.has(handle)))return null;
    if(phone)phones.add(phone);
    if(handle)handles.add(handle);
    const apps=[],seen=new Set();
    for(const app of row.apps){
      if(!keys(app,["application_type_id","amount"])||!amount(app.amount))return null;
      const rawKey=app.application_type_id;
      const key=Number.isSafeInteger(rawKey)&&rawKey>0?String(rawKey):rawKey;
      if(!companyReportAppKey(key))return null;
      const application_type_id=key.toLowerCase();
      if(seen.has(application_type_id))return null;
      seen.add(application_type_id);apps.push({application_type_id,amount:app.amount});
    }
    result.push({phone,whatsapp_username:handle?"@"+handle:null,is_foreign:row.is_foreign,notes:row.notes?.trim()||null,apps});
  }
  return result;
}
