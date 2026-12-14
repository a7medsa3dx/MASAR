const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function staffCreateDetails({name,username,code,password}={}){
  name=typeof name==="string"?name.trim():"";
  username=typeof username==="string"?username.trim().toLowerCase():"";
  code=typeof code==="string"?code.trim().toUpperCase():"";
  if(!name||name.length>100||!/^[a-z0-9._-]{3,30}$/.test(username)||!/^[A-Z0-9_-]{3,20}$/.test(code)||
    typeof password!=="string"||password.length<8||password.length>72||
    new TextEncoder().encode(password).length>72||!/[A-Z]/.test(password)||!/\d/.test(password))return null;
  return Object.freeze({name,username,code});
}

export async function createCompanyStaffAccount({supabase,scope,current,details,password,bearer}){
  const reviewed=staffCreateDetails({...details,password});
  if(!reviewed||!UUID.test(scope?.companyId??"")||typeof bearer!=="string"||!bearer.trim())
    throw new Error("Review employee details before creating");
  if(!current()||!scope.isCurrent())return null;
  const {data,error}=await supabase.functions.invoke("admin-create-employee",{
    headers:{Authorization:"Bearer "+bearer},body:{
      company_id:scope.companyId,full_name:reviewed.name,username:reviewed.username,
      employee_code:reviewed.code,password,
    },
  });
  if(!current()||!scope.isCurrent())return null;
  if(error||data?.success!==true||data.company_id!==scope.companyId||!UUID.test(data.employee_id??"")||
    data.username!==reviewed.username||data.employee_code!==reviewed.code)
    throw new Error("Employee creation was not confirmed; review the account before another attempt.");
  return Object.freeze({employeeId:data.employee_id,code:reviewed.code,username:reviewed.username});
}
