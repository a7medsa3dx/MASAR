const legacy = Object.freeze({plus:"Plus",triple_zero:"Triple Zero"});
export const isLegacyCompanySaleRequestType = type => typeof type==="string"&&Object.hasOwn(legacy,type);
export function isCompanySaleRequestType(type,label) {
  if (isLegacyCompanySaleRequestType(type)) return label===null;
  return type===null && (label===null || (typeof label==="string" && label.trim()===label &&
    label.length>0 && [...label].length<=120 && !/[\u0000-\u001f\u007f]/.test(label)));
}
export function companySaleRequestTypeLabel(type,label,tr) {
  if (isLegacyCompanySaleRequestType(type)) return legacy[type];
  if (isCompanySaleRequestType(type,label) && label!==null) return label;
  return tr("من غير تصنيف","No category");
}
