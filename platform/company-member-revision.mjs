// Preserve the exact database revision, including sub-millisecond precision.
const RFC3339=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
export function companyMemberRevision(value){
  return typeof value==="string"&&RFC3339.test(value)&&Number.isFinite(Date.parse(value))?value:null;
}
