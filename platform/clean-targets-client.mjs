export async function saveCleanTarget({supabase,companyId,employeeId=null,month,amount,isCurrent}) {
  if (typeof isCurrent !== "function" || !isCurrent()) throw new Error("Workspace changed");
  if (!companyId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) throw new Error("Invalid target");
  const args={p_company_id:companyId,p_month_start:month+"-01",p_amount:amount};
  if(employeeId) args.p_employee_id=employeeId;
  const {error}=await supabase.rpc(employeeId?"clean_save_employee_target":"clean_save_company_target",args);
  if(error) throw error;
  return {isCurrent:isCurrent()};
}
