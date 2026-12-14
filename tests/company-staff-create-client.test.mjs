import test from "node:test";
import assert from "node:assert/strict";
import {createCompanyStaffAccount,staffCreateDetails} from "../platform/company-staff-create-client.mjs";
const company="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",id="11111111-1111-4111-8111-111111111111";
const details={name:" Fixture ",username:" Test.User ",code:" emp100 "},password="Fixture123!";
test("staff creation previews only normalized account details, never password",()=>{
 assert.deepEqual(staffCreateDetails({...details,password}),{name:"Fixture",username:"test.user",code:"EMP100"});
 assert.equal(staffCreateDetails({...details,password:"Fixture"}),null);
 assert.equal(staffCreateDetails({...details,password:"Fixture123"+"ش".repeat(40)}),null);
});
test("account creation sends pinned company and validates exact nonsecret receipt",async()=>{
 const inputs={scope:{companyId:company,isCurrent:()=>true},current:()=>true,details,password,bearer:"fixture"};
 const data={success:true,company_id:company,username:"test.user",employee_code:"EMP100",employee_id:id,password};
 let calls=0;
 const supabase={functions:{invoke:async(name,options)=>{
   calls++;assert.equal(name,"admin-create-employee");assert.equal(options.headers.Authorization,"Bearer fixture");
   assert.deepEqual(options.body,{company_id:company,full_name:"Fixture",username:"test.user",employee_code:"EMP100",password});
   return {data};
 }}};
 assert.deepEqual(await createCompanyStaffAccount({...inputs,supabase}),{employeeId:id,code:"EMP100",username:"test.user"});
 data.company_id=id;
 await assert.rejects(createCompanyStaffAccount({...inputs,supabase}),/not confirmed/);
 assert.equal(await createCompanyStaffAccount({...inputs,supabase,current:()=>false}),null);
 assert.equal(calls,2);
});
