// Mirrors the existing company_enabled_modules draft constraint.
const LABELS=[
  ["attendance","الحضور","Attendance"],["leaves","الإجازات","Leave"],
  ["sales","المبيعات","Sales"],["targets","التارجت","Targets"],["commissions","العمولات","Commissions"],
  ["customers","العملاء","Customers"],["reports","التقارير","Reports"],["campaigns","الحملات","Campaigns"],
  ["tasks","المهام والمذكرات","Tasks and notes"],["contracts","العقود والرواتب","Contracts and salaries"],
  ["deductions","الخصومات والمكافآت","Deductions and rewards"],["chat","المراسلات","Internal chat"],
  ["ratings","التقييم","Ratings"],
];
const KNOWN=new Set(LABELS.map(([key])=>key));
export const isWorkspaceAdmin=role=>role==="owner"||role==="admin";

export async function loadPersonalWorkspaceModules({supabase,userId,companyId,sessionToken,isCurrent}){
  const token=await sessionToken();
  if(!token||!isCurrent())return null;
  // One statement: authorization and the embedded module read share a DB snapshot.
  // Never trust the role from the previous company-list response.
  const {data,error}=await supabase.from("company_memberships")
    .select("role,companies!inner(company_enabled_modules(module_key,enabled))")
    .eq("user_id",userId).eq("company_id",companyId).eq("status","active").eq("companies.status","active")
    .in("role",["owner","admin"]).limit(2);
  if(!isCurrent()||await sessionToken()!==token||!isCurrent()||error||!Array.isArray(data)||data.length!==1||
    !isWorkspaceAdmin(data[0]?.role))return null;
  const rows=data[0]?.companies?.company_enabled_modules;
  if(!Array.isArray(rows)||rows.length>LABELS.length)return null;
  const flags=new Map();
  for(const row of rows){
    if(!row||!KNOWN.has(row.module_key)||typeof row.enabled!=="boolean"||flags.has(row.module_key))return null;
    flags.set(row.module_key,row.enabled);
  }
  return LABELS.map(([key,ar,en])=>({ar,en,enabled:flags.get(key)===true}));
}
