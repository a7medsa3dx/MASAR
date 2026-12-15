import test from "node:test";
import assert from "node:assert/strict";
import {projectManagerCompanyAttendance,installCompanyManagerAttendance,buildCompanyAttendanceCsv,projectManagerOpenShiftReview} from "../platform/company-manager-attendance-view.mjs";
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const at="2026-12-11T10:30:00Z";
test("attendance summary preserves recorded attendance after company suspension without inflating missing staff",()=>{
 const employees=[1,2,3,4,5,6,7].map(n=>({id:id(n),active:n<5,full_name:"Fixture "+n}));
 const rows=projectManagerCompanyAttendance({employees,records:[
  {employee_id:id(1),check_in:at,break_start:at,late_minutes:8},
  {employee_id:id(2),check_in:at,check_out:at},
  {employee_id:id(5),check_in:at},
 ],daysOff:[{employee_id:id(3)},{employee_id:id(6)}]});
 assert.deepEqual(rows.map(x=>[x.name,x.state,x.late]),[
  ["Fixture 1","on_break",8],["Fixture 2","checked_out",0],["Fixture 3","leave",0],["Fixture 4","no_record",0],
  ["Fixture 5","present",0],["Fixture 6","leave",0],
 ]);
 assert.deepEqual(rows.filter(x=>x.suspended).map(x=>x.name),["Fixture 5","Fixture 6"]);
});
test("ambiguous report rows are rejected and manager report is off by default",()=>{
 assert.throws(()=>projectManagerCompanyAttendance({employees:[],records:[{employee_id:id(1)},{employee_id:id(1)}],daysOff:[]}));
 assert.equal(installCompanyManagerAttendance({windowRef:{},provider:{enabled:true}}),null);
});

test("attendance CSV only emits fixed columns, quotes names, and handles Cairo summer time",()=>{
 const csv=buildCompanyAttendanceCsv({day:"2027-07-03",company:"  @company",labels:{present:"Present"},yes:"Yes",no:"No",
  headers:["Workspace","Date","Employee","Status","In","Out","Late","Suspended"],
  rows:[{name:'"Case, Person"\nrole',state:"present",arrival:"2027-07-03T08:15:00Z",late:0,suspended:false,privateId:"hidden"}]});
 assert.match(csv,/"'  @company","2027-07-03","""Case, Person"" role","Present","2027-07-03 11:15","","0","No"/);
 assert.doesNotMatch(csv,/hidden/);
 assert.throws(()=>buildCompanyAttendanceCsv({day:"2027-02-30"}),/Invalid/);
});

test("manager attendance CSV formats the same instant in the selected company's zone",()=>{
 const common={day:"2026-12-12",company:"Fixture",labels:{present:"Present"},yes:"Yes",no:"No",
  headers:["Workspace","Date","Employee","Status","In","Out","Late","Suspended"],
  rows:[{name:"Employee",state:"present",arrival:"2026-12-12T11:00:00Z",late:0,suspended:false}]};
 assert.match(buildCompanyAttendanceCsv({...common,timeZone:"America/Los_Angeles"}),/"Present","2026-12-12 03:00"/);
 assert.match(buildCompanyAttendanceCsv({...common,timeZone:"Pacific/Kiritimati"}),/"Present","2026-12-13 01:00"/);
 assert.throws(()=>buildCompanyAttendanceCsv({...common,timeZone:"Mars/Olympus"}),RangeError);
});

test("open shift review only projects the exact company, canonical date and consistent bounded counts",()=>{
  const company_id="00000000-0000-4000-8000-000000000010";
  const data={company_id,work_date:"2026-12-01",earlier_open:500,unresolved_open:0,
    earlier_capped:true,unresolved_capped:false,employee_id:"private"};
  assert.deepEqual(projectManagerOpenShiftReview(data,company_id),
    {workDate:"2026-12-01",earlier:500,unresolved:0,earlierCapped:true,unresolvedCapped:false});
  for(const bad of [{company_id:"other"},{work_date:"2026-02-31"},{earlier_open:501},
    {earlier_open:2},{unresolved_open:"0"},{unresolved_capped:true}])
    assert.equal(projectManagerOpenShiftReview({...data,...bad},company_id),null);
});
