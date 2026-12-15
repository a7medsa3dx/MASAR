// Optional local browser smoke: all app and backend traffic stays on loopback.
// Supply locally installed Playwright and the Supabase SDK's browser UMD.
import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {createServer} from "node:http";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {extname,join} from "node:path";
import {pathToFileURL} from "node:url";
import {buildStagingPreview} from "./build-staging-preview.mjs";

const {chromium,webkit,devices}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE??"node_modules/playwright-core/index.mjs").href);
const deviceMode=process.env.TEAMHUB_TEST_DEVICE_PROFILE??"";
const deviceLocale=process.env.TEAMHUB_TEST_DEVICE_LOCALE??"en";
if(!["","android","iphone","desktop"].includes(deviceMode)||!["en","ar"].includes(deviceLocale))
  throw new Error("Unknown synthetic device profile or locale");
const sdk=await readFile(process.env.TEAMHUB_BROWSER_SUPABASE_SDK??"node_modules/@supabase/supabase-js/dist/umd/supabase.js");
const root=await mkdtemp(join(tmpdir(),"teamhub-browser-employee-report-"));
const artifact=join(root,"preview");
const servers=[];
const start=async handler=>{
  const server=createServer(handler);
  servers.push(server);
  await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  return "http://127.0.0.1:"+server.address().port;
};
const staticPreview=async(req,res)=>{
  const pathname=new URL(req.url,"http://127.0.0.1").pathname;
  const name=["/invite","/platform-registry"].includes(pathname)?"index.html":pathname.slice(1)||"index.html";
  if(!/^(?:platform\/)?[a-zA-Z0-9_.-]+$/.test(name)){res.writeHead(404).end();return;}
  try{
    let file=await readFile(join(artifact,name));
    if(name==="index.html"&&!deviceMode){
      const marker="const teamHubCompanyContextEnabled = false;";
      const html=file.toString("utf8");
      if(html.split(marker).length!==2)throw new Error("Company bootstrap test anchor missing");
      // Enable only in this temporary, loopback-served browser fixture.
      file=html.replace(marker,
        (campaignArchiveFixture?"window.TEAMHUB_COMPANY_CAMPAIGN_ARCHIVE_UI_ENABLED = true; ":"")+(scheduleEditorFixture?"window.TEAMHUB_COMPANY_WORK_SCHEDULE_EDITOR_ENABLED = true; ":"")+"window.TEAMHUB_COMPANY_OFFSITE_ATTENDANCE_ENABLED = true; window.TEAMHUB_EMPLOYEE_REPORT_COMPANY_SELECTOR_ENABLED = true; window.TEAMHUB_EMPLOYEE_COMPANY_CUSTOMERS_ENABLED = true; window.TEAMHUB_EMPLOYEE_PENDING_ASSIGNMENTS_ENABLED = true; window.TEAMHUB_PRIVATE_EMPLOYEE_RATINGS_ENABLED = true; "+(attendanceWorkDateFixture?"window.TEAMHUB_COMPANY_ATTENDANCE_WORK_DATE_ENABLED = true; ":"")+(platformRegistryFixture?"window.TEAMHUB_PLATFORM_REGISTRY_ENABLED = true; ":"")+(leadDashboardFixture?"window.TEAMHUB_COMPANY_TEAM_LEADER_DASHBOARD_ENABLED = true; ":"")+(leadAttendanceFixture?"window.TEAMHUB_COMPANY_TEAM_LEADER_ATTENDANCE_ENABLED = true; ":"")+(notebookFixture?"window.TEAMHUB_EMPLOYEE_COMPANY_NOTEBOOK_ENABLED = true; ":"")+(privateNoteFixture?"window.TEAMHUB_EMPLOYEE_PRIVATE_NOTE_CREATE_ENABLED = true; ":"")+(firstInviteFixture?"window.TEAMHUB_FIRST_COMPANY_INVITE_SIGNIN_ENABLED = true; ":"")+(inviteLinkFixture?"window.TEAMHUB_COMPANY_INVITE_LINKS_ENABLED = true; ":"")+(saleAppsFixture?"window.TEAMHUB_EMPLOYEE_SALE_APPLICATION_CATALOG_ENABLED = true; ":"")+(saleTermsFixture?"window.TEAMHUB_EMPLOYEE_SALE_TERMS_PREVIEW_ENABLED = true; ":"")+(saleCategoryFixture?"window.TEAMHUB_EMPLOYEE_SALE_CATEGORIES_ENABLED = true; ":"")+(employeeSalesFixture?"window.TEAMHUB_COMPANY_EMPLOYEE_MONTHLY_SALES_ENABLED = true; ":"")+(assignmentReplyFixture?"window.TEAMHUB_COMPANY_EMPLOYEE_ASSIGNMENT_RESPONSE_ENABLED = true; ":"")+(directCustomerFixture?"window.TEAMHUB_COMPANY_EMPLOYEE_DIRECT_CUSTOMER_ENABLED = true; ":"")+(editReportFixture?"window.TEAMHUB_COMPANY_EMPLOYEE_SAME_DAY_EDIT_ENABLED = true; ":"")+(linkedReportFixture?"window.TEAMHUB_COMPANY_EMPLOYEE_LINKED_REPORT_ENABLED = true; ":"")+(initialReportFixture?"window.TEAMHUB_COMPANY_EMPLOYEE_INITIAL_REPORT_ENABLED = true; ":"")+(badgeFixture?"window.TEAMHUB_EMPLOYEE_RATING_BADGE_PUBLICATION_ENABLED = true; ":"")+(leaveRequestFixture?"window.TEAMHUB_EMPLOYEE_LEAVE_REQUESTS_ENABLED = true; ":"")+marker.replace("false","true"));
    }
    const mime={".mjs":"text/javascript",".html":"text/html; charset=utf-8",".png":"image/png",".ico":"image/x-icon"};
    res.writeHead(200,{"Content-Type":mime[extname(name)]??"application/octet-stream","Cache-Control":"no-store"}).end(file);
  }catch{res.writeHead(404).end();}
};
const campaignArchiveFixture=process.env.TEAMHUB_TEST_CAMPAIGN_ARCHIVE==="1";
const archiveFixtureCalls=[],campaignArchiveState=new Map();
const fixtureArchiveStamp="2026-11-29T10:00:00.123456Z";
const scheduleEditorFixture=process.env.TEAMHUB_TEST_SCHEDULE_EDITOR==="1";
const scheduleEditorCalls=[];
const attendanceWorkDateFixture=process.env.TEAMHUB_TEST_ATTENDANCE_WORK_DATE==="1";
const fixtureAttendanceDay=(companyId)=>attendanceWorkDateFixture ? (companyId===companies[0].id?"2031-01-01":"2031-01-02") : cairoDay;
const platformRegistryFixture=process.env.TEAMHUB_TEST_PLATFORM_REGISTRY==="1";
const leadAttendanceFixture=process.env.TEAMHUB_TEST_TEAM_LEADER_ATTENDANCE==="1";
const attendanceLeadCalls=[];let holdLeaderCounts=false,releaseLeaderCounts,leaderCountsHeld;
const leadDashboardFixture=process.env.TEAMHUB_TEST_TEAM_LEADER_DASHBOARD==="1";
const notebookFixture=process.env.TEAMHUB_TEST_EMPLOYEE_NOTEBOOK==="1";
const privateNoteFixture=notebookFixture&&process.env.TEAMHUB_TEST_EMPLOYEE_PRIVATE_NOTE==="1";
const privateNoteCalls=[],privateNoteStore=new Map();
const firstInviteFixture=process.env.TEAMHUB_TEST_EMPLOYEE_FIRST_INVITE==="1";
const inviteLinkFixture=firstInviteFixture||process.env.TEAMHUB_TEST_EMPLOYEE_INVITE_LINK==="1";
const saleTermsFixture=process.env.TEAMHUB_TEST_EMPLOYEE_SALE_TERMS==="1";
const appId=index=>saleTermsFixture?"12345678-0000-4000-8000-00000000000"+(index+1):["12","35"][index];
const saleCategoryFixture=process.env.TEAMHUB_TEST_EMPLOYEE_SALE_CATEGORIES==="1";
const categoryId=index=>"22345678-0000-4000-8000-00000000000"+(index+1);
const termCalls=[];let denyTerms=false;
const saleAppsFixture=process.env.TEAMHUB_TEST_EMPLOYEE_SALE_APPLICATIONS==="1";
const employeeSalesFixture=process.env.TEAMHUB_TEST_EMPLOYEE_MONTHLY_SALES==="1";
const assignmentReplyFixture=process.env.TEAMHUB_TEST_EMPLOYEE_ASSIGNMENT_RESPONSE==="1";
const directCustomerFixture=process.env.TEAMHUB_TEST_EMPLOYEE_DIRECT_CUSTOMER==="1";
const leaveRequestFixture=process.env.TEAMHUB_TEST_EMPLOYEE_LEAVE_REQUESTS==="1";
const editReportFixture=process.env.TEAMHUB_TEST_EMPLOYEE_REPORT_EDIT==="1";
const linkedReportFixture=editReportFixture||process.env.TEAMHUB_TEST_EMPLOYEE_LINKED_REPORT==="1";
const initialReportFixture=linkedReportFixture||process.env.TEAMHUB_TEST_EMPLOYEE_INITIAL_REPORT==="1";
const badgeFixture=process.env.TEAMHUB_TEST_RATING_BADGE_PUBLICATION==="1";
const employee="00000000-0000-4000-8000-000000000001";
const companies=[
  {id:"00000000-0000-4000-8000-000000000011",name:"Fixture North",role:"member",employee_code:"NORTH001",job_title:"North account specialist"},
  {id:"00000000-0000-4000-8000-000000000022",name:"Fixture South",role:"member",employee_code:"SOUTH001",job_title:null},
];
const campaigns=companies.map((_,i)=>"00000000-0000-4000-8000-0000000002"+String(i+1).padStart(2,"0"));
const firstReportId="00000000-0000-4000-8000-000000000042";
const reportEditCalls=[];let reportRevision=0,forceEditConflict=true;
const reportModules=new Map(),reportModuleReads=[],reportCatalogReads=[];let holdReportModule=false,releaseReportModule=()=>{},onReportModuleHeld=()=>{};
const firstReportCalls=[];let firstReportMode=false,submittedFirstReport=null,reportUnconfirmed=linkedReportFixture;
const profile={id:employee,full_name:"Synthetic employee",username:"fixture",employee_code:"TEST001",
  role:"owner",job_title:"Test only",active:true,avatar_url:null};
const user={id:employee,aud:"authenticated",role:"authenticated",email:"fixture@example.invalid",app_metadata:{},
  user_metadata:{el_lithy_locale:deviceMode?deviceLocale:"en"},created_at:"2026-01-01T00:00:00Z"};
const b64=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
const now=Math.floor(Date.now()/1000),parts=b64({alg:"HS256",typ:"JWT"})+"."+b64({sub:employee,
  aud:"authenticated",role:"authenticated",iat:now,exp:now+3600});
const token=parts+"."+createHmac("sha256","local-fixture-signature-only").update(parts).digest("base64url");
const firstUser={...user,email:"first-fixture@example.invalid",email_confirmed_at:"2026-01-01T00:00:00Z"};
const firstParts=b64({alg:"HS256",typ:"JWT"})+"."+b64({sub:employee,aud:"authenticated",role:"authenticated",
  aal:"aal1",iat:now,exp:now+3600,amr:[{method:"password",timestamp:now}]});
const temporaryToken=firstParts+"."+createHmac("sha256","fixture-temporary-only").update(firstParts).digest("base64url");
const firstInviteToken="dd".repeat(32);
let tempLoginCount=0,tempLogoutCount=0,tempNeedsMfa=false;
const portalAccounts=["owner","member","platform"].map((kind,i)=>{
  const portalUser={...user,id:"00000000-0000-4000-8000-00000000007"+i,email:`${kind}@registry.example.invalid`,
    email_confirmed_at:"2026-01-01T00:00:00Z",user_metadata:{platformRole:"super_admin"}};
  const material=b64({alg:"HS256",typ:"JWT"})+"."+b64({sub:portalUser.id,aud:"authenticated",role:"authenticated",
    aal:"aal1",iat:now,exp:now+3600,amr:[{method:"password",timestamp:now}]});
  return {kind,user:portalUser,token:material+"."+createHmac("sha256","synthetic-registry-session").update(material).digest("base64url")};
});
const portalByToken=token=>portalAccounts.find(account=>"Bearer "+account.token===token);
const portalCalls=[];
let portalRevoked=false,portalMfa=false;
const firstRequests=[];
const employeeLogoutScopes=[];let failEmployeeLogout=false;
const fixtureMetadataWrites=[];

let offsiteFixture=false;
const priorShiftFixture=new Set();
let holdPriorNorth=false,releasePriorNorth=()=>{},onPriorNorthHeld=()=>{};
const offsiteRecords=new Map();
let attendanceMode="normal",releaseAttendance=()=>{},onAttendanceHeld=()=>{};
const attendanceWrites=[],attendanceReads=[],leaveCalls=[],submitLeaveCalls=[],recordedLeave=new Map();
let heldLeaveHistory=null,releaseLeaveHistory=()=>{};
let holdLeave=false,releaseLeave=()=>{},onLeaveHeld=()=>{};
const cairoDay=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const later=days=>new Date(Date.parse(cairoDay+"T12:00:00Z")+days*86400000).toISOString().slice(0,10);
const northLeave=later(1),southLeave=later(2),lateLeave=later(3);
let loginBlocked=false,contextDenied=false,contextUnavailable=false,northRole="member",southTitle=null,staffScenario=false;
const staffCalls=[],managerReportCalls=[],staffInviteCalls=[],managerTeamReads=[],managerTeamCreates=[];
const deptReads=[];
let holdDeptFields=false,releaseDeptFields=()=>{},onDeptFieldsHeld=()=>{};
const numericDepartmentFixture=process.env.TEAMHUB_TEST_NUMERIC_DEPARTMENTS==="1";
const deptId=n=>numericDepartmentFixture?500+n:"00000000-0000-4000-8000-"+String(500+n).padStart(12,"0");
const managerTeamId="00000000-0000-4000-8000-000000000061",newManagerTeams=[];
let holdManagerDetail=false,releaseManagerDetail=()=>{};
const monthlyManagerCalls=[],managerPortfolioCalls=[],managerLeaveCalls=[];
const approvalFixtureId="00000000-0000-4000-8000-000000000062",approvalLeaveDay=cairoDay,managerLeaveDecisions=[];
let approvalUnconfirmed=true,managerLeaveApproved=false;
let failManagerLeave=false,holdManagerLeave=false,releaseManagerLeave=()=>{},onManagerLeaveHeld=()=>{};
let holdManagerMonth=false,releaseManagerMonth=()=>{},onManagerMonthHeld=()=>{};
const monthFixture="2026-10",newerMonthFixture="2026-11";
const managerReportIds=["00000000-0000-4000-8000-000000000091","00000000-0000-4000-8000-000000000092"];
const outsideStaffCompany={id:"00000000-0000-4000-8000-000000000033",role:"member",name:"Employee only fixture"};
let holdStaffSwitch=false,denyStaffSwitch=false,releaseStaffSwitch=()=>{};
const unscopedStartup=[], managerSalesReads=[], pendingInviteReads=[];
let holdPendingInvites=false, releasePendingInvites=()=>{}, onPendingInvitesHeld=()=>{};
const staffInviteId=(company,page,i)=>"00000000-0000-4000-8000-"+String((company===companies[0].id?1000:2000)+page*25+i).padStart(12,"0");
const pendingRevocations=[], revokedPending=new Set();
let loseRevokeReceipt=false;
let browser,holdNorth=false,releaseNorth=()=>{},onNorthHeld=()=>{};
const directCalls=[],directRows=new Map();
let directMode="unconfirmed",holdDirect=false,releaseDirect=()=>{},onDirectHeld=()=>{};
const assignmentReplies=[],resolvedAssignments=new Set();
let assignmentMode="normal",holdAssignmentReply=false,releaseAssignmentReply=()=>{},onAssignmentReplyHeld=()=>{};
const pendingFor=company=>{
  const rows=[{id:company.id,whatsapp_username:company.name+" assignment"}];
  if(assignmentReplyFixture)for(let n=1;n<=3;n++)rows.push({
    id:company.id.slice(0,-1)+(n+5),whatsapp_username:company.name+" assignment "+n,
  });
  return rows.map(row=>({...row,company_id:company.id,assigned_to:employee,phone:null,assigned_at:"2026-12-11T10:00:00Z"}));
};
const employeeSalesCalls=[],notebookReads=[],leadCalls=[],leadOtherReads=[];
const leadTeams=["00000000-0000-4000-8000-000000000091","00000000-0000-4000-8000-000000000092","00000000-0000-4000-8000-000000000093"];
const leadNames=["Fixture North one","Fixture North two","Fixture South only"];
let leadScenario=false,leadRevoked=false,holdLead=false,releaseLead=()=>{},onLeadHeld=()=>{};
let holdNote=false,releaseNote=()=>{},onNoteHeld=()=>{};
let holdSales=false,releaseSales=()=>{},onSalesHeld=()=>{};
const saleAppReads=[];
let holdSaleApps=false, releaseSaleApps=()=>{}, onSaleAppsHeld=()=>{}, saleAppsEmpty=false, saleAppsMismatch=false;
let inviteScenario=false,inviteAccepted=false;
const fixtureInvite="bb".repeat(32),expiredInvite="cc".repeat(32),inviteRequests=[];
const intercepted=[],contextCalls=[],reportCalls=[],customerCalls=[],assignmentCalls=[],ratingCalls=[];
try{
  const appOrigin=await start(staticPreview);
  const backendOrigin=await start(async(req,res)=>{
    const headers={"Access-Control-Allow-Origin":appOrigin,"Access-Control-Allow-Headers":"*",
      "Access-Control-Allow-Methods":"GET,POST,OPTIONS","Content-Type":"application/json"};
    const reply=(status,value)=>res.writeHead(status,headers).end(JSON.stringify(value));
    if(req.method==="OPTIONS"){res.writeHead(204,headers).end();return;}
    const url=new URL(req.url,"http://127.0.0.1");
    const method=req.method,auth=req.headers.authorization;
    if(url.pathname==="/functions/v1/employee-login"&&method==="POST"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const payload=JSON.parse(Buffer.concat(parts).toString());
      if(payload.username!=="fixture"||payload.password!=="FixtureOnly123")return reply(401,{error:"Fixture login denied"});
      if(loginBlocked)return reply(403,{code:"ACCOUNT_SUSPENDED",error:"Fixture account suspended"});
      return reply(200,{success:true,session:{access_token:token,refresh_token:"fixture-refresh"}});
    }
    if(url.pathname==="/auth/v1/token"&&method==="POST"&&url.searchParams.get("grant_type")==="password"){
      const pieces=[];for await(const chunk of req)pieces.push(chunk);
      const body=JSON.parse(Buffer.concat(pieces).toString());
      const portal=portalAccounts.find(account=>account.user.email===body.email);
      if(portal&&platformRegistryFixture&&body.password==="FixtureRegistryOnly123")
        return reply(200,{access_token:portal.token,refresh_token:"fixture-registry-ephemeral",expires_in:3600,
          token_type:"bearer",user:portal.user});
      tempLoginCount++;
      if(!firstInviteFixture||body.email!==firstUser.email||body.password!=="InviteFixtureOnly123")
        return reply(400,{message:"Fixture credentials denied"});
      return reply(200,{access_token:temporaryToken,refresh_token:"fixture-temporary-refresh",expires_in:3600,
        token_type:"bearer",user:firstUser});
    }
    if(url.pathname==="/auth/v1/logout"){
      if(auth==="Bearer "+temporaryToken){assert.equal(url.searchParams.get("scope"),"local");tempLogoutCount++;}
      if(auth==="Bearer "+token){
        employeeLogoutScopes.push(url.searchParams.get("scope"));
        if(failEmployeeLogout)return reply(500,{message:"Fixture service unavailable"});
      }
      res.writeHead(204,headers).end();return;
    }
    if(url.pathname==="/auth/v1/user"){
      if(method==="PUT")fixtureMetadataWrites.push(auth);
      const portal=portalByToken(auth);
      if(portal)return reply(200,{...portal.user,factors:portalMfa?[{id:employee,status:"verified",factor_type:"totp"}]:[]});
      if(auth==="Bearer "+temporaryToken)return reply(200,{...firstUser,factors:tempNeedsMfa?[{id:employee,status:"verified",factor_type:"totp"}]:[]});
      return auth==="Bearer "+token?reply(200,user):reply(401,{message:"Fixture session missing"});
    }
    if(url.pathname==="/functions/v1/platform-oversight"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const payload=JSON.parse(Buffer.concat(chunks).toString()),portal=portalByToken(auth);
      portalCalls.push({kind:portal?.kind,payload});
      if(!platformRegistryFixture||portal?.kind!=="platform"||portalRevoked||portalMfa)return reply(403,{code:"PLATFORM_ACCESS_DENIED"});
      if(method!=="POST"||Object.keys(payload).length!==0)return reply(400,{code:"INVALID_BODY"});
      return reply(200,{success:true,companies:companies.map(({id,name},i)=>({company:{id,name,slug:i===0?"north":"south",
        status:i===0?"active":"suspended",created_at:"2026-12-11T00:00:00Z"},aggregates:{active_member_count:77}})),next_cursor:null});
    }
    if(url.pathname==="/functions/v1/company-first-invitation"){
      const pieces=[];for await(const chunk of req)pieces.push(chunk);
      const body=JSON.parse(Buffer.concat(pieces).toString());
      firstRequests.push({bearer:auth==="Bearer "+temporaryToken,keys:Object.keys(body).sort(),exact:body.token===firstInviteToken});
      if(!firstInviteFixture||auth!=="Bearer "+temporaryToken||body.action!=="accept_first"||body.token!==firstInviteToken||tempNeedsMfa)
        return reply(403,{code:"FIRST_INVITATION_UNAVAILABLE"});
      return reply(200,{success:true,membership:{company_id:companies[1].id,role:"member",team_id:null,status:"accepted"}});
    }
    if(url.pathname==="/functions/v1/company-employee-direct-customer"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString());
      const company=companies.find(row=>row.id===body.company_id);
      directCalls.push(body);
      if(!directCustomerFixture||auth!=="Bearer "+token||method!=="POST"||!company)return reply(403,{code:"DIRECT_CUSTOMER_UNAVAILABLE"});
      const id=company===companies[0]?"1":"2";
      if(body.action==="catalog"){
        if(holdDirect){holdDirect=false;await new Promise(resolve=>{releaseDirect=resolve;onDirectHeld();});}
        return reply(200,{success:true,company_id:company.id,applications:[{id,label:company.name+" standalone app"}]});
      }
      if(body.action!=="register"||body.registration_date!==cairoDay||body.customer?.apps?.[0]?.application_type_id!==id)
        return reply(409,{code:"DIRECT_CUSTOMER_RELOAD_REQUIRED"});
      if(directMode==="conflict")return reply(409,{code:"DIRECT_CUSTOMER_RELOAD_REQUIRED"});
      const before=directRows.get(body.request_id);
      if(before&&JSON.stringify(before)!==JSON.stringify(body))return reply(409,{code:"DIRECT_CUSTOMER_RELOAD_REQUIRED"});
      directRows.set(body.request_id,body);
      if(directMode==="unconfirmed"){
        directMode="normal";return reply(503,{code:"DIRECT_CUSTOMER_UNCONFIRMED"});
      }
      return reply(before?200:201,{success:true,company_id:company.id,customer_id:"21",registration_date:body.registration_date,
        request_id:body.request_id,replayed:Boolean(before)});
    }
    if(url.pathname==="/functions/v1/company-employee-ratings"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString());
      const company=companies.find(row=>row.id===body.company_id);
      ratingCalls.push(body);
      if(auth==="Bearer "+token&&method==="POST"){
        if(body.action==="share_badge"&&company&&body.rating_id===company.id)return reply(200,{shared:true});
        if(body.action==="revoke_badge"&&Object.keys(body).length===1)return reply(200,{revoked:true});
      }
      if(!company||auth!=="Bearer "+token||method!=="POST"||body.action!=="list"||body.page!==0)
        return reply(403,{message:"Fixture rating scope mismatch"});
      return reply(200,{success:true,company_id:company.id,page:0,has_next:false,ratings:[{
        id:company.id,company_id:company.id,employee_id:employee,score:4,relationship:"received",
        feedback:company.name+" private feedback",created_at:"2026-12-11T10:00:00Z",
      }]});
    }
    if(url.pathname==="/functions/v1/company-employee-leave-requests"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString()),company=companies.find(row=>row.id===body.company_id);
      if(!company||method!=="POST"||auth!=="Bearer "+token)return reply(403,{code:"UNAVAILABLE"});
      if(body.action==="list"&&body.page===0){
        if(heldLeaveHistory){
          const held=heldLeaveHistory;heldLeaveHistory=null;
          await new Promise(resolve=>{releaseLeaveHistory=resolve;held.onHold();});
          if(held.status!==200)return reply(held.status,{code:"UNAVAILABLE"});
        }
        return reply(200,{success:true,company_id:company.id,page:0,has_next:false,
          requests:[...recordedLeave.values()].filter(row=>row.company===company.id).map(row=>row.receipt)});
      }
      if(body.action!=="submit"||body.leave_type!=="annual_leave"||body.leave_date!==cairoDay||
        !/^[0-9a-f-]{36}$/i.test(body.request_id)||Object.hasOwn(body,"employee_id"))return reply(400,{code:"INVALID_REQUEST"});
      submitLeaveCalls.push(body);
      if(!recordedLeave.has(body.request_id)){
        const receipt={request_id:"00000000-0000-4000-8000-000000000031",leave_date:body.leave_date,leave_type:body.leave_type,
          status:"pending",created_at:"2026-12-11T13:00:00Z",note:"Fixture note not shown in own history"};
        recordedLeave.set(body.request_id,{company:company.id,receipt});
        return reply(503,{code:"UNCONFIRMED"});
      }
      const row=recordedLeave.get(body.request_id);
      if(row.company!==company.id)return reply(409,{code:"CONFLICT"});
      return reply(200,{success:true,company_id:company.id,request:row.receipt});
    }
    if(url.pathname==="/functions/v1/company-employee-daily-report-edit"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString()),company_id=body.company_id;
      if(!editReportFixture||method!=="POST"||auth!=="Bearer "+token||body.report_date!==cairoDay||
         !companies.some(c=>c.id===company_id)||"employee_id" in body||"customers" in body||"with_them" in body)
        return reply(403,{code:"EDIT_SCOPE_MISMATCH"});
      const common={success:true,company_id,report_date:cairoDay};
      if(body.action==="read"){
        if(!submittedFirstReport||company_id!==companies[1].id)return reply(200,{...common,report:null});
        const r=submittedFirstReport;
        return reply(200,{...common,report:{report_id:firstReportId,campaign_id:r.campaign_id,
          revision:String(reportRevision),total_messages:r.total_messages,interested:r.interested,no_reply:r.no_reply,
          not_interested:r.not_interested,with_them:r.with_them,notes:r.notes}});
      }
      reportEditCalls.push(body);
      if(body.action!=="update"||company_id!==companies[1].id||body.report_id!==firstReportId||
         body.campaign_id!==campaigns[1]||body.revision!==String(reportRevision))return reply(409,{code:"REPORT_RELOAD_REQUIRED"});
      if(forceEditConflict){forceEditConflict=false;reportRevision++;return reply(409,{code:"REPORT_RELOAD_REQUIRED"});}
      reportRevision++;
      submittedFirstReport={...submittedFirstReport,total_messages:body.total_messages,no_reply:body.no_reply,
        interested:body.interested,not_interested:body.not_interested,notes:body.notes};
      return reply(200,{...common,report:{report_id:firstReportId,campaign_id:campaigns[1],revision:String(reportRevision)}});
    }
    if(url.pathname==="/functions/v1/company-employee-daily-report"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString());
      if(body.action==="catalog"){
        reportCatalogReads.push(body.company_id);
        const valid=firstReportMode&&linkedReportFixture&&auth==="Bearer "+token&&method==="POST";
        if(!valid)return reply(403,{code:"FIXTURE_SCOPE_MISMATCH"});
        const scope=body.company_id,labels=scope===companies[0].id?[{id:"1",label:"North Application"}]:
          scope===companies[1].id?[{id:"2",label:"South Application"}]:[];
        return reply(200,{success:true,company_id:scope,applications:labels});
      }
      firstReportCalls.push(body);
      if(!firstReportMode||method!=="POST"||auth!=="Bearer "+token||body.company_id!==companies[1].id||
         body.campaign_id!==campaigns[1]||body.report_date!==cairoDay||body.with_them!==(linkedReportFixture?1:0)||"employee_id" in body)
        return reply(403,{code:"FIXTURE_SCOPE_MISMATCH"});
      if(linkedReportFixture&&(body.customers?.length!==1||body.customers[0]?.apps?.[0]?.application_type_id!=="2"))
        return reply(403,{code:"FIXTURE_CATALOG_MISMATCH"});
      if(reportUnconfirmed){reportUnconfirmed=false;return reply(500,{code:"REPORT_UNCONFIRMED"});}
      if(submittedFirstReport)return reply(409,{code:"REPORT_RELOAD_REQUIRED"});
      submittedFirstReport=body;
      return reply(201,{success:true,company_id:body.company_id,campaign_id:body.campaign_id,report_date:body.report_date,report_id:firstReportId,...(linkedReportFixture?{customer_count:1}:{})});
    }
    if(url.pathname==="/functions/v1/employee-attendance"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString()),company=companies.find(row=>row.id===body.company_id);
      if(body.action==="status"){
        const blocked=attendanceWorkDateFixture&&priorShiftFixture.has(body.company_id);
        if(blocked&&holdPriorNorth&&body.company_id===companies[0].id&&auth==="Bearer "+token){
          holdPriorNorth=false;await new Promise(resolve=>{releasePriorNorth=resolve;onPriorNorthHeld();});
        }
        return reply(200,{success:true,company_id:body.company_id,checkout_reminder_due:false,work_date:fixtureAttendanceDay(body.company_id),
          ...(blocked?{prior_shift_review_required:true}:{}),
          offsite_check_in_available:!blocked&&offsiteFixture&&company?.id===companies[1].id&&!offsiteRecords.has(company.id)});
      }
      attendanceWrites.push({body,auth});
      if(attendanceWorkDateFixture&&body.expected_work_date!==fixtureAttendanceDay(body.company_id))
        return reply(409,{code:"COMPANY_ATTENDANCE_WORK_DATE_CHANGED"});
      if(offsiteFixture&&method==="POST"&&auth==="Bearer "+token&&company?.id===companies[1].id){
        const existing=offsiteRecords.get(company.id),time=fixtureAttendanceDay(company.id)+"T10:00:00Z";
        if(body.latitude!==null||body.longitude!==null||body.accuracy!==null||
          (body.action==="offsite_check_in"?!!existing:!existing))return reply(403,{error:"Offsite scope mismatch"});
        if(body.action==="offsite_check_in")offsiteRecords.set(company.id,{attendance_type:"offsite",check_in:time});
        else if(["break_start","break_end","check_out"].includes(body.action))existing[body.action]=time;
        else return reply(403,{error:"Unexpected test action"});
        return reply(200,{success:true,company_id:company.id,attendance_type:"offsite",message:"Recorded "+body.action});
      }
      if(method!=="POST"||auth!=="Bearer "+token||!company||body.action!=="check_in")
        return reply(403,{error:"Attendance scope was not verified"});
      const currentMode=attendanceMode;
      if(currentMode==="delay")await new Promise(resolve=>{releaseAttendance=resolve;onAttendanceHeld();});
      return reply(200,{success:true,
        company_id:currentMode==="wrong"?companies[1].id:company.id,
        message:currentMode==="delay"?"Late North attendance":currentMode==="wrong"?"Wrong workspace confirmation":company.name+" attendance confirmed",
        distance_meters:3});
    }
    if(url.pathname==="/functions/v1/company-invitations"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const input=JSON.parse(Buffer.concat(chunks).toString());
      if(staffScenario&&input.action==="revoke_pending_staff"){
        if(method!=="POST"||auth!=="Bearer "+token||input.actor_user_id!==employee||
          !companies.some(company=>company.id===input.company_id)||input.invitation_id!==staffInviteId(input.company_id,input.company_id===companies[0].id?1:0,0))
          return reply(403,{code:"FIXTURE_REVOCATION_UNAVAILABLE"});
        pendingRevocations.push({scope:input.company_id,id:input.invitation_id});
        revokedPending.add(input.invitation_id);
        if(loseRevokeReceipt){loseRevokeReceipt=false;return reply(503,{message:"Synthetic lost receipt"});}
        return reply(200,{success:true,company_id:input.company_id,actor_user_id:employee,
          invitation_id:input.invitation_id,status:"revoked"});
      }
      if(staffScenario&&input.action==="list_pending_staff"){
        if(method!=="POST"||auth!=="Bearer "+token||input.actor_user_id!==employee||
          !companies.some(company=>company.id===input.company_id)||!Number.isInteger(input.page))
          return reply(403,{code:"FIXTURE_PENDING_INVITATIONS_UNAVAILABLE"});
        pendingInviteReads.push({scope:input.company_id,page:input.page});
        const north=input.company_id===companies[0].id;
        if(holdPendingInvites){
          holdPendingInvites=false;
          await new Promise(resolve=>{releasePendingInvites=resolve;onPendingInvitesHeld();});
          return reply(403,{message:"Late private list failure"});
        }
        const has_next=north&&input.page===0;
        const invitations=Array.from({length:has_next?25:1},(_,i)=>({
          id:staffInviteId(input.company_id,input.page,i),
          email:(north?"north":"south")+"-"+(input.page*25+i+1)+"@example.invalid",
          expires_at:new Date(Date.now()+60000).toISOString(),
        })).filter(row=>!revokedPending.has(row.id));
        return reply(200,{success:true,company_id:input.company_id,actor_user_id:employee,invitations,has_next});
      }
      if(staffScenario&&input.action==="create_staff_link"){
        if(method!=="POST"||auth!=="Bearer "+token||input.actor_user_id!==employee||
          input.company_id!==companies[0].id||input.role!=="member"||input.team_id!==null||
          input.app_origin!==appOrigin||input.email!=="candidate@example.invalid")
          return reply(403,{code:"FIXTURE_INVITATION_NOT_AVAILABLE"});
        staffInviteCalls.push(input.company_id);
        return reply(201,{success:true,actor_user_id:employee,invitation:{
          id:companies[1].id,company_id:input.company_id,email:input.email,invited_role:"member",
          team_id:null,status:"pending",expires_at:new Date(Date.now()+60000).toISOString(),
        },invite_url:appOrigin+"/invite?token="+fixtureInvite});
      }
      inviteRequests.push({valid:input.token===fixtureInvite,keys:Object.keys(input),action:input.action});
      if(!inviteScenario||!inviteLinkFixture||method!=="POST"||auth!=="Bearer "+token||input.action!=="accept")
        return reply(403,{code:"INVITATION_NOT_ALLOWED"});
      if(input.token!==fixtureInvite||inviteAccepted)return reply(410,{code:"INVITATION_UNAVAILABLE"});
      inviteAccepted=true;
      return reply(200,{success:true,membership:{company_id:companies[1].id,role:"member",team_id:null,status:"accepted"}});
    }
    if(url.pathname==="/rest/v1/rpc/read_company_team_leader_attendance_summary"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString());
      attendanceLeadCalls.push(body);
      const north=body.p_company_id===companies[0].id&&body.p_team_id===leadTeams[1];
      const south=body.p_company_id===companies[1].id&&body.p_team_id===leadTeams[2];
      if(!leadAttendanceFixture||!leadScenario||leadRevoked||auth!=="Bearer "+token||method!=="POST"||
        Object.keys(body).length!==3||(!north&&!south)||!["2026-12-10","2026-12-11"].includes(body.p_work_date)||south)
        return reply(403,{code:"ATTENDANCE_NOT_AVAILABLE"});
      if(holdLeaderCounts){holdLeaderCounts=false;await new Promise(resolve=>{releaseLeaderCounts=resolve;leaderCountsHeld();});}
      const checked_in=body.p_work_date==="2026-12-10"?4:2;
      return reply(200,{company_id:body.p_company_id,team_id:body.p_team_id,work_date:body.p_work_date,
        members:checked_in+1,checked_in,on_break:0,checked_out:0,no_recorded_checkin:1});
    }
    if(url.pathname.startsWith("/rest/v1/rpc/list_company_team_leader_")){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString());
      const company_id=body.p_company_id,company=companies.find(item=>item.id===company_id);
      leadCalls.push({path:url.pathname,...body});
      if(!leadScenario||!leadDashboardFixture||leadRevoked||auth!=="Bearer "+token||method!=="POST"||!company)
        return reply(403,{code:"FIXTURE_ROSTER_NOT_AVAILABLE"});
      const indexes=company===companies[0]?[0,1]:[2];
      if(url.pathname.endsWith("_teams"))return reply(200,indexes.map(i=>({company_id,team_id:leadTeams[i],team_name:leadNames[i],member_count:1})));
      const i=leadTeams.indexOf(body.p_team_id);
      if(!indexes.includes(i))return reply(403,{code:"FIXTURE_ROSTER_NOT_AVAILABLE"});
      if(holdLead&&i===0){holdLead=false;await new Promise(resolve=>{releaseLead=resolve;onLeadHeld();});}
      return reply(200,[{company_id,team_id:leadTeams[i],member_id:company.id,display_name:leadNames[i]+" member"}]);
    }
    if(url.pathname==="/functions/v1/company-context"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const choice=JSON.parse(Buffer.concat(parts).toString()).company_id??null;
      contextCalls.push(choice);
      if(auth!=="Bearer "+token)return reply(401,{code:"AUTH_REQUIRED"});
      if(contextUnavailable)return reply(503,{error:"Fixture temporarily unavailable"});
      if(contextDenied)return reply(403,{code:"ACCOUNT_INACTIVE",error:"Fixture account revoked"});
      if (staffScenario&&holdStaffSwitch&&choice===companies[1].id){
        holdStaffSwitch=false;await new Promise(resolve=>{releaseStaffSwitch=resolve;});
      }
      if (staffScenario&&denyStaffSwitch&&choice===companies[0].id)return reply(403,{code:"COMPANY_ACCESS_DENIED"});
      const available=leadScenario?companies.map(row=>({...row,role:leadRevoked?"member":"team_leader"})):
        staffScenario?[{...companies[0],role:northRole},{...companies[1],role:"admin"},outsideStaffCompany]:
        inviteScenario&&!inviteAccepted?[companies[0]]:companies;
      if(choice===null&&available.length>1)return reply(409,{code:"COMPANY_SELECTION_REQUIRED",requires_company_selection:true,companies:available});
      const company=available.find(row=>row.id===choice)??(choice===null?available[0]:null);
      if(!company)return reply(403,{code:"COMPANY_ACCESS_DENIED"});
      const role=leadScenario?company.role:(company.id===companies[0].id?northRole:staffScenario?"admin":"member");
      return reply(200,{success:true,actor:{user_id:employee,company_id:company.id,role,employee_code:company.employee_code},
        company:{...company,slug:company===outsideStaffCompany?"fixture-outer":"fixture-"+company.id.slice(-2),role,job_title:company.id===companies[1].id?southTitle:company.job_title},company_settings:staffScenario?(company.id===companies[0].id?
        {work_start:"09:15:00",work_end:"18:45:00",timezone:"Africa/Cairo",grace_minutes:0,break_minutes:45,address:"Private North address"}:
        {work_start:"11:30:00",work_end:"20:00:00",timezone:"Europe/Paris",grace_minutes:15,break_minutes:0,address:"Private South address"}):{},available_companies:available});
    }
    if(url.pathname==="/functions/v1/company-employee-private-note"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString());
      assert.ok(privateNoteFixture&&!staffScenario);
      assert.equal(auth,"Bearer "+token);
      assert.equal(body.company_id,companies[1].id);
      assert.match(body.request_id,/^[0-9a-f-]{14}4[0-9a-f-]{21}$/i);
      privateNoteCalls.push(body);
      const saved=privateNoteStore.get(body.request_id);
      if(!saved){
        privateNoteStore.set(body.request_id,{id:body.request_id,company_id:body.company_id,employee_id:employee,
          kind:"note",title:body.title,body:body.body,share_all:false,share_scope:"none",is_shared:false,
          created_at:"2026-12-11T12:00:00Z",updated_at:"2026-12-11T12:00:00Z"});
        return reply(503,{code:"PRIVATE_NOTE_UNCONFIRMED"});
      }
      assert.equal(saved.title,body.title);assert.equal(saved.body,body.body);
      return reply(200,{company_id:body.company_id,note_id:body.request_id,visibility:"private"});
    }
    if(url.pathname==="/functions/v1/company-campaign-archive"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString());
      archiveFixtureCalls.push(body);
      const company=companies.find(candidate=>candidate.id===body.company_id);
      assert.ok(campaignArchiveFixture&&staffScenario&&company);
      assert.equal(auth,"Bearer "+token);
      assert.equal(body.confirmed,true);
      assert.equal(body.campaign_id,campaigns[companies.indexOf(company)]);
      const current=campaignArchiveState.get(company.id)??null;
      if(company===companies[1]||body.expected_archived_at!==current)return reply(409,{code:"CAMPAIGN_REVIEW_REQUIRED"});
      const newValue=body.action==="archive"?fixtureArchiveStamp:null;
      campaignArchiveState.set(company.id,newValue);
      return reply(200,{company_id:company.id,campaign_id:body.campaign_id,status:"closed",archived_at:newValue});
    }
    if(url.pathname==="/functions/v1/admin-update-company-settings"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString());
      scheduleEditorCalls.push(body);
      assert.ok(scheduleEditorFixture&&staffScenario);
      assert.equal(auth,"Bearer "+token);
      const north=body.company_id===companies[0].id;
      assert.deepEqual(body.expected_work_schedule,north?
        {work_start:"09:15:00",work_end:"18:45:00",timezone:"Africa/Cairo"}:
        {work_start:"11:30:00",work_end:"20:00:00",timezone:"Europe/Paris"});
      if(!north)return reply(409,{code:"COMPANY_WORK_SCHEDULE_STALE"});
      return reply(200,{success:true,work_schedule:{company_id:body.company_id,
        work_start:body.work_start+":00",work_end:body.work_end+":00",timezone:"Africa/Cairo"}});
    }
    if(staffScenario&&["/functions/v1/company-member-leave-settings","/functions/v1/company-leave-request-review"].includes(url.pathname)){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString());
      const company=companies.find(candidate=>candidate.id===body.company_id);
      if(method!=="POST"||auth!=="Bearer "+token||!company)return reply(403,{message:"Synthetic manager leave scope mismatch"});
      if(url.pathname.endsWith("company-member-leave-settings")){
        if(body.action!=="read"||body.employee_id!==company.id)return reply(403,{message:"Wrong synthetic employee"});
        return reply(200,{success:true,company_id:company.id,employee_id:company.id,
          settings:{monthly_leave_limit:4,annual_leave_allowance:9,max_consecutive_annual_days:3}});
      }
      const request={request_id:approvalFixtureId,employee_id:companies[0].id,leave_date:approvalLeaveDay,leave_type:"annual_leave"};
      if(body.action==="list")return reply(200,{success:true,company_id:company.id,page:body.page,has_next:false,
        requests:company===companies[0]&&!managerLeaveApproved?[request]:[]});
      if(company!==companies[0]||body.action!=="approve"||
        !Object.entries(request).every(([key,value])=>body[key]===value))return reply(403,{message:"Wrong synthetic leave request"});
      managerLeaveDecisions.push(body.request_id);
      if(approvalUnconfirmed){approvalUnconfirmed=false;return reply(503,{message:"Synthetic approval unconfirmed"});}
      managerLeaveApproved=true;
      return reply(200,{success:true,company_id:company.id,request_id:request.request_id,status:"approved"});
    }
    if(staffScenario&&url.pathname==="/functions/v1/company-team-manage"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString());
      if(method!=="POST"||auth!=="Bearer "+token||body.company_id!==companies[0].id||body.action!=="create_team"||
        body.name!=="North support"||body.description!==null)return reply(403,{message:"Manager team create fixture mismatch"});
      managerTeamCreates.push(body);
      const team={id:managerTeamId,company_id:body.company_id,name:body.name,description:body.description,status:"active"};
      newManagerTeams.push({...team,member_count:0,has_leader:false});
      return reply(200,{success:true,team});
    }
    if (url.pathname==="/functions/v1/company-member-admin-directory" && staffScenario) {
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString()),company=companies.find(c=>c.id===body.company_id);
      if(auth!=="Bearer "+token||!company)return reply(403,{code:"FIXTURE_ROSTER_NOT_AVAILABLE"});
      staffCalls.push(body.company_id);
      return reply(200,{success:true,company_id:company.id,employees:[{
        id:company.id,full_name:company.name+" directory member",active:true,job_title:"Support",
        employee_code:company.employee_code,revision:"2026-12-11T10:00:00Z"
      }]});
    }
    if(url.pathname==="/functions/v1/company-employee-assignment-response"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString());
      const company=companies.find(row=>row.id===body.company_id);
      assignmentReplies.push(body);
      if(!assignmentReplyFixture||auth!=="Bearer "+token||method!=="POST"||!company||
        !pendingFor(company).some(row=>row.id===body.assignment_id))return reply(403,{code:"ASSIGNMENT_RESPONSE_UNAVAILABLE"});
      if(assignmentMode==="unconfirmed"){
        assignmentMode="normal";return reply(503,{code:"ASSIGNMENT_RESPONSE_UNCONFIRMED"});
      }
      if(assignmentMode==="conflict"){
        assignmentMode="normal";resolvedAssignments.add(body.assignment_id);return reply(409,{code:"ASSIGNMENT_RELOAD_REQUIRED"});
      }
      if(resolvedAssignments.has(body.assignment_id))return reply(409,{code:"ASSIGNMENT_RELOAD_REQUIRED"});
      resolvedAssignments.add(body.assignment_id);
      if(holdAssignmentReply){
        holdAssignmentReply=false;await new Promise(resolve=>{releaseAssignmentReply=resolve;onAssignmentReplyHeld();});
      }
      return reply(200,{success:true,company_id:body.company_id,assignment_id:body.assignment_id,result:body.result});
    }
    if(url.pathname==="/rest/v1/rpc/read_company_employee_sale_categories"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString()),index=companies.findIndex(x=>x.id===body.p_company);
      if(!saleCategoryFixture||method!=="POST"||auth!=="Bearer "+token||index<0||Object.keys(body).length!==1)
        return reply(403,{code:"SELECTION_UNAVAILABLE"});
      return reply(200,{company_id:body.p_company,categories:[{id:categoryId(index),label:index?"Direct":"Retail"}]});
    }
    if(url.pathname==="/functions/v1/company-pending-sale-terms"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString()),index=companies.findIndex(x=>x.id===body.company_id);
      if(!saleTermsFixture||method!=="POST"||auth!=="Bearer "+token||index<0||body.application_id!==appId(index)||
        (body.sale_type_id!==null&&(!saleCategoryFixture||body.sale_type_id!==categoryId(index)))||Object.keys(body).length!==3)return reply(403,{code:"SELECTION_UNAVAILABLE"});
      termCalls.push(body);
      if(denyTerms)return reply(403,{code:"SELECTION_UNAVAILABLE"});
      return reply(200,{company_id:body.company_id,application:{id:body.application_id,label:companies[index].name+" approved sale app"},sale_type:body.sale_type_id?{id:body.sale_type_id,label:index?"Direct":"Retail"}:null});
    }
    if(url.pathname==="/rest/v1/rpc/get_company_employee_sale_pending_catalog"){
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString()), company=companies.find(x=>x.id===body.p_company_id);
      if(!saleAppsFixture||method!=="POST"||auth!=="Bearer "+token||!company||Object.keys(body).length!==1)
        return reply(403,{message:"Fixture sale application scope mismatch"});
      saleAppReads.push(company.id);
      if(holdSaleApps){holdSaleApps=false;await new Promise(resolve=>{releaseSaleApps=resolve;onSaleAppsHeld();});}
      if(saleAppsEmpty)return reply(200,[]);
      return reply(200,[{company_id:saleAppsMismatch?companies[0].id:company.id,
        application_type_id:appId(companies.indexOf(company)),label:company.name+" approved sale app"}]);
    }
    if(url.pathname==="/rest/v1/rpc/get_company_employee_monthly_sales"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString());
      employeeSalesCalls.push(body);
      const company=companies.find(row=>row.id===body.p_company_id),month=body.p_month_start;
      if(!employeeSalesFixture||method!=="POST"||auth!=="Bearer "+token||!company||
        Object.keys(body).length!==2||!/^202[67]-(?:0[1-9]|1[0-2])-01$/.test(month))
        return reply(403,{message:"Fixture sales scope mismatch"});
      const prev=holdSales;
      if(prev){holdSales=false;await new Promise(resolve=>{releaseSales=resolve;onSalesHeld();});}
      const north=company===companies[0],zero=month==="2027-01-01";
      const plus=zero?"0":prev?"12345678":north?"112.50":"285.20";
      return reply(200,[{company_id:company.id,employee_id:employee,month_start:month,
        plus_sales:plus,triple_zero_sales:"0",total_sales:plus,plus_count:zero?"0":"1",triple_zero_count:"0",
        target_enabled:north,target_amount:north&&month!=="2027-02-01"?"500":null,
        achievement_percentage:north&&month!=="2027-02-01"?(zero?"0.00":"22.50"):null}]);
    }
    if(url.pathname==="/rest/v1/rpc/list_company_employee_pending_assignments"){
      const parts=[];for await(const chunk of req)parts.push(chunk);
      const body=JSON.parse(Buffer.concat(parts).toString());
      const company=companies.find(row=>row.id===body.p_company_id);
      assignmentCalls.push(body);
      if(!company||auth!=="Bearer "+token||method!=="POST"||body.p_page!==0)return reply(403,{message:"Fixture assignment scope mismatch"});
      return reply(200,pendingFor(company).filter(row=>!resolvedAssignments.has(row.id)));
    }
    if(url.pathname.startsWith("/rest/v1/")){
      if(leadScenario)leadOtherReads.push(url.pathname);
      const table=url.pathname.slice("/rest/v1/".length),q=url.searchParams;
      const rows=(items)=>reply(200,(req.headers.accept??"").includes("vnd.pgrst.object")?items[0]??null:items);
      const scope=q.get("company_id")?.replace(/^eq\./,"");
      const company=companies.find(row=>row.id===scope);
      if(table==="company_enabled_modules"&&initialReportFixture){
        if(!company||method!=="GET"||auth!=="Bearer "+token||q.get("module_key")!=="eq.reports"||q.get("limit")!=="2")
          return reply(400,{message:"Report settings fixture mismatch"});
        reportModuleReads.push(scope);
        if(holdReportModule&&company===companies[1]){
          holdReportModule=false;
          await new Promise(resolve=>{releaseReportModule=resolve;onReportModuleHeld();});
          return rows([{company_id:scope,module_key:"reports",enabled:true}]);
        }
        const mode=reportModules.get(scope)??"on";
        if(mode==="error")return reply(503,{message:"Disconnected"});
        if(mode==="missing")return rows([]);
        return rows([{company_id:mode==="wrong"?companies.find(row=>row.id!==scope).id:scope,module_key:"reports",enabled:mode!=="off"}]);
      }
      if(staffScenario&&["company_custom_departments","company_custom_department_fields"].includes(table)){
        const offset=Number(q.get("offset")??0),limit=Number(q.get("limit")??31);
        const section=q.get("section_id")?.replace(/^eq\./,"");
        deptReads.push({table,scope,section,offset,limit,method});
        if(!company||method!=="GET"||auth!=="Bearer "+token||limit!==31)return reply(403,{message:"Manager department fixture mismatch"});
        const north=company===companies[0],name=north?"North":"South";
        if(table==="company_custom_departments"){
          const count=north?31:1,base=north?1:40;
          return rows(Array.from({length:count},(_,i)=>({company_id:scope,id:deptId(base+i),title:name+" department "+(i+1),
            description:null,active:i===0,field_count:i===0?1:0})).slice(offset,offset+limit));
        }
        if(section!==String(deptId(north?1:40)))return reply(403,{message:"Manager department fields are out of scope"});
        if(holdDeptFields){
          holdDeptFields=false;
          await new Promise(resolve=>{releaseDeptFields=resolve;onDeptFieldsHeld();});
          return reply(400,{message:"Private stale department details"});
        }
        return rows([{company_id:scope,section_id:deptId(north?1:40),id:deptId(north?71:72),label:name+" reference",
          field_type:"text",required:true,show_in_table:false}]);
      }
      if(staffScenario&&table==="company_team_overview"){
        managerTeamReads.push(scope);
        if(!company||auth!=="Bearer "+token||method!=="GET")return reply(403,{message:"Manager teams fixture scope mismatch"});
        return rows([{company_id:scope,id:company.id,name:company.name+" Operations",description:null,
          member_count:company===companies[0]?2:4,has_leader:true},...newManagerTeams.filter(team=>team.company_id===scope)]);
      }
      if(staffScenario&&["daily_reports","company_report_linked_customers","employee_task_settings"].includes(table)){
        const date=q.get("report_date")?.replace(/^eq\./,""),employeeFilter=q.get("employee_id")??"";
        const reportId=managerReportIds[companies.indexOf(company)],reportFilter=q.get("id")??q.get("report_id");
        managerReportCalls.push({table,scope,date,reportFilter});
        if(!company||method!=="GET"||auth!=="Bearer "+token)return reply(403,{message:"Fixture manager report scope mismatch"});
        if(table==="employee_task_settings")return rows([]);
        if(!/^\d{4}-\d{2}-\d{2}$/.test(date??"")||(reportFilter&&reportFilter!=="eq."+reportId))
          return reply(403,{message:"Fixture manager report selection mismatch"});
        if(table==="company_report_linked_customers")return rows([{company_id:scope,report_id:reportId,report_date:date,
          customer_id:reportId,phone:null,whatsapp_username:company===companies[0]?"north_fixture":"south_fixture",notes:"Linked only"}]);
        if(!employeeFilter.includes(company.id))return reply(403,{message:"Fixture manager report employee mismatch"});
        const late=holdManagerDetail&&!!reportFilter;
        if(late){holdManagerDetail=false;await new Promise(resolve=>{releaseManagerDetail=resolve;});}
        return rows([{id:reportId,company_id:scope,employee_id:company.id,report_date:date,total_messages:6,
          interested:3,no_reply:2,not_interested:1,with_them:0,campaign_title_snapshot:company.name+" daily campaign",
          notes:late?"Late report detail":company.name+" daily note"}]);
      }
      if(staffScenario&&["company_customer_catalog_metrics","company_customer_execution_metrics","campaign_summary","company_campaign_report_metrics"].includes(table)){
        const month=q.get("month_start")?.replace(/^eq\./,""),app=q.get("app_name")?.replace(/^eq\./,""),status=q.get("status")?.replace(/^eq\./,"")??(q.get("archived_at")==="not.is.null"?"archived":null);
        if(!company||auth!=="Bearer "+token||method!=="GET")return reply(403,{message:"Fixture portfolio scope mismatch"});
        managerPortfolioCalls.push({table,scope,month,app,status});
        const campaignId=campaigns[companies.indexOf(company)];
        if(table==="company_customer_catalog_metrics")return rows([{company_id:scope,application_type_id:"catalog-"+company.id,
          app_name:company.name+" registrations",customers_count:2,application_rows_count:3,registered_amount:1100}]);
        if(table==="company_customer_execution_metrics"){
          if(!/^202[67]-\d{2}-01$/.test(month??""))return reply(403,{message:"Fixture settlement month mismatch"});
          const app_name=company.name+" sales "+month.slice(0,7);
          return rows(app&&app!==app_name?[]:[{company_id:scope,month_start:month,app_name,execution_count:3,executed_amount:430}]);
        }
        if(table==="campaign_summary"){
          if(!["open","closed","archived"].includes(status))return rows([]);
          const archived=campaignArchiveState.get(scope)??null;
          if(campaignArchiveFixture&&((status==="closed"&&archived)||(status==="archived"&&!archived)))return rows([]);
          return rows([{company_id:scope,campaign_id:campaignId,title:company.name+" "+status+" campaign",
            status:status==="archived"?"closed":status,starts_on:"2026-11-01",ends_on:null,
            archived_at:status==="archived"?(archived??"2026-11-29T10:00:00Z"):null}]);
        }
        if(!q.get("campaign_id")?.includes(campaignId))return reply(403,{message:"Fixture campaign ID mismatch"});
        return rows([{company_id:scope,campaign_id:campaignId,reports_count:3,total_messages:11,interested:4,no_reply:3,not_interested:2,with_them:2}]);
      }
      if(staffScenario&&["company_sale_request_queue","company_sales_history"].includes(table)){
        const month=q.getAll("sale_date").find(x=>x.startsWith("gte."))?.slice(4);
        const status=q.get("status")?.replace(/^eq\./,"");
        const employee=q.get("employee_id")?.replace(/^eq\./,"");
        const select=q.get("select")??"";
        managerSalesReads.push({table,scope,month,status,employee,method,select});
        if(!company||auth!=="Bearer "+token||method!=="GET"||!/^20\d{2}-\d{2}-01$/.test(month??"")||
          /commission|customer/.test(select))return reply(403,{message:"Fixture manager sales detail scope mismatch"});
        const row={company_id:scope,id:company.id,sale_date:month,sale_type:"plus",amount:37};
        if(table==="company_sales_history")return rows(employee===scope?[{...row,employee_id:scope}]:[]);
        if(!["pending","recorded","rejected"].includes(status))return reply(403,{message:"Fixture sale request status mismatch"});
        return rows([{...row,status,employee_name:company.name+" "+status+" sale request"}]);
      }
      if(staffScenario&&["monthly_company_sales_performance","monthly_employee_sales_performance"].includes(table)){
        const month=q.get("month_start")?.replace(/^eq\./,"");
        monthlyManagerCalls.push({table,scope,month,select:q.get("select")});
        if(!company||auth!=="Bearer "+token||method!=="GET"||!/^20\d{2}-\d{2}-01$/.test(month??""))
          return reply(403,{message:"Fixture manager monthly scope mismatch"});
        const held=table==="monthly_company_sales_performance"&&company===companies[0]&&month===monthFixture+"-01"&&holdManagerMonth;
        if(held){holdManagerMonth=false;await new Promise(resolve=>{releaseManagerMonth=resolve;onManagerMonthHeld();});}
        const amount=held?987654:company===companies[1]?270:month===newerMonthFixture+"-01"?160:120;
        const sales={company_id:scope,month_start:month,total_sales:amount,achievement_percentage:25};
        return rows([table==="monthly_company_sales_performance"?{...sales,company_target:500}:{...sales,employee_id:company.id,target_amount:450,full_name:company.name+" Sales rep",commission_amount:989898}]);
      }
      if(staffScenario&&["attendance","employee_days_off"].includes(table)){
        if(!company||auth!=="Bearer "+token||method!=="GET")return reply(403,{message:"Fixture manager home scope mismatch"});
        const month=q.getAll("work_date").find(x=>x.startsWith("gte."))?.slice(4);
        if(table==="attendance"&&month){
          monthlyManagerCalls.push({table,scope,month});
          return rows([{company_id:scope,employee_id:company.id,work_date:month,check_in:month+"T08:00:00Z",check_out:null,late_minutes:7}]);
        }
        if(table==="employee_days_off"&&q.get("select")==="id,employee_id,leave_date,leave_type,reason"){
          managerLeaveCalls.push(scope);
          if(holdManagerLeave){
            holdManagerLeave=false;
            await new Promise(resolve=>{releaseManagerLeave=resolve;onManagerLeaveHeld();});
            return reply(400,{message:"Private late manager leave fixture detail"});
          }
          if(failManagerLeave){
            failManagerLeave=false;return reply(400,{message:"Private manager leave fixture detail"});
          }
          return rows([{id:company.id,employee_id:company.id,
            leave_date:company===companies[0]?lateLeave:southLeave,leave_type:"annual_leave",reason:null},
            ...(company===companies[0]&&managerLeaveApproved?[{id:approvalFixtureId,employee_id:company.id,
              leave_date:approvalLeaveDay,leave_type:"annual_leave",reason:null}]:[])]);
        }
        if(table==="employee_days_off"&&q.get("employee_id")==="eq."+company.id){
          return rows(company===companies[0]&&managerLeaveApproved?[{leave_date:approvalLeaveDay,leave_type:"annual_leave",reason:null}]:[]);
        }
        return rows([]);
      }
      if(table==="attendance"&&scope){
        attendanceReads.push({scope,employee:q.get("employee_id"),workDate:q.get("work_date"),method,auth});
        if(!company||auth!=="Bearer "+token||q.get("employee_id")!=="eq."+employee||method!=="GET")
          return reply(403,{message:"Attendance preflight scope mismatch"});
        return rows(offsiteRecords.has(company.id)?[offsiteRecords.get(company.id)]:[]);
      }
      if(table==="employee_days_off"){
        const employeeFilter=q.get("employee_id"),date=q.get("leave_date");
        leaveCalls.push({scope,employeeFilter,date,method,auth});
        if(!company||method!=="GET"||auth!=="Bearer "+token||employeeFilter!=="eq."+employee||date!=="gte."+cairoDay)
          return reply(403,{message:"Fixture upcoming leave scope mismatch"});
        let leaveDate=company.id===companies[0].id?northLeave:southLeave;
        if(holdLeave&&company.id===companies[0].id){
          holdLeave=false;leaveDate=lateLeave;
          await new Promise(resolve=>{releaseLeave=resolve;onLeaveHeld();});
        }
        return rows([{company_id:scope,employee_id:employee,leave_date:leaveDate,
          leave_type:company.id===companies[0].id?"annual_leave":"weekly_day_off",reason:"Do not render this fixture"}]);
      }
      if(["app_settings","employee_work_schedules","employee_deduction_notifications","employee_task_settings","employee_leave_settings"].includes(table)&&!scope){
        unscopedStartup.push(table);
      }
      if(table==="profiles")return rows([profile]);
      if(["employee_task_settings","ad_campaigns","daily_reports"].includes(table)&&scope){
        reportCalls.push({table,method,scope,employee:q.get("employee_id"),date:q.get("report_date"),auth});
        if(!company||auth!=="Bearer "+token||method!=="GET"||
          (table!=="ad_campaigns"&&q.get("employee_id")!=="eq."+employee))return reply(403,{message:"Fixture scope mismatch"});
        if(table==="employee_task_settings")return rows([{setting_value:true}]);
        if(table==="ad_campaigns")return rows([{id:campaigns[companies.indexOf(company)],company_id:scope,title:company.name+" campaign",starts_on:"2026-01-01",ends_on:null}]);
        const day=q.get("report_date");
        if(!day?.startsWith("eq."))return rows([]);
        if(firstReportMode&&linkedReportFixture&&scope===companies[0].id)return rows([]);
        if(firstReportMode&&scope===companies[1].id){
          if(!submittedFirstReport)return rows([]);
          return rows([{...submittedFirstReport,id:firstReportId,employee_id:employee,campaign_title_snapshot:company.name}]);
        }
        let note=company.name+" report";
        if(holdNorth&&scope===companies[0].id){
          holdNorth=false;note="Late North response";
          await new Promise(resolve=>{releaseNorth=resolve;onNorthHeld();});
        }
        return rows([{company_id:scope,employee_id:employee,report_date:day.slice(3),campaign_title_snapshot:company.name,
          total_messages:6,interested:3,no_reply:2,not_interested:1,with_them:0,notes:note}]);
      }
      if(table==="employee_daily_notes"){
        if(!notebookFixture)return rows([]);
        const kind=q.get("kind")?.slice(3),member=q.get("employee_id");
        notebookReads.push({method,scope,kind,member});
        if(method!=="GET"||auth!=="Bearer "+token||!company||member!=="eq."+employee||!["note","task"].includes(kind))
          return reply(403,{message:"Fixture notebook scope mismatch"});
        let title=company.name+" "+kind;
        if(holdNote&&kind==="note"&&scope===companies[0].id){
          holdNote=false;title="Old North notebook response";
          await new Promise(resolve=>{releaseNote=resolve;onNoteHeld();});
        }
        const record={id:company.id,company_id:scope,employee_id:employee,kind,title,body:"Synthetic "+kind,
          created_at:"2026-12-11T12:00:00Z",updated_at:null,
          ...(kind==="note"?{share_all:true,share_scope:"all",is_shared:false}:{due_at:null,is_completed:false})};
        return rows(kind==="note"?[...privateNoteStore.values()].filter(n=>n.company_id===scope).concat(record):[record,{...record,id:scope.replace(/.$/,"e"),
          title:company.name+" completed task",is_completed:true}]);
      }
      if(table==="employee_customers"||table==="customer_assignments"){
        customerCalls.push({table,method,scope,employee:q.get("employee_id")});
        if(table!=="employee_customers"||!company||q.get("employee_id")!=="eq."+employee||
          auth!=="Bearer "+token||method!=="GET")return reply(403,{message:"Fixture customer scope mismatch"});
        return rows([{id:company.id,company_id:scope,employee_id:employee,phone:null,
          whatsapp_username:company.name+" customer",report_date:"2026-12-11"}]);
      }
      if(table==="daily_reports"){
        reportCalls.push({table,method,scope:null,employee:q.get("employee_id"),date:q.get("report_date"),auth});
        return reply(403,{message:"Unscoped report access"});
      }
      return rows([]); // Unrelated dashboard reads get no records; no write is performed.
    }
    return reply(404,{message:"No loopback fixture for this route"});
  });
  await buildStagingPreview({outDir:artifact,appOrigin,backendOrigin,
    publishableKey:"sb_publishable_local_employee_fixture_abcdefghijklmnopqrstuvwxyz",
    managerSaleReviewEnabled:Boolean(deviceMode),managerSaleApprovalEnabled:Boolean(deviceMode)});
  browser=deviceMode==="iphone"?await webkit.launch({headless:true}):await chromium.launch({
    headless:true,executablePath:process.env.TEAMHUB_CHROMIUM??"/usr/bin/chromium",
    args:["--no-sandbox","--disable-background-networking"]});
  const deviceOptions=deviceMode==="iphone"?{...devices["iPhone 13"],viewport:{width:390,height:844}}:
    deviceMode==="android"?{...devices["Pixel 7"],viewport:{width:360,height:800}}:
    deviceMode==="desktop"?{viewport:{width:1440,height:900}}:{};
  const context=await browser.newContext({...deviceOptions,serviceWorkers:"block",
    ...(!deviceMode?{geolocation:{latitude:31.2,longitude:29.9,accuracy:7},permissions:["geolocation"]}:{})});
  if(deviceMode)await context.addInitScript(locale=>{
    try{localStorage.setItem("el_lithy_locale_guest",locale);}catch{}
  },deviceLocale);
  await context.route("**/*",async route=>{
    const url=route.request().url();
    if(url==="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2")return route.fulfill({body:sdk,contentType:"text/javascript"});
    if([appOrigin,backendOrigin].includes(new URL(url).origin))return route.continue();
    intercepted.push(url);return route.abort();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(appOrigin,{waitUntil:"domcontentloaded"});
  const login=page.locator("#loginSection"),dashboard=page.locator("#employeeDashboardSection");
  const loginWith=async password=>{
    await page.locator("#username").fill("fixture");
    await page.locator("#password").fill(password);
    await page.locator("#loginButton").click();
  };
  const message=page.locator("#message");
  async function withinViewport(locator,label) {
    const sizes=await locator.evaluate(node=>{
      const bounds=node.getBoundingClientRect(), width=document.documentElement.clientWidth;
      return {left:bounds.left,right:bounds.right,width,content:node.scrollWidth,client:node.clientWidth,
        docScroll:document.documentElement.scrollWidth,visible:bounds.width>0&&bounds.height>0};
    });
    assert.ok(sizes.visible&&sizes.left>=-1&&sizes.right<=sizes.width+1&&
      sizes.docScroll<=sizes.width+1&&sizes.content<=sizes.client+1,label+": "+JSON.stringify(sizes));
  }
  if(deviceMode){
    await page.waitForFunction(locale=>document.documentElement.lang===locale,deviceLocale);
    assert.equal(await page.evaluate(()=>window.innerWidth),deviceOptions.viewport.width);
    assert.equal(await page.locator("html").getAttribute("dir"),deviceLocale==="ar"?"rtl":"ltr");
    await page.locator("#loginButton").waitFor();
    await withinViewport(login,"actual sign-in panel");
    await withinViewport(page.locator("#loginButton"),"sign-in action");
    if(deviceMode!=="desktop")assert.ok((await page.locator("#loginButton").boundingBox()).height>=44);
  }
  await loginWith("WrongPassword");
  await message.getByText("Fixture login denied").waitFor();
  assert.equal(await dashboard.isHidden(),true);
  loginBlocked=true;
  await loginWith("FixtureOnly123");
  await message.getByText("Fixture account suspended").waitFor();
  assert.equal(await dashboard.isHidden(),true);
  assert.deepEqual(contextCalls,[]);
  loginBlocked=false;
  await loginWith("FixtureOnly123");
  const entry=page.locator("[data-company-dashboard-entry]");
  await entry.getByRole("button",{name:companies[0].name,exact:true}).waitFor();
  assert.equal(await dashboard.isHidden(),true);
  assert.equal(reportCalls.filter(row=>row.table==="daily_reports").length,0);
  assert.equal(attendanceWrites.length,0);
  if(deviceMode){
    const heading=deviceLocale==="ar"?"اختار الشركة":"Choose your workspace";
    await entry.getByRole("heading",{name:heading,exact:true}).waitFor();
    await withinViewport(entry,"workspace chooser");
    for(const button of await entry.getByRole("button").all()){
      await withinViewport(button,"workspace action");
      if(deviceMode!=="desktop")assert.ok((await button.boundingBox()).height>=44);
    }
  }
  await entry.getByRole("button",{name:companies[0].name,exact:true}).click();
  await dashboard.waitFor();
  assert.equal(await page.locator("#dashboardSection").isHidden(),true);
  assert.equal(await page.evaluate(()=>window.APP.isOwner),false);
  assert.equal(await page.evaluate(()=>window.APP.profile.role),"employee");
  assert.equal(await page.locator('[data-etab="chat"],[data-etab="sales"]').count(),0);
  if(deviceMode){
    assert.deepEqual(contextCalls.slice(0,2),[null,companies[0].id]);
    console.log(`Synthetic device startup: ${deviceMode} ${deviceLocale} exact staged login, isolated Auth and company approval profile; correct company and no pre-selection dashboard.`);
  }else{
  await page.waitForFunction(()=>window.APP?.profile?.username==="fixture");
  const employeeIdentity=()=>page.evaluate(()=>({
    title:document.querySelector("#staffJobTitle").textContent,
    hero:document.querySelector("#empHeroTitle").textContent,
    label:document.querySelector("#employeeRole").textContent,
    code:document.querySelector("#staffCode").textContent,
    accountName:window.APP.profile.full_name
  }));
  const expectedIdentity=(title,code)=>({title,hero:title,label:title,code,accountName:profile.full_name});
  assert.deepEqual(await employeeIdentity(),expectedIdentity(companies[0].job_title,companies[0].employee_code));
  await page.locator('[data-etab="report"]').click();
  const selector=page.locator("[data-employee-report-company-selector]");
  const choose=name=>selector.getByRole("button",{name,exact:true}).click();
  const box=page.locator("#empReportBox");
  await box.getByText("Fixture North report",{exact:true}).waitFor();
  assert.equal(await selector.getByRole("button",{name:companies[0].name}).getAttribute("aria-pressed"),"true");
  holdNorth=true;
  const northHeld=new Promise(resolve=>{onNorthHeld=resolve;});
  // Trigger the same report renderer while the first company is active.
  const oldRender=page.evaluate(()=>window.Emp.renderReport());
  await Promise.race([northHeld,new Promise((_,reject)=>setTimeout(()=>reject(new Error("North fixture not held")),5000))]);
  await choose(companies[1].name);
  await box.getByText("Fixture South report",{exact:true}).waitFor();
  assert.doesNotMatch(await box.textContent(),/North/);
  releaseNorth();await oldRender;
  assert.match(await box.textContent(),/Fixture South report/);
  assert.doesNotMatch(await box.textContent(),/North/);
  assert.deepEqual(contextCalls,[null,companies[0].id,companies[1].id]);
  assert.deepEqual(await employeeIdentity(),expectedIdentity("",companies[1].employee_code));
  southTitle="South team specialist";
  await page.evaluate(()=>window.teamHubCompanyContextProvider.revalidate());
  assert.deepEqual(await employeeIdentity(),expectedIdentity(southTitle,companies[1].employee_code));
  southTitle=null;
  await page.evaluate(()=>window.teamHubCompanyContextProvider.revalidate());
  assert.deepEqual(await employeeIdentity(),expectedIdentity("",companies[1].employee_code));
  const daily=reportCalls.filter(row=>row.table==="daily_reports");
  assert.ok(daily.length>=6);
  assert.deepEqual(new Set(daily.map(row=>row.scope)),new Set(companies.map(c=>c.id)));
  assert.ok(daily.every(row=>row.method==="GET"&&row.employee==="eq."+employee&&row.auth==="Bearer "+token));
  await page.locator('[data-etab="customers"]').click();
  const customers=page.locator("#empCustomersBox");
  const customerSelector=page.locator("[data-employee-customers-company-selector]");
  await customers.getByText(/Fixture South customer/).waitFor();
  assert.doesNotMatch(await customers.textContent(),/Fixture North customer/);
  const assignmentPanel=customers.locator("details");
  assert.deepEqual(assignmentCalls,[]);
  await assignmentPanel.locator("summary").click();
  await assignmentPanel.getByText("Fixture South assignment",{exact:true}).waitFor();
  await customerSelector.getByRole("button",{name:companies[0].name,exact:true}).click();
  await customers.getByText(/Fixture North customer/).waitFor();
  assert.deepEqual(await employeeIdentity(),expectedIdentity(companies[0].job_title,companies[0].employee_code));
  assert.doesNotMatch(await customers.textContent(),/Fixture South customer|Fixture South assignment/);
  await assignmentPanel.locator("summary").click();
  await assignmentPanel.getByText("Fixture North assignment",{exact:true}).waitFor();
  assert.deepEqual(assignmentCalls,[
    {p_company_id:companies[1].id,p_page:0},{p_company_id:companies[0].id,p_page:0},
  ]);
  assert.ok(customerCalls.length>=2);
  assert.deepEqual(new Set(customerCalls.map(row=>row.scope)),new Set(companies.map(company=>company.id)));
  assert.ok(customerCalls.every(row=>row.table==="employee_customers"&&row.method==="GET"&&row.employee==="eq."+employee));
  if(!assignmentReplyFixture)assert.equal(await assignmentPanel.locator("[data-assignment-reply]").count(),0);
  if(assignmentReplyFixture){
    assert.equal(assignmentReplies.length,0);
    const rowFor=name=>assignmentPanel.locator("li").filter({has:page.getByText(name,{exact:true})});
    const replyTo=async(name,outcome,note="")=>{
      const row=rowFor(name);
      await row.getByLabel("Outcome").selectOption(outcome);
      await row.getByLabel("Optional note").fill(note);
      page.once("dialog",dialog=>dialog.accept());
      await row.getByRole("button",{name:"Save response"}).click();
    };
    await replyTo("Fixture North assignment","accepted","Synthetic note");
    await assignmentPanel.getByText("Response saved.",{exact:true}).waitFor();
    assert.equal(await rowFor("Fixture North assignment").count(),0);
    assert.equal(await rowFor("Fixture North assignment 1").count(),1);
    assert.deepEqual(assignmentReplies[0],{company_id:companies[0].id,assignment_id:companies[0].id,result:"accepted",employee_note:"Synthetic note"});
    assignmentMode="conflict";
    await replyTo("Fixture North assignment 1","refused");
    await assignmentPanel.getByText(/assignment changed/).waitFor();
    assert.equal(await rowFor("Fixture North assignment 1").count(),0);
    assert.equal(await rowFor("Fixture North assignment 2").count(),1);
    assignmentMode="unconfirmed";
    await replyTo("Fixture North assignment 2","no_answer");
    await assignmentPanel.getByText(/Save not confirmed/).waitFor();
    assert.equal(await rowFor("Fixture North assignment 2").count(),1);
    assert.equal(assignmentReplies.length,3);
    holdAssignmentReply=true;
    const held=new Promise(resolve=>{onAssignmentReplyHeld=resolve;});
    await replyTo("Fixture North assignment 2","no_answer");
    await Promise.race([held,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Assignment response was not held")),5000))]);
    await customerSelector.getByRole("button",{name:companies[1].name,exact:true}).click();
    await customers.getByText(/Fixture South customer/).waitFor();
    await assignmentPanel.locator("summary").click();
    await rowFor("Fixture South assignment").waitFor();
    const oldReply=page.waitForResponse(r=>r.url().endsWith("/company-employee-assignment-response")&&r.request().postDataJSON()?.company_id===companies[0].id);
    releaseAssignmentReply();await oldReply;
    assert.equal(await assignmentPanel.getByText("Response saved.",{exact:true}).count(),0);
    assert.equal(await rowFor("Fixture South assignment").count(),1);
    assert.doesNotMatch(await assignmentPanel.textContent(),/Fixture North assignment|Synthetic note/);
    await customerSelector.getByRole("button",{name:companies[0].name,exact:true}).click();
    await customers.getByText(/Fixture North customer/).waitFor();
  }
  const directPanel=customers.locator("[data-employee-direct-customer]");
  if(!directCustomerFixture)assert.equal(await directPanel.count(),0);
  if(directCustomerFixture){
    assert.deepEqual(directCalls,[]);
    const openDirect=()=>directPanel.getByRole("button",{name:"Register a customer",exact:true}).click();
    const selectApp=directPanel.locator("select");
    const chooseApp=async(id,label)=>{
      await selectApp.locator(`option[value="${id}"]`).waitFor({state:"attached"});
      assert.deepEqual(await selectApp.locator("option").allTextContents(),["Select application",label]);
      await selectApp.selectOption(id);
    };
    const fillDirect=async(id,label)=>{
      await chooseApp(id,label);
      await directPanel.getByLabel("Customer phone").fill("01000000011");
      await directPanel.getByLabel("Amount").fill("432.10");
      await directPanel.getByLabel("Customer notes").fill("Synthetic direct customer");
    };
    const confirmDirect=async()=>{
      page.once("dialog",dialog=>dialog.accept());
      await directPanel.getByRole("button",{name:"Review and register",exact:true}).click();
    };
    await openDirect();
    await fillDirect("1","Fixture North standalone app");
    await confirmDirect();
    await directPanel.getByText(/Registration is not confirmed/).waitFor();
    await customers.getByRole("button",{name:"Refresh",exact:true}).click();
    await directPanel.getByRole("button",{name:"Retry the same request"}).click();
    await directPanel.getByText(/Customer registered/).waitFor();
    const sent=directCalls.filter(x=>x.action==="register");
    assert.equal(sent.length,2);assert.deepEqual(sent[0],sent[1]);
    assert.equal(directRows.size,1);
    assert.deepEqual(sent[0].customer.apps,[{application_type_id:"1",amount:432.1}]);
    assert.ok(!Object.hasOwn(sent[0],"report_id")&&!Object.hasOwn(sent[0],"campaign_id"));
    directMode="conflict";
    await openDirect();await fillDirect("1","Fixture North standalone app");await confirmDirect();
    await directPanel.getByText(/Review this request in customer history/).waitFor();
    assert.equal(await directPanel.getByRole("button",{name:"Retry the same request"}).isVisible(),false);
    assert.equal(await directPanel.getByRole("button",{name:/I checked the history/}).isVisible(),false);
    await directPanel.getByRole("button",{name:"Review customer history"}).click();
    await directPanel.getByRole("button",{name:/I checked the history/}).waitFor();
    assert.equal(directCalls.filter(x=>x.action==="register").length,3);
    page.once("dialog",dialog=>dialog.accept());
    await directPanel.getByRole("button",{name:/I checked the history/}).click();
    directMode="normal";holdDirect=true;
    const catalogHeld=new Promise(resolve=>{onDirectHeld=resolve;});
    await openDirect();
    await Promise.race([catalogHeld,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Direct catalog was not held")),5000))]);
    await customerSelector.getByRole("button",{name:companies[1].name,exact:true}).click();
    await customers.getByText(/Fixture South customer/).waitFor();
    await openDirect();
    await chooseApp("2","Fixture South standalone app");
    releaseDirect();
    assert.doesNotMatch(await directPanel.textContent(),/North standalone app|Synthetic direct customer/);
    // Return to the workspace expected by the existing account/attendance fixtures.
    await customerSelector.getByRole("button",{name:companies[0].name,exact:true}).click();
    await customers.getByText(/Fixture North customer/).waitFor();
    assert.equal(await directPanel.getByRole("button",{name:"Retry the same request"}).isVisible(),false);
  }
  const salesPanel=page.locator("[data-employee-monthly-sales]");
  if(!employeeSalesFixture)assert.equal(await salesPanel.count(),0);
  if(employeeSalesFixture){
    const todayTab=page.locator('[data-etab="today"]');
    const openSales=()=>salesPanel.locator("summary").click();
    const month=salesPanel.getByLabel("Sales month");
    const metric=key=>salesPanel.locator(`[data-employee-sales-metric="${key}"]`);
    await todayTab.click();assert.deepEqual(employeeSalesCalls,[]);
    await openSales();
    const initialMonth=cairoDay.slice(0,7);
    if(!/^202[67]-/.test(initialMonth))await month.selectOption("2026-12");
    await metric("total").getByText("112.50 EGP",{exact:true}).waitFor();
    if(/^202[67]-/.test(initialMonth))assert.equal(employeeSalesCalls[0].p_month_start,initialMonth+"-01");
    assert.equal(await month.locator("option").count(),25);
    await month.selectOption("2027-01");
    await salesPanel.getByText("No recorded sales this month.",{exact:true}).waitFor();
    assert.equal(await metric("total").textContent(),"0 EGP");
    assert.equal(await metric("achievement").textContent(),"0.00%");
    await month.selectOption("2027-02");
    await metric("target").getByText("No target set",{exact:true}).waitFor();
    holdSales=true;
    const held=new Promise(resolve=>{onSalesHeld=resolve;});
    await month.selectOption("2027-03");
    await Promise.race([held,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Monthly sales response was not held")),5000))]);
    await page.locator('[data-etab="customers"]').click();
    await customerSelector.getByRole("button",{name:companies[1].name,exact:true}).click();
    await customers.getByText(/Fixture South customer/).waitFor();
    await todayTab.click();await openSales();
    if(!/^202[67]-/.test(initialMonth))await month.selectOption("2026-12");
    await metric("total").getByText("285.20 EGP",{exact:true}).waitFor();
    assert.equal(await metric("target").textContent(),"Target disabled");
    const old=page.waitForResponse(r=>r.url().endsWith("/get_company_employee_monthly_sales")&&r.request().postDataJSON()?.p_month_start==="2027-03-01");
    releaseSales();await old;
    assert.doesNotMatch(await salesPanel.textContent(),/12345678|112\.50/);
    assert.equal(await page.locator('[data-etab="chat"],[data-etab="sales"]').count(),0);
    await page.locator('[data-etab="customers"]').click();
    await customerSelector.getByRole("button",{name:companies[0].name,exact:true}).click();
    await customers.getByText(/Fixture North customer/).waitFor();
    assert.equal((await salesPanel.locator("dl").textContent()).trim(),"");
  }
  const saleApps=page.locator("[data-employee-sale-application-catalog]");
  if(!saleAppsFixture)assert.equal(await saleApps.count(),0);
  if(saleAppsFixture){
    const today=page.locator('[data-etab="today"]'),control=saleApps.getByLabel("Application",{exact:true});
    await today.click();
    assert.deepEqual(saleAppReads,[]);
    await saleApps.locator("summary").click();
    await control.locator('option[value="'+appId(0)+'"]').waitFor({state:"attached"}).catch(async error=>{
      console.error({saleAppReads, saleAppsText:await saleApps.textContent()});throw error;
    });
    assert.deepEqual(await control.locator("option").allTextContents(),["Choose an application","Fixture North approved sale app"]);
    await control.selectOption(appId(0));
    const preflight=saleApps.getByRole("button",{name:"Check application",exact:true});
    if(!saleTermsFixture)assert.equal(await preflight.count(),0);
    if(saleTermsFixture){
      assert.deepEqual(termCalls,[]);
      await preflight.click();
      await saleApps.getByText("Application is still approved: Fixture North approved sale app; no sale request was sent.",{exact:true}).waitFor();
      denyTerms=true;
      await preflight.click();
      await saleApps.getByText("The application is unavailable. Refresh the list.",{exact:true}).waitFor();
      assert.equal(await saleApps.getByText(/is still approved/).count(),0);
      denyTerms=false;
      if(saleCategoryFixture){
        const categories=saleApps.getByLabel("Sale category (optional)",{exact:true});
        await categories.selectOption(categoryId(0));
        await preflight.click();
        await saleApps.getByText("Application is still approved: Fixture North approved sale app · Retail; no sale request was sent.",{exact:true}).waitFor();
      }
    }
    holdSaleApps=true;
    const heldApps=new Promise(resolve=>{onSaleAppsHeld=resolve;});
    await saleApps.getByRole("button",{name:"Refresh applications"}).click();
    await Promise.race([heldApps,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Sale application response was not held")),5000))]);
    await page.locator('[data-etab="customers"]').click();
    await customerSelector.getByRole("button",{name:companies[1].name,exact:true}).click();
    await customers.getByText(/Fixture South customer/).waitFor();
    await today.click();
    saleAppsEmpty=true;
    await saleApps.locator("summary").click();
    await saleApps.getByText("There are no approved sale applications for this workspace.",{exact:true}).waitFor();
    assert.equal(await control.isDisabled(),true);
    assert.deepEqual(await control.locator("option").allTextContents(),["Choose an application"]);
    saleAppsEmpty=false;saleAppsMismatch=true;
    await saleApps.getByRole("button",{name:"Refresh applications"}).click();
    await saleApps.getByText("Company applications could not load. Try again.",{exact:true}).waitFor();
    assert.equal(await control.isDisabled(),true);
    saleAppsMismatch=false;
    await saleApps.getByRole("button",{name:"Refresh applications"}).click();
    await control.locator('option[value="'+appId(1)+'"]').waitFor({state:"attached"});
    const stale=page.waitForResponse(r=>r.url().endsWith("/get_company_employee_sale_pending_catalog")&&
      r.request().postDataJSON()?.p_company_id===companies[0].id);
    releaseSaleApps();await (await stale).finished();
    assert.deepEqual(await control.locator("option").allTextContents(),["Choose an application","Fixture South approved sale app"]);
    assert.equal(await control.inputValue(),"");
    if(saleTermsFixture){
      assert.equal(await preflight.isDisabled(),true);
      assert.equal(await saleApps.getByText(/is still approved/).count(),0);
      await control.selectOption(appId(1));
      if(saleCategoryFixture){
        const categories=saleApps.getByLabel("Sale category (optional)",{exact:true});
        await categories.locator('option[value="'+categoryId(1)+'"]').waitFor({state:"attached"});
        assert.deepEqual(await categories.locator("option").allTextContents(),["No category","Direct"]);
        assert.equal(await categories.inputValue(),"");
      }
      await preflight.click();
      await saleApps.getByText("Application is still approved: Fixture South approved sale app; no sale request was sent.",{exact:true}).waitFor();
      assert.deepEqual(termCalls.map(x=>x.company_id),saleCategoryFixture?[companies[0].id,companies[0].id,companies[0].id,companies[1].id]:[companies[0].id,companies[0].id,companies[1].id]);
    }
    assert.equal(await saleApps.locator("form,button[type=submit]").count(),0);
    assert.deepEqual(saleAppReads,[companies[0].id,companies[0].id,companies[1].id,companies[1].id,companies[1].id]);
    await page.locator('[data-etab="customers"]').click();
    await customerSelector.getByRole("button",{name:companies[0].name,exact:true}).click();
    await customers.getByText(/Fixture North customer/).waitFor();
    console.log("Employee sale application preview: actual Today screen, two scoped companies, empty and wrong-company responses fail closed, prior selection/delayed response dropped, no submission.");
  }
  const notebook=page.locator("[data-employee-company-notebook]");
  if(!notebookFixture)assert.equal(await notebook.count(),0);
  if(notebookFixture){
    const today=page.locator('[data-etab="today"]');
    await today.click();assert.deepEqual(notebookReads,[]);
    holdNote=true;const held=new Promise(resolve=>{onNoteHeld=resolve;});
    await notebook.locator("summary").click();
    await Promise.race([held,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Notebook fixture not held")),5000))]);
    const tasksFilter=notebook.getByLabel("Task status");
    await notebook.getByText("Fixture North task",{exact:true}).waitFor();
    await notebook.getByText("Fixture North completed task",{exact:true}).waitFor();
    const beforeFilterReads=notebookReads.length;
    await tasksFilter.selectOption("open");
    await notebook.getByText("Showing 1 of 2 tasks.").waitFor();
    assert.equal(await notebook.getByText("Fixture North completed task",{exact:true}).count(),0);
    await tasksFilter.selectOption("completed");
    await notebook.getByText("Fixture North completed task",{exact:true}).waitFor();
    assert.equal(await notebook.getByText("Fixture North task",{exact:true}).count(),0);
    assert.equal(notebookReads.length,beforeFilterReads);
    await page.locator('[data-etab="customers"]').click();
    await customerSelector.getByRole("button",{name:companies[1].name,exact:true}).click();
    await customers.getByText(/Fixture South customer/).waitFor();
    await today.click();await notebook.locator("summary").click();
    await notebook.getByText("Fixture South note",{exact:true}).waitFor();
    await notebook.getByText("Fixture South task",{exact:true}).waitFor();
    assert.equal(await tasksFilter.inputValue(),"all");
    await notebook.getByText("Visible within this company",{exact:true}).waitFor();
    const old=page.waitForResponse(r=>r.url().includes("employee_daily_notes")&&new URL(r.url()).searchParams.get("company_id")==="eq."+companies[0].id&&
      new URL(r.url()).searchParams.get("kind")==="eq.note");
    releaseNote();await old;
    assert.doesNotMatch(await notebook.textContent(),/Old North notebook response|Fixture North/);
    assert.ok(notebookReads.every(r=>r.method==="GET"&&r.member==="eq."+employee));
    const composer=notebook.locator("[data-employee-private-note-composer]");
    const noteTitle="مذكرة شخصية للاختبار";
    const noteBody="أفكاري لليوم 🦉";
    if(privateNoteFixture){
      await composer.getByLabel("Title (optional)").fill(noteTitle);
      await composer.getByLabel("Note text").fill(noteBody);
      await composer.getByRole("button",{name:"Save private note",exact:true}).click();
      await composer.getByText(/Save not confirmed/).waitFor();
      assert.equal(await composer.getByLabel("Note text").isDisabled(),true);
      assert.equal(privateNoteCalls.length,1);
      await composer.getByRole("button",{name:"Retry same save",exact:true}).click();
      await composer.getByText("Private note saved.",{exact:true}).waitFor();
      await notebook.getByText(noteTitle,{exact:true}).waitFor();
      await notebook.getByText(noteBody,{exact:true}).waitFor();
      assert.equal(await notebook.getByText(noteTitle,{exact:true}).count(),1);
      assert.deepEqual(privateNoteCalls,[privateNoteCalls[0],privateNoteCalls[0]]);
      assert.equal(await composer.getByLabel("Note text").inputValue(),"");
    }else assert.equal(await composer.count(),0);
    await page.locator('[data-etab="customers"]').click();
    await customerSelector.getByRole("button",{name:companies[0].name,exact:true}).click();
    await customers.getByText(/Fixture North customer/).waitFor();
    assert.ok(!(await notebook.textContent()).includes("Fixture South"));
    if(privateNoteFixture){
      await today.click();await notebook.locator("summary").click();
      await notebook.getByText("Fixture North note",{exact:true}).waitFor();
      assert.equal(await notebook.getByText(noteTitle,{exact:true}).count(),0);
      assert.equal(await composer.getByLabel("Note text").inputValue(),"");
      assert.equal(privateNoteCalls.length,2);
      console.log("Employee private note browser: Arabic and emoji, explicit same request after lost receipt, re-read list and clear across companies.");
      await notebook.locator("summary").click();
    }
  }
  const accountNav=page.locator('[data-etab="account"]');
  const customersNav=page.locator('[data-etab="customers"]');
  const ratings=page.locator("[data-employee-private-ratings]");
  await accountNav.click();
  await ratings.waitFor();
  assert.deepEqual(ratingCalls,[]);
  await ratings.locator("summary").click();
  await ratings.getByText("Fixture North private feedback").waitFor();
  const share=ratings.locator("[data-share-employee-rating-badge]");
  const revoke=ratings.locator("[data-revoke-employee-rating-badge]");
  if(badgeFixture){
    let cancelled;
    page.once("dialog",async d=>{cancelled=d.message();await d.dismiss();});
    await share.click();
    assert.match(cancelled,/4 \/ 5.*Fixture North/);
    assert.equal(ratingCalls.length,1);
    page.once("dialog",d=>d.accept());
    await share.click();
    await ratings.getByText("Your score display choice was saved.").waitFor();
  }else{
    assert.equal(await share.count(),0);
  }
  page.once("dialog",d=>d.accept());
  await revoke.click();
  await ratings.getByText("Your rating badge choice was withdrawn.").waitFor();
  await customersNav.click();
  await ratings.waitFor({state:"hidden"});
  assert.doesNotMatch(await ratings.textContent(),/private feedback/);
  await customerSelector.getByRole("button",{name:companies[1].name,exact:true}).click();
  await customers.getByText(/Fixture South customer/).waitFor();
  await accountNav.click();
  await ratings.locator("summary").click();
  await ratings.getByText("Fixture South private feedback").waitFor();
  assert.doesNotMatch(await ratings.textContent(),/Fixture North private feedback/);
  assert.deepEqual(ratingCalls,[{action:"list",company_id:companies[0].id,page:0},
    ...(badgeFixture?[{action:"share_badge",company_id:companies[0].id,rating_id:companies[0].id}]:[]),
    {action:"revoke_badge"},{action:"list",company_id:companies[1].id,page:0}]);
  const attendanceNav=page.locator('[data-etab="today"]'),reportsNav=page.locator('[data-etab="report"]');
  const checkIn=page.locator("#checkInButton"),attStatus=page.locator("#attendanceStatus");
  await attendanceNav.click();
  await checkIn.click();
  await attStatus.getByText("Fixture South attendance confirmed",{exact:false}).waitFor();
  assert.equal(await checkIn.isDisabled(),true);

  await reportsNav.click();await choose(companies[0].name);
  await box.getByText("Fixture North report",{exact:true}).waitFor();
  await attendanceNav.click();
  assert.doesNotMatch(await attStatus.textContent(),/Fixture South attendance/);
  assert.equal(await checkIn.isDisabled(),false);

  attendanceMode="wrong";
  await checkIn.click();
  await attStatus.getByText(/Unable to confirm attendance for this company/).waitFor();
  assert.equal(await checkIn.isDisabled(),false);
  assert.doesNotMatch(await attStatus.textContent(),/Wrong workspace confirmation/);

  attendanceMode="delay";
  const attHeld=new Promise(resolve=>{onAttendanceHeld=resolve;});
  await checkIn.click();
  await Promise.race([attHeld,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Attendance fixture not held")),5000))]);
  await reportsNav.click();await choose(companies[1].name);
  await box.getByText("Fixture South report",{exact:true}).waitFor();
  await attendanceNav.click();
  const delayed=page.waitForResponse(response=>response.url().endsWith("/functions/v1/employee-attendance")&&response.request().method()==="POST");
  releaseAttendance();await (await delayed).finished();
  await page.waitForFunction(()=>document.getElementById("checkInButton")?.disabled===false);
  assert.doesNotMatch(await attStatus.textContent(),/Late North|Wrong workspace|Fixture South attendance/);
  assert.deepEqual(attendanceWrites.map(({body})=>body.company_id),[companies[1].id,companies[0].id,companies[0].id]);
  assert.ok(attendanceWrites.every(({body,auth})=>auth==="Bearer "+token&&body.action==="check_in"&&
    body.latitude===31.2&&body.longitude===29.9&&body.accuracy===7&&!("employee_id" in body)));
  assert.ok(attendanceReads.length>=3);
  if(attendanceWorkDateFixture){
    assert.ok(attendanceReads.every(row=>row.workDate==="eq."+fixtureAttendanceDay(row.scope)));
    assert.deepEqual(new Set(attendanceReads.map(row=>row.workDate)),new Set(["eq.2031-01-01","eq.2031-01-02"]));
  }
  assert.ok(attendanceReads.every(row=>row.method==="GET"&&row.employee==="eq."+employee&&row.auth==="Bearer "+token&&/^eq\.\d{4}-\d{2}-\d{2}$/.test(row.workDate)));
  const leaves=page.locator("#employeeLeavesList");
  await leaves.getByText(southLeave,{exact:false}).waitFor();
  assert.doesNotMatch(await leaves.textContent(),/Do not render/);
  await reportsNav.click();await choose(companies[0].name);
  await box.getByText("Fixture North report",{exact:true}).waitFor();
  await attendanceNav.click();
  await leaves.getByText(northLeave,{exact:false}).waitFor();
  assert.ok(!(await leaves.textContent()).includes(southLeave));

  await reportsNav.click();
  holdLeave=true;
  const leaveHeld=new Promise(resolve=>{onLeaveHeld=resolve;});
  await attendanceNav.click();
  await Promise.race([leaveHeld,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Leave fixture not held")),5000))]);
  await reportsNav.click();await choose(companies[1].name);
  await box.getByText("Fixture South report",{exact:true}).waitFor();
  await attendanceNav.click();
  await leaves.getByText(southLeave,{exact:false}).waitFor();
  const delayedLeave=page.waitForResponse(r=>r.url().includes("/rest/v1/employee_days_off")&&
    new URL(r.url()).searchParams.get("company_id")==="eq."+companies[0].id);
  releaseLeave();await (await delayedLeave).finished();
  assert.ok(!(await leaves.textContent()).includes(lateLeave));
  assert.deepEqual(new Set(leaveCalls.map(row=>row.scope)),new Set(companies.map(company=>company.id)));
  assert.ok(leaveCalls.every(row=>row.method==="GET"&&row.employeeFilter==="eq."+employee&&
    row.date==="gte."+cairoDay&&row.auth==="Bearer "+token));
  const requestPanel=page.locator("[data-employee-company-leave-requests]");
  if(leaveRequestFixture){
    await requestPanel.locator("summary").click();
    await requestPanel.getByText("No requests on this page.").waitFor();
    await requestPanel.getByLabel("Leave date").fill(cairoDay);
    await requestPanel.getByLabel("Leave type").selectOption("annual_leave");
    await requestPanel.getByLabel("Optional note").fill("Fixture employee note");
    await requestPanel.getByRole("button",{name:"Review request",exact:true}).click();
    await requestPanel.getByText(/Fixture South.*pending request/).waitFor();
    assert.equal(submitLeaveCalls.length,0);
    await requestPanel.getByRole("button",{name:"Confirm request",exact:true}).click();
    await requestPanel.getByText(/Could not confirm submission/).waitFor();
    assert.equal(submitLeaveCalls.length,1);
    await requestPanel.getByRole("button",{name:"Retry the same request",exact:true}).click();
    await requestPanel.getByText("Request recorded: Pending review",{exact:true}).waitFor();
    await requestPanel.getByRole("listitem").filter({hasText:"Pending review"}).waitFor();
    assert.equal(submitLeaveCalls.length,2);
    assert.deepEqual(submitLeaveCalls[0],submitLeaveCalls[1]);
    assert.equal(recordedLeave.size,1);
    assert.doesNotMatch(await requestPanel.textContent(),/Fixture note not shown/);
    const refreshHistory=requestPanel.getByRole("button",{name:"Refresh request history"});
    const historyStatus=requestPanel.locator("[data-leave-history-status]");
    const held=code=>new Promise(resolve=>{heldLeaveHistory={status:code,onHold:resolve};});
    const transient=held(503);await refreshHistory.click();await transient;
    await historyStatus.getByText(/Refreshing request history/).waitFor();
    assert.equal(await requestPanel.getByRole("listitem").filter({hasText:"Pending review"}).count(),1);
    releaseLeaveHistory();
    await historyStatus.getByText("Refresh failed. Showing the last loaded requests.").waitFor();
    assert.equal(await requestPanel.getByRole("listitem").filter({hasText:"Pending review"}).count(),1);
    const denial=held(403);await refreshHistory.click();await denial;releaseLeaveHistory();
    await historyStatus.getByText("Could not load request history.").waitFor();
    assert.equal(await requestPanel.getByRole("listitem").count(),0);
    await refreshHistory.click();
    await requestPanel.getByRole("listitem").filter({hasText:"Pending review"}).waitFor();
    const delayed=held(200);await refreshHistory.click();await delayed;
    await reportsNav.click();await choose(companies[0].name);
    await box.getByText("Fixture North report",{exact:true}).waitFor();
    await attendanceNav.click();await requestPanel.locator("summary").click();
    await requestPanel.getByText("No requests on this page.").waitFor();
    const lateHistory=page.waitForResponse(r=>r.url().endsWith("/company-employee-leave-requests")&&
      r.request().postDataJSON()?.company_id===companies[1].id&&r.request().postDataJSON()?.action==="list");
    releaseLeaveHistory();await lateHistory;
    assert.doesNotMatch(await requestPanel.textContent(),/Fixture South|Fixture employee note|Pending review/);
  }else assert.equal(await requestPanel.count(),0);
  // Switch a fixture in which only South may start an offsite shift.
  offsiteFixture=true;
  await reportsNav.click();
  if(await page.evaluate(()=>window.teamHubCompanyContextProvider.getSnapshot().gate.companyId)!==companies[0].id)
    await choose(companies[0].name);
  await box.getByText("Fixture North report",{exact:true}).waitFor();
  await attendanceNav.click();
  const offsite=page.locator("#offsiteCheckInButton");
  await offsite.waitFor({state:"hidden"});
  await reportsNav.click();await choose(companies[1].name);
  await box.getByText("Fixture South report",{exact:true}).waitFor();
  await attendanceNav.click();
  if(attendanceWorkDateFixture){
    const notice=page.locator("[data-company-prior-shift-review]");
    const north=companies[0].id,south=companies[1].id;
    const message="A previous shift is still open.";
    await page.evaluate(()=>{
      const real=navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      window.fixtureReviewGpsRequests=0;
      navigator.geolocation.getCurrentPosition=(...args)=>{window.fixtureReviewGpsRequests++;return real(...args);};
    });
    await reportsNav.click();await choose(companies[0].name);
    priorShiftFixture.add(south);
    await choose(companies[1].name);await attendanceNav.click();
    await notice.filter({hasText:message}).waitFor();
    assert.equal(await checkIn.isDisabled(),true);
    await offsite.waitFor({state:"hidden"});
    const writesBefore=attendanceWrites.length;
    await checkIn.dispatchEvent("click");
    await notice.filter({hasText:message}).waitFor();
    assert.equal(attendanceWrites.length,writesBefore);
    assert.equal(await page.evaluate(()=>window.fixtureReviewGpsRequests),0);
    priorShiftFixture.delete(south);
    priorShiftFixture.add(north);holdPriorNorth=true;
    const held=new Promise(resolve=>{onPriorNorthHeld=resolve;});
    await reportsNav.click();await choose(companies[0].name);await attendanceNav.click();
    await Promise.race([held,new Promise((_,reject)=>setTimeout(()=>reject(Error("prior status not held")),5000))]);
    await reportsNav.click();await choose(companies[1].name);await attendanceNav.click();
    await offsite.waitFor();
    const late=page.waitForResponse(r=>r.url().endsWith("/employee-attendance")&&r.request().postDataJSON()?.company_id===north&&
      r.request().postDataJSON()?.action==="status");
    releasePriorNorth();await late;priorShiftFixture.delete(north);
    await notice.waitFor({state:"hidden"});
    assert.equal(await checkIn.isDisabled(),false);
    // State changed after the controls were shown: action preflight must still stop before GPS.
    priorShiftFixture.add(south);
    await checkIn.click();
    await attStatus.filter({hasText:message}).waitFor();
    assert.equal(attendanceWrites.length,writesBefore);
    assert.equal(await page.evaluate(()=>window.fixtureReviewGpsRequests),0);
    priorShiftFixture.delete(south);
    console.log("Attendance earlier-shift UI: no GPS or start, late other-workspace notice discarded, same-day actions continue.");
  }else assert.equal(await page.locator("[data-company-prior-shift-review]").count(),0);
  const shiftStart=attendanceWrites.length;
  await offsite.click();
  await attStatus.getByText("Recorded offsite_check_in",{exact:false}).waitFor();
  await offsite.waitFor({state:"hidden"});
  for(const [id,action] of [["#breakStartButton","break_start"],["#breakEndButton","break_end"],["#checkOutButton","check_out"]]){
    await page.locator(id).click();
    await attStatus.getByText("Recorded "+action,{exact:false}).waitFor();
  }
  assert.deepEqual(attendanceWrites.slice(shiftStart).map(x=>x.body.action),["offsite_check_in","break_start","break_end","check_out"]);
  assert.ok(attendanceWrites.slice(shiftStart).every(({body,auth})=>auth==="Bearer "+token&&body.company_id===companies[1].id&&
    body.latitude===null&&body.longitude===null&&body.accuracy===null));
  assert.equal(offsiteRecords.has(companies[0].id),false);
  offsiteFixture=false;
  // Move back before checking that THIS workspace's role change closes its shell.
  await reportsNav.click();await choose(companies[0].name);
  await box.getByText("Fixture North report",{exact:true}).waitFor();
  if(initialReportFixture){
    firstReportMode=true;
    const first=page.locator("[data-company-employee-initial-report]");
    const linkedRows=first.locator("[data-linked-report-customers]");
    if(linkedReportFixture){
      // Rerender the North report tab so it sees the synthetic missing report.
      await attendanceNav.click();await reportsNav.click();
      await first.locator("summary").click();
      await linkedRows.locator("[data-add-linked-customer]").click();
      await linkedRows.locator('option[value="1"]').waitFor({state:"attached"});
      await linkedRows.getByLabel("Customer phone").fill("01000000009");
      await first.locator('[data-report-count="interested"]').fill("19");
    }
    await choose(companies[1].name);
    await box.getByText("No report submitted today.").waitFor();
    const south=companies[1].id;
    const offText="Reporting is turned off for this company.";
    const unknownText="Could not verify reporting is enabled.";
    const refreshEditor=first.locator("[data-refresh-initial-report]");
    const sendEditor=first.locator("[data-confirm-initial-report]");
    reportModules.set(south,"off");
    await first.locator("summary").click();
    await first.getByRole("status").filter({hasText:offText}).waitFor();
    await sendEditor.waitFor({state:"hidden"});
    await box.getByText("No report submitted today.").waitFor();
    assert.equal(firstReportCalls.length,0);
    for(const [mode,hint] of [["missing",offText],["wrong",unknownText],["error",unknownText]]){
      reportModules.set(south,mode);
      await refreshEditor.click();
      await first.getByRole("status").filter({hasText:hint}).waitFor();
      await sendEditor.waitFor({state:"hidden"});
    }
    const held=new Promise(resolve=>{onReportModuleHeld=resolve;});
    holdReportModule=true;
    await refreshEditor.click();await held;
    await choose(companies[0].name);
    await choose(companies[1].name);
    const late=page.waitForResponse(r=>r.url().includes("/rest/v1/company_enabled_modules")&&r.status()===200);
    releaseReportModule();await late;
    await sendEditor.waitFor({state:"hidden"});
    assert.equal(await first.getByLabel("Notes",{exact:true}).inputValue(),"");
    assert.equal(reportCatalogReads.includes(south),false);
    reportModules.delete(south);
    await first.locator("summary").click();
    await first.getByText(/Campaign: Fixture South campaign/).waitFor();
    const unsent=first.locator('[data-report-count="interested"]');
    assert.equal(await unsent.inputValue(),"0");
    await unsent.fill("31");
    await first.getByLabel("Notes",{exact:true}).fill("Unsaved sensitive text");
    await first.locator("[data-refresh-initial-report]").click();
    const restored=first.locator("[data-report-counts-restored]");
    await restored.getByText(/Unsaved counts restored/).waitFor();
    assert.equal(await unsent.inputValue(),"31");
    assert.equal(await first.getByLabel("Notes",{exact:true}).inputValue(),"");
    await attendanceNav.click();await reportsNav.click();
    await first.locator("summary").click();
    await restored.getByText(/Unsaved counts restored/).waitFor();
    assert.equal(await unsent.inputValue(),"31");
    assert.equal(await first.getByLabel("Notes",{exact:true}).inputValue(),"");
    const savedDraft=await page.evaluate(()=>Object.keys(localStorage).some(key=>(localStorage.getItem(key)??"").includes("Unsaved sensitive text")));
    assert.equal(savedDraft,false);
    const fill=async()=>{
      await first.locator('[data-report-count="interested"]').fill("3");
      await first.locator('[data-report-count="no_reply"]').fill("2");
      await first.locator('[data-report-count="not_interested"]').fill("1");
      await first.getByLabel("Notes",{exact:true}).fill("Fixture first report note");
      if(linkedReportFixture){
        assert.equal(await linkedRows.locator("[data-linked-report-customer]").count(),0);
        await linkedRows.locator("[data-add-linked-customer]").click();
        assert.equal(await linkedRows.locator('option[value="1"]').count(),0);
        assert.equal(await linkedRows.getByLabel("Customer phone").inputValue(),"");
        await linkedRows.getByLabel("Customer phone").fill("01000000001");
        await linkedRows.locator("[data-approved-report-app]").selectOption("2");
        await linkedRows.locator("[data-approved-report-amount]").fill("25.50");
      }
    };
    await fill();
    assert.equal(firstReportCalls.length,0);
    const send=first.locator("[data-confirm-initial-report]");
    page.once("dialog",dialog=>dialog.dismiss());await send.click();
    assert.equal(firstReportCalls.length,0);
    page.once("dialog",async dialog=>{
      assert.match(dialog.message(),/Fixture South · Fixture South campaign/);
      await dialog.accept();
    });
    await send.click();
    if(linkedReportFixture){
      await first.getByRole("status").filter({hasText:"Submission unconfirmed."}).waitFor();
      await send.waitFor({state:"hidden"});
      assert.equal(firstReportCalls.length,1);
      await first.locator("[data-refresh-initial-report]").click();
      await fill();
      page.once("dialog",d=>d.accept());await send.click();
    }
    await first.getByRole("status").filter({hasText:"Today’s report was submitted."}).waitFor();
    await box.getByText("Fixture first report note",{exact:true}).waitFor();
    const expected={company_id:companies[1].id,campaign_id:campaigns[1],report_date:cairoDay,
      total_messages:linkedReportFixture?7:6,interested:3,no_reply:2,not_interested:1,with_them:linkedReportFixture?1:0,
      notes:"Fixture first report note",...(linkedReportFixture?{customers:[{phone:"01000000001",whatsapp_username:null,is_foreign:false,
        notes:null,apps:[{application_type_id:"2",amount:25.5}]}]}:{})};
    assert.ok(reportModuleReads.every(id=>companies.some(c=>c.id===id)));
    assert.deepEqual(firstReportCalls,linkedReportFixture?[expected,expected]:[expected]);
    await send.waitFor({state:"hidden"});
    if(editReportFixture){
      const refresh=first.locator("[data-refresh-initial-report]");
      const locked=first.locator("[data-report-locked-customer-count]");
      await refresh.click();await locked.filter({hasText:/1$/}).waitFor();
      reportModules.set(south,"off");
      page.once("dialog",d=>d.accept());await send.click();
      await first.getByRole("status").filter({hasText:offText}).waitFor();
      await send.waitFor({state:"hidden"});
      await box.getByText("Fixture first report note",{exact:true}).waitFor();
      assert.equal(reportEditCalls.length,0);
      reportModules.delete(south);
      console.log("Report editor module gate: missing, disabled, error, foreign row, late workspace reply and disable before edit all stay read only.");

      await refresh.click();await locked.filter({hasText:/1$/}).waitFor();
      await linkedRows.waitFor({state:"hidden"});
      const field=first.locator('[data-report-count="interested"]');
      assert.equal(await field.inputValue(),"3");
      await field.fill("13");
      await refresh.click();
      await restored.getByText(/Unsaved counts restored/).waitFor();
      assert.equal(await field.inputValue(),"13");
      await field.fill("4");page.once("dialog",d=>d.accept());await send.click();
      await first.getByRole("status").filter({hasText:"Edit unconfirmed."}).waitFor();
      await send.waitFor({state:"hidden"});
      assert.equal(reportEditCalls.length,1);
      await refresh.click();await field.fill("4");
      await first.getByLabel("Notes",{exact:true}).fill("Fixture corrected report");
      page.once("dialog",d=>d.accept());await send.click();
      await first.getByRole("status").filter({hasText:"Today’s report was updated."}).waitFor();
      await box.getByText("Fixture corrected report",{exact:true}).waitFor();
      assert.equal(reportEditCalls.length,2);
      assert.equal(reportEditCalls[1].revision,"1");
      assert.equal(reportEditCalls[1].total_messages,8);
      assert.equal(submittedFirstReport.with_them,1);
      assert.equal(submittedFirstReport.customers.length,1);
    }
    firstReportMode=false;
    await choose(companies[0].name);
    await box.getByText("Fixture North report",{exact:true}).waitFor();
    assert.doesNotMatch(await first.textContent(),/Today’s report was submitted/);
  }
  // If the selected tenant role changes, the prior role's shell and data
  // must close, even when this identity is a legacy global owner.
  northRole="admin";
  await page.evaluate(()=>window.teamHubCompanyContextProvider.revalidate());
  await login.waitFor();
  await page.waitForFunction(async()=>!(await window.db.auth.getSession()).data.session);
  assert.equal(await dashboard.isHidden(),true);
  assert.equal(await page.locator("#dashboardSection").isHidden(),true);

  northRole="member";
  await loginWith("FixtureOnly123");
  await entry.getByRole("button",{name:companies[0].name,exact:true}).click();
  await dashboard.waitFor();
  assert.deepEqual(unscopedStartup,[]);
  await page.clock.install();
  contextUnavailable=true;
  const beforeOutage=contextCalls.length;
  await page.evaluate(()=>window.teamHubCompanyContextProvider.revalidate());
  assert.deepEqual(contextCalls.slice(beforeOutage),[companies[0].id]);
  assert.equal(await dashboard.isVisible(),true);
  assert.equal(await page.evaluate(()=>window.teamHubCompanyContextProvider.getSnapshot().gate.companyId),companies[0].id);
  contextUnavailable=false;
  contextDenied=true;
  // Advance beyond the debounce without slowing down the full-browser suite.
  await page.clock.fastForward(5001);
  const beforeFocus=contextCalls.length;
  await page.evaluate(()=>{
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await login.waitFor();
  assert.deepEqual(contextCalls.slice(beforeFocus),[companies[0].id]);
  await login.waitFor();
  await page.waitForFunction(async()=>!(await window.db.auth.getSession()).data.session);
  await page.waitForFunction(()=>window.APP?.profile===null);
  assert.equal(await dashboard.isHidden(),true);
  assert.match((await message.textContent())??"",/suspended|تم إيقاف/);
  await selector.waitFor({state:"hidden"});
  assert.equal(await box.isHidden(),true);
  assert.equal((await box.textContent())?.trim(),"");
  assert.equal((await customers.textContent())?.trim(),"");
  assert.doesNotMatch(await ratings.textContent(),/private feedback/);
  assert.equal((await leaves.textContent())?.trim(),"");
  if(leaveRequestFixture)await requestPanel.waitFor({state:"hidden"});
  assert.ok(intercepted.every(url=>!url.includes(".supabase.co")));
  await page.evaluate(()=>window.db.auth.signOut({scope:"local"}));
  await page.addInitScript(()=>{
    localStorage.setItem("el_lithy_locale_last","en");
    localStorage.setItem("el_lithy_locale_guest","en");
  });
  inviteScenario=true;contextDenied=contextUnavailable=loginBlocked=false;northRole="member";
  await page.goto(appOrigin+"/invite?token="+(inviteLinkFixture?fixtureInvite:expiredInvite),{waitUntil:"domcontentloaded"});
  const invitePanel=page.locator("[data-company-invite-link]");
  await page.waitForFunction(()=>location.pathname==="/invite"&&location.search==="");
  if(!inviteLinkFixture)assert.equal(await invitePanel.count(),0);
  if(inviteLinkFixture){
    await invitePanel.getByText(/Sign in with the account|سجّل دخولك بالحساب|For your first company/).waitFor().catch(async error=>{
      throw new Error("Invite login hint was not visible: "+await invitePanel.textContent().catch(()=>"panel missing"),{cause:error});
    });
    assert.deepEqual(inviteRequests,[]);
    assert.doesNotMatch(await invitePanel.textContent(),new RegExp(fixtureInvite));
    await loginWith("FixtureOnly123");
    const acceptInvite=invitePanel.getByRole("button",{name:"Accept invitation"});
    await acceptInvite.waitFor();
    assert.deepEqual(inviteRequests,[]); // Opening the URL or signing in never accepts silently.
    await acceptInvite.click();
    await invitePanel.getByText(/Invitation accepted. The company is available/).waitFor();
    assert.deepEqual(inviteRequests,[{valid:true,keys:["action","token"],action:"accept"}]);
    await invitePanel.getByRole("button",{name:"Open the company"}).click();
    await invitePanel.waitFor({state:"detached"});
    await page.waitForFunction(expected=>window.teamHubCompanyContextProvider?.getSnapshot()?.gate?.companyId===expected,companies[1].id);
    await page.goto(appOrigin+"/invite?token="+expiredInvite,{waitUntil:"domcontentloaded"});
    await invitePanel.getByRole("button",{name:"Accept invitation"}).click();
    await invitePanel.getByText(/invitation is no longer available/).waitFor();
    assert.equal(await invitePanel.getByRole("button",{name:"Accept invitation"}).count(),0);
    assert.equal(inviteRequests.length,2);
    assert.equal(new URL(page.url()).search,"");
  }
  if(firstInviteFixture){
    await page.evaluate(()=>window.db.auth.signOut({scope:"local"}));
    await page.goto(appOrigin+"/invite?token="+firstInviteToken,{waitUntil:"domcontentloaded"});
    const first=page.locator("[data-company-invite-link]");
    const password=first.getByLabel("Account password"),accept=first.getByRole("button",{name:"Verify and accept first invitation"});
    await first.getByLabel("Invited email").fill(firstUser.email);
    await password.fill("WrongInviteFixture");
    assert.equal(tempLoginCount,0);assert.deepEqual(firstRequests,[]);
    await accept.click();
    await first.getByText("Could not verify the invited account.",{exact:true}).waitFor();
    assert.equal(await password.inputValue(),"");
    tempNeedsMfa=true;
    await password.fill("InviteFixtureOnly123");await accept.click();
    await first.getByText(/requires additional verification/).waitFor();
    assert.deepEqual(firstRequests,[]);
    tempNeedsMfa=false;
    await password.fill("InviteFixtureOnly123");await accept.click();
    await first.getByText("First company invitation accepted.",{exact:true}).waitFor();
    assert.deepEqual(firstRequests,[{bearer:true,keys:["action","token"],exact:true}]);
    assert.equal(tempLoginCount,3);assert.equal(tempLogoutCount,2);
    assert.deepEqual(await page.evaluate(async temporary=>({
      session:(await window.db.auth.getSession()).data.session,
      provider:window.teamHubCompanyContextProvider.getSnapshot().authStatus,
      saved:[localStorage,sessionStorage].some(store=>Object.keys(store).some(key=>
        key.includes("teamhub-first-invite")||(store.getItem(key)??"").includes(temporary))),
    }),temporaryToken),{session:null,provider:"unauthenticated",saved:false});
    assert.equal(new URL(page.url()).search,"");
    assert.equal(await dashboard.isHidden(),true);
    await first.getByText("You can now sign in normally.",{exact:true}).waitFor();
  }
  await page.evaluate(()=>window.db.auth.signOut({scope:"local"}));
  inviteScenario=false;contextDenied=contextUnavailable=loginBlocked=false;leadScenario=true;
  await page.goto(appOrigin,{waitUntil:"domcontentloaded"});
  await loginWith("FixtureOnly123");
  const lead=page.locator("#teamLeaderDashboardSection");
  await entry.getByRole("button",{name:companies[0].name,exact:true}).click();
  if(!leadDashboardFixture){
    await page.locator("#message").getByText(/does not have a dashboard yet/).waitFor();
    assert.equal(await lead.isHidden(),true);assert.deepEqual(leadCalls,[]);
  }else{
    await lead.getByRole("heading",{name:"Team leader dashboard"}).waitFor();
    await lead.getByRole("button",{name:/Fixture North one/}).waitFor();
    assert.equal(await dashboard.isHidden(),true);
    assert.equal(await page.locator("#dashboardSection").isHidden(),true);
    assert.deepEqual(leadOtherReads,[]); // No legacy profile, employee, sales or manager data requests.
    holdLead=true;const held=new Promise(resolve=>{onLeadHeld=resolve;});
    await lead.getByRole("button",{name:/Fixture North one/}).click();
    await Promise.race([held,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Roster response was not held")),5000))]);
    await lead.getByRole("button",{name:/Fixture North two/}).click();
    await lead.getByText("Fixture North two member",{exact:true}).waitFor();
    const dateInput=lead.getByLabel("Attendance work date",{exact:true}),
      showCounts=lead.getByRole("button",{name:"Show attendance summary",exact:true});
    if(!leadAttendanceFixture)assert.equal(await dateInput.count(),0);
    if(leadAttendanceFixture){
      assert.equal(await dateInput.inputValue(),"");assert.equal(await showCounts.isDisabled(),true);
      await dateInput.fill("2026-12-11");
      assert.deepEqual(attendanceLeadCalls,[]);
      await showCounts.click();
      await lead.getByText("Checked in: 2",{exact:true}).waitFor();
      await dateInput.fill("2026-12-10");
      assert.equal(await lead.getByText("Checked in: 2",{exact:true}).count(),0);
      holdLeaderCounts=true;const entered=new Promise(resolve=>{leaderCountsHeld=resolve;});
      await showCounts.click();
      await Promise.race([entered,new Promise((_,reject)=>setTimeout(()=>reject(Error("Attendance summary was not held")),5000))]);
    }
    await lead.getByLabel("Workspace").selectOption(companies[1].id);
    await lead.getByRole("button",{name:/Fixture South only/}).click();
    await lead.getByText("Fixture South only member",{exact:true}).waitFor();
    if(leadAttendanceFixture){
      const pending=page.waitForResponse(r=>r.url().endsWith("read_company_team_leader_attendance_summary")&&
        r.request().postDataJSON()?.p_company_id===companies[0].id&&r.request().postDataJSON()?.p_work_date==="2026-12-10");
      releaseLeaderCounts();await (await pending).finished();
      assert.equal(await dateInput.inputValue(),"");
      assert.equal(await lead.getByText("Checked in: 4",{exact:true}).count(),0);
      await dateInput.fill("2026-12-11");await showCounts.click();
      await lead.getByText("Attendance summary is unavailable.",{exact:true}).waitFor();
      assert.deepEqual(attendanceLeadCalls.map(x=>x.p_team_id),[leadTeams[1],leadTeams[1],leadTeams[2]]);
    }
    const old=page.waitForResponse(r=>r.url().endsWith("list_company_team_leader_members")&&r.request().postDataJSON()?.p_team_id===leadTeams[0]);
    releaseLead();await old;
    assert.doesNotMatch(await lead.textContent(),/Fixture North one member|Fixture North two member/);
    assert.deepEqual(leadOtherReads,[]);
    leadRevoked=true;
    await page.evaluate(()=>window.teamHubCompanyContextProvider.revalidate());
    await lead.waitFor({state:"hidden"});
    assert.doesNotMatch(await lead.textContent(),/Fixture South only member/);
    assert.equal(await dashboard.isHidden(),true);
    assert.equal(await page.locator("#dashboardSection").isHidden(),true);
  }
  await page.goto(appOrigin+"/platform-registry",{waitUntil:"domcontentloaded"});
  const registry=page.locator("[data-platform-registry]");
  const contextCountBefore=contextCalls.length;
  if(!platformRegistryFixture){
    await registry.getByText(/registry is not enabled/).waitFor();
    assert.equal(await registry.locator("form").count(),0);
  }else{
    const go=async kind=>{
      await registry.getByLabel("Verified email").fill(`${kind}@registry.example.invalid`);
      await registry.getByLabel("Password",{exact:true}).fill("FixtureRegistryOnly123");
      await registry.getByRole("button",{name:"Verify and open registry"}).click();
    };
    for(const kind of ["owner","member"]){
      await go(kind);
      await registry.getByText("This account cannot access the platform registry.",{exact:true}).waitFor();
      assert.doesNotMatch(await registry.textContent(),/Fixture North|Fixture South/);
    }
    portalMfa=true;await go("platform");
    await registry.getByText("This account requires additional verification.",{exact:true}).waitFor();
    assert.equal(portalCalls.length,2);
    portalMfa=false;await go("platform");
    await registry.getByText("Fixture North",{exact:true}).waitFor();
    await registry.getByText("Fixture South",{exact:true}).waitFor();
    assert.match(await registry.textContent(),/Suspended/);
    assert.doesNotMatch(await registry.textContent(),/77/);
    assert.equal(await page.locator("#employeeDashboardSection").isHidden(),true);
    assert.equal(await page.locator("#dashboardSection").isHidden(),true);
    assert.deepEqual(await page.evaluate(async()=>({
      primary:(await window.db.auth.getSession()).data.session,
      provider:typeof window.teamHubCompanyContextProvider,
      saved:[localStorage,sessionStorage].some(storage=>Object.keys(storage).some(key=>key.includes("teamhub-platform"))),
    })),{primary:null,provider:"undefined",saved:false});
    portalRevoked=true;
    await registry.getByRole("button",{name:"Refresh",exact:true}).click();
    await registry.getByText("This account cannot access the platform registry.",{exact:true}).waitFor();
    assert.doesNotMatch(await registry.textContent(),/Fixture North|Fixture South/);
    assert.equal(portalCalls.every(row=>Object.keys(row.payload).length===0),true);
  }
  assert.equal(contextCalls.length,contextCountBefore);
  // Separate browser context: real SDK persists this synthetic session until
  // the employee clicks the app button, then reload must remain signed out.
  leadScenario=leadRevoked=contextDenied=contextUnavailable=loginBlocked=inviteScenario=false;
  northRole="member";
  const clean=await browser.newContext({serviceWorkers:"block"});
  await clean.addInitScript(()=>{
    window.TEAMHUB_COMPANY_WORK_SCHEDULE_ENABLED=true;
    window.TEAMHUB_COMPANY_TEAMS_NAV_ENABLED=true;
    window.TEAMHUB_COMPANY_DEPARTMENTS_NAV_ENABLED=true;
    window.TEAMHUB_COMPANY_MANAGER_SALES_ENABLED=true;
  });
  await clean.route("**/*",route=>{
    const url=route.request().url();
    if(url==="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2")return route.fulfill({body:sdk,contentType:"text/javascript"});
    return [appOrigin,backendOrigin].includes(new URL(url).origin)?route.continue():route.abort();
  });
  const employeePage=await clean.newPage();employeePage.setDefaultTimeout(8000);
  await employeePage.goto(appOrigin,{waitUntil:"domcontentloaded"});
  const employeeShell=employeePage.locator("#employeeDashboardSection");
  await employeePage.locator("#username").fill("fixture");
  await employeePage.locator("#password").fill("FixtureOnly123");
  await employeePage.locator("#loginButton").click();
  await employeePage.locator("[data-company-dashboard-entry]").getByRole("button",{name:companies[0].name,exact:true}).click();
  await employeeShell.waitFor();
  assert.equal(await employeePage.locator('[data-nav="workschedule"]').count(),0);
  await employeePage.evaluate(()=>window.showSection("companyWorkScheduleSection"));
  const employeeDeniedSchedule=employeePage.locator("#companyWorkScheduleSection");
  assert.equal(await employeeDeniedSchedule.isHidden(),true);
  assert.equal(await employeeDeniedSchedule.textContent(),"");
  await employeePage.evaluate(()=>window.showSection("companyTeamsSection"));
  const employeeDeniedTeams=employeePage.locator("#companyTeamsSection");
  assert.equal(await employeeDeniedTeams.isHidden(),true);
  assert.equal(await employeeDeniedTeams.textContent(),"");
  assert.equal(await employeePage.locator('[data-nav="companyteams"]').count(),0);
  await employeePage.evaluate(()=>window.showSection("companyDepartmentsSection"));
  assert.equal(await employeePage.locator("#companyDepartmentsSection").isHidden(),true);
  assert.equal(await employeePage.locator('[data-nav="companydepartments"]').count(),0);
  assert.equal(deptReads.length,0);
  await employeePage.evaluate(()=>window.showSection("salesManagementSection"));
  assert.equal(await employeePage.locator("#salesManagementSection").isHidden(),true);
  assert.equal(await employeePage.locator('[data-nav="sales"]').count(),0);
  assert.equal(managerSalesReads.length,0);
  await employeePage.locator('[data-etab="account"]').click();
  const deviceLocale=employeePage.locator("#employeeDeviceLocale"),deviceTheme=employeePage.locator("#employeeDeviceTheme");
  const beforeDeviceWrites=fixtureMetadataWrites.length;
  await employeePage.evaluate(other=>{
    localStorage.setItem("teamhub_locale_this_device_"+other,"en");
    localStorage.setItem("teamhub_theme_this_device_"+other,"light");
  },firstUser.id===employee?"fixture-other-account":firstUser.id);
  await deviceTheme.selectOption("dark");
  await employeePage.waitForFunction(()=>document.body.dataset.theme==="dark");
  await deviceLocale.selectOption("ar");
  await employeePage.waitForFunction(()=>document.documentElement.lang==="ar"&&document.documentElement.dir==="rtl");
  assert.equal(fixtureMetadataWrites.length,beforeDeviceWrites);
  assert.deepEqual(await employeePage.evaluate(other=>[
    localStorage.getItem("teamhub_locale_this_device_"+other),
    localStorage.getItem("teamhub_theme_this_device_"+other)
  ],firstUser.id===employee?"fixture-other-account":firstUser.id),["en","light"]);
  await employeePage.reload({waitUntil:"domcontentloaded"});
  const restoredChoice=employeePage.locator("[data-company-dashboard-entry]").getByRole("button",{name:companies[0].name,exact:true});
  await employeeShell.or(restoredChoice).first().waitFor();
  assert.equal(await employeePage.evaluate(async()=>(await window.db.auth.getSession()).data.session?.user?.id),employee);
  if(await restoredChoice.isVisible())await restoredChoice.click();
  await employeeShell.waitFor();
  await employeePage.waitForFunction(()=>document.documentElement.lang==="ar"&&document.body.dataset.theme==="dark");
  await employeePage.locator('[data-etab="account"]').click();
  assert.equal(await deviceLocale.inputValue(),"ar");
  assert.equal(await deviceTheme.inputValue(),"dark");
  assert.equal(fixtureMetadataWrites.length,beforeDeviceWrites);
  const logout=employeePage.locator("#employeeLogoutButton");
  const startLogoutCalls=employeeLogoutScopes.length;
  failEmployeeLogout=true; // The pinned SDK still clears the local session.
  await logout.click();
  await employeePage.locator("#message").getByText(/Signed out on this device|تم تسجيل الخروج بنجاح/).waitFor();
  await employeeShell.waitFor({state:"hidden"});
  assert.deepEqual(employeeLogoutScopes.slice(startLogoutCalls),["local"]);
  failEmployeeLogout=false;
  assert.deepEqual(await employeePage.evaluate(async()=>({
    session:(await window.db.auth.getSession()).data.session,user:window.APP.profile
  })),{session:null,user:null});
  await employeePage.reload({waitUntil:"domcontentloaded"});
  await employeePage.locator("#loginForm").waitFor();
  await employeePage.waitForFunction(()=>window.teamHubCompanyContextProvider?.getSnapshot()?.authStatus==="unauthenticated");
  assert.equal(await employeeShell.isHidden(),true);
  await clean.close();

  // Exercise the actual manager menu, not just a standalone roster fixture.
  contextDenied=contextUnavailable=false;
  northRole="admin";staffScenario=true;
  const managerContext=await browser.newContext({serviceWorkers:"block"});
  await managerContext.addInitScript(()=>{
    window.TEAMHUB_COMPANY_STAFF_ROSTER_ENABLED=true;
    window.TEAMHUB_COMPANY_WORK_SCHEDULE_ENABLED=true;
    window.TEAMHUB_COMPANY_TEAMS_NAV_ENABLED=true;
    window.TEAMHUB_COMPANY_DEPARTMENTS_NAV_ENABLED=true;
    window.TEAMHUB_COMPANY_MANAGER_SALES_ENABLED=true;
    window.TEAMHUB_COMPANY_TEAM_CREATE_ENABLED=true;
    window.TEAMHUB_COMPANY_LEAVE_REVIEW_ENABLED=true;
    window.TEAMHUB_COMPANY_LEAVE_APPROVAL_ENABLED=true;
    window.TEAMHUB_COMPANY_STAFF_INVITATION_ENABLED=true;
    window.TEAMHUB_COMPANY_PENDING_STAFF_INVITATIONS_ENABLED=true;
    window.TEAMHUB_COMPANY_REVOKE_PENDING_STAFF_INVITATIONS_ENABLED=true;
    window.TEAMHUB_COMPANY_INVITE_LINKS_ENABLED=true;
    window.TEAMHUB_COMPANY_MANAGER_WORKSPACE_PICKER_ENABLED=true;
    window.TEAMHUB_COMPANY_MANAGER_REPORTS_ENABLED=true;
    window.TEAMHUB_COMPANY_MANAGER_MONTHLY_REPORT_ENABLED=true;
    window.TEAMHUB_COMPANY_MANAGER_CUSTOMERS_ENABLED=true;
    window.TEAMHUB_COMPANY_MANAGER_CAMPAIGNS_ENABLED=true;
  });
  const managerPage=await managerContext.newPage();managerPage.setDefaultTimeout(8000);
  await managerPage.route("**/*",route=>{
    const url=route.request().url();
    if(url==="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2")return route.fulfill({body:sdk,contentType:"text/javascript"});
    return [appOrigin,backendOrigin].includes(new URL(url).origin)?route.continue():route.abort();
  });
  await managerPage.goto(appOrigin,{waitUntil:"domcontentloaded"});
  await managerPage.locator("#username").fill("fixture");
  await managerPage.locator("#password").fill("FixtureOnly123");
  await managerPage.locator("#loginButton").click();
  await managerPage.locator("[data-company-dashboard-entry]").getByRole("button",{name:companies[0].name,exact:true}).click();
  const managerNav=managerPage.locator('#mgrSidebar [data-nav="employees"]');
  const staff=managerPage.locator("#companyStaffSection"), roster=staff.locator("[data-company-staff-roster]");
  await managerNav.waitFor({state:"attached"});
  // The drawer may be closed on the fixture viewport; invoke the rendered menu action.
  await managerNav.evaluate(button=>button.click());
  await staff.waitFor();
  assert.equal(await managerPage.locator("#employeesSection").isHidden(),true);
  assert.equal(await managerPage.locator("#empEditCard").isHidden(),true);
  await roster.locator(":scope > summary").click();
  await roster.getByText(/Fixture North directory member/).waitFor();
  assert.equal(await roster.getByRole("button",{name:/^Edit /}).count(),0);
  const staffInvite=roster.locator("[data-company-staff-invitation]");
  await staffInvite.locator("summary").click();
  const staffInviteEmail=staffInvite.getByLabel("Employee email");
  const staffInviteResult=staffInvite.getByLabel("Invitation link");
  await staffInviteEmail.fill("candidate@example.invalid");
  managerPage.once("dialog",async dialog=>{
    assert.match(dialog.message(),/Fixture North\ncandidate@example.invalid/);
    await dialog.accept();
  });
  await staffInvite.getByRole("button",{name:"Review and create link"}).click();
  await staffInviteResult.waitFor();
  assert.equal(await staffInviteResult.inputValue(),appOrigin+"/invite?token="+fixtureInvite);
  assert.deepEqual(staffInviteCalls,[companies[0].id]);
  const pendingInviteBox=roster.locator("[data-company-staff-pending-invitations]");
  assert.equal(pendingInviteReads.length,0);
  await pendingInviteBox.locator("summary").click();
  await pendingInviteBox.getByText(/north-1@example.invalid/).waitFor();
  assert.equal(await pendingInviteBox.locator("li").count(),25);
  await pendingInviteBox.getByRole("button",{name:"Next",exact:true}).click();
  await pendingInviteBox.getByText(/north-26@example.invalid/).waitFor();
  assert.equal(await pendingInviteBox.locator("li").count(),1);
  assert.equal(await pendingInviteBox.getByRole("button",{name:"Next",exact:true}).isHidden(),true);
  const cancelPending=pendingInviteBox.getByRole("button",{name:"Cancel invitation",exact:true});
  managerPage.once("dialog",async dialog=>{
    assert.match(dialog.message(),/north-26@example.invalid in Fixture North/);
    await dialog.dismiss();
  });
  await cancelPending.click();
  assert.equal(pendingRevocations.length,0);
  managerPage.once("dialog",dialog=>dialog.accept());
  await cancelPending.click();
  await pendingInviteBox.getByText("Invitation cancelled.",{exact:true}).waitFor();
  assert.equal(await pendingInviteBox.locator("li").count(),0);
  assert.deepEqual(pendingRevocations,[{scope:companies[0].id,id:staffInviteId(companies[0].id,1,0)}]);
  holdPendingInvites=true;
  const heldInvites=new Promise(resolve=>{onPendingInvitesHeld=resolve;});
  await pendingInviteBox.getByRole("button",{name:"Refresh invitations"}).click();
  await Promise.race([heldInvites,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Invitation fixture not held")),5000))]);
  await pendingInviteBox.locator("summary").click();
  releasePendingInvites();
  assert.equal(await pendingInviteBox.locator("li").count(),0);
  await managerPage.waitForFunction(()=>document.querySelector("[data-company-staff-pending-invitations] [role=status]")?.textContent==="");
  const teamNav=managerPage.locator('#mgrSidebar [data-nav="companyteams"]');
  const teamsSection=managerPage.locator("#companyTeamsSection");
  await teamNav.evaluate(button=>button.click());
  await teamsSection.getByRole("heading",{name:"Fixture North Operations"}).waitFor();
  assert.equal(await managerPage.locator("#settingsSection").isHidden(),true);
  assert.equal(await teamsSection.getByText("Active staff names").count(),0);
  await teamsSection.getByLabel("Team name",{exact:true}).fill("North support");
  await teamsSection.getByRole("button",{name:"Create team",exact:true}).click();
  await teamsSection.getByText("Team created.",{exact:true}).waitFor();
  await teamsSection.getByRole("heading",{name:"North support"}).waitFor();
  assert.deepEqual(managerTeamCreates,[{action:"create_team",company_id:companies[0].id,name:"North support",description:null}]);
  const preTeamRefresh=managerTeamReads.length,legacyBeforeTeamRefresh=unscopedStartup.length;
  await managerPage.evaluate(()=>window.ELRefreshCurrentView());
  await teamsSection.getByRole("heading",{name:"North support"}).waitFor();
  assert.equal(managerTeamReads.length,preTeamRefresh+1);
  assert.equal(unscopedStartup.length,legacyBeforeTeamRefresh,"Tenant refresh must not read global legacy settings");
  const deptNav=managerPage.locator('#mgrSidebar [data-nav="companydepartments"]');
  const deptSection=managerPage.locator("#companyDepartmentsSection");
  await deptNav.evaluate(button=>button.click());
  await deptSection.getByRole("heading",{name:"North department 1",exact:true}).waitFor();
  assert.equal(await deptSection.getByRole("heading",{name:"North department 31",exact:true}).count(),0);
  assert.equal(deptReads.some(r=>r.section),false,"Fields must load only when opened");
  await deptSection.getByRole("button",{name:"Next",exact:true}).click();
  await deptSection.getByRole("heading",{name:"North department 31",exact:true}).waitFor();
  assert.equal(await deptSection.getByRole("button",{name:"Next",exact:true}).count(),0);
  await deptSection.getByRole("button",{name:"Previous",exact:true}).click();
  const firstFields=deptSection.getByRole("heading",{name:"North department 1",exact:true}).locator("..").locator("summary");
  const fieldsHeld=new Promise(resolve=>{onDeptFieldsHeld=resolve;});
  holdDeptFields=true;
  await firstFields.click();
  await fieldsHeld;
  const fieldResponse=managerPage.waitForResponse(r=>r.url().includes("company_custom_department_fields")&&r.status()===400);
  await firstFields.click();
  releaseDeptFields();
  await (await fieldResponse).finished();
  assert.equal(await deptSection.getByText("Department fields could not load.").count(),0);
  await firstFields.click();
  await deptSection.getByText("North reference",{exact:true}).waitFor();
  assert.equal(await deptSection.locator("form,input,textarea").count(),0);
  assert.ok(deptReads.some(r=>r.offset===30&&r.limit===31));
  const dayOffNav=managerPage.locator('#mgrSidebar [data-nav="daysoff"]');
  const dayOff=managerPage.locator("#employeeDaysOffSection"),dayOffStatus=dayOff.locator("#dayOffStatus");
  failManagerLeave=true;
  await dayOffNav.evaluate(button=>button.click());
  await dayOffStatus.getByText("Company leave could not load. Reopen this screen to try again.",{exact:true}).waitFor();
  assert.doesNotMatch(await dayOff.textContent(),/Private manager leave fixture detail|Fixture North directory member/);
  await dayOffNav.evaluate(button=>button.click());
  await dayOff.locator("#dayOffTableBody").getByText("Fixture North directory member",{exact:true}).waitFor();
  const managerLeaveHeld=new Promise(resolve=>{onManagerLeaveHeld=resolve;});
  holdManagerLeave=true;
  await dayOffNav.evaluate(button=>button.click());
  await managerLeaveHeld;
  await managerNav.evaluate(button=>button.click());
  await dayOff.waitFor({state:"hidden"});
  const rosterCountAfterLeaving=staffCalls.length;
  const leaveResponse=managerPage.waitForResponse(r=>r.url().includes("employee_days_off")&&r.status()===400);
  releaseManagerLeave();
  await (await leaveResponse).finished();
  await managerPage.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(staffCalls.length,rosterCountAfterLeaving,"Closed leave view must not continue loading roster/history");
  assert.equal(await dayOffStatus.textContent(),"");
  assert.doesNotMatch(await dayOff.textContent(),/Private late manager leave fixture detail|Fixture North directory member/);
  // Approve through the actual manager route and keep both selected employee controls.
  await dayOffNav.evaluate(button=>button.click());
  await dayOffStatus.getByText("You can now manage employee leave.",{exact:true}).waitFor();
  const employeeLeaveChoice=dayOff.locator("#dayOffEmployee"),leaveHistoryChoice=dayOff.locator("#dayOffHistoryEmployee");
  await employeeLeaveChoice.selectOption(companies[0].id);
  const balance=dayOff.locator("#dayOffBalanceSummary");
  await balance.getByText(/Annual leave this year: 0\/9/).waitFor();
  const review=dayOff.locator("[data-company-leave-review]"),reviewStatus=review.getByRole("status");
  const approve=review.getByRole("button",{name:"Approve",exact:true});
  await review.locator("summary").click();
  const calendarCallsBeforeDecision=managerLeaveCalls.length;
  managerPage.once("dialog",d=>d.accept());
  await approve.click();
  await reviewStatus.getByText(/Could not confirm the decision/).waitFor();
  assert.equal(managerLeaveCalls.length,calendarCallsBeforeDecision);
  assert.equal(await dayOff.locator("#dayOffTableBody").getByText(approvalLeaveDay,{exact:true}).count(),0);
  await review.getByRole("button",{name:"Refresh requests"}).click();
  managerPage.once("dialog",d=>d.accept());
  await approve.click();
  await reviewStatus.getByText(/Request approved/).waitFor();
  await dayOff.locator("#dayOffTableBody").getByText(approvalLeaveDay,{exact:true}).waitFor();
  await dayOff.locator("#dayOffHistoryBody").getByText(approvalLeaveDay,{exact:true}).waitFor();
  await balance.getByText(/Annual leave this year: 1\/9/).waitFor();
  assert.equal(await employeeLeaveChoice.inputValue(),companies[0].id);
  assert.equal(await leaveHistoryChoice.inputValue(),companies[0].id);
  assert.deepEqual(managerLeaveDecisions,[approvalFixtureId,approvalFixtureId]);
  assert.equal(managerLeaveCalls.length,calendarCallsBeforeDecision+1);
  const customerNav=managerPage.locator('#mgrSidebar [data-nav="customers"]'),customerSection=managerPage.locator("#customersSection");
  await customerNav.evaluate(button=>button.click());
  await customerSection.getByText("Fixture North registrations",{exact:true}).waitFor();
  assert.equal(await customerSection.locator("#cuAdd,#cuBody").count(),0);
  assert.equal(await staffInviteResult.inputValue(),"");
  const execMonth=customerSection.locator("#companyCustomerExecutionMonth"),execApp=customerSection.locator("#companyCustomerExecutionApp");
  await execMonth.evaluate(input=>{input.value="2026-11";input.dispatchEvent(new Event("change"));});
  await customerSection.locator("#companyCustomerExecutionResult").getByText("Fixture North sales 2026-11",{exact:true}).waitFor();
  const northOption=await execApp.getByRole("option",{name:"Fixture North sales 2026-11",exact:true}).getAttribute("value");
  await execApp.selectOption(northOption);
  await customerSection.locator("#companyCustomerExecutionResult").getByText("Fixture North sales 2026-11",{exact:true}).waitFor();
  assert.ok(managerPortfolioCalls.some(call=>call.scope===companies[0].id&&call.month==="2026-11-01"&&call.app==="Fixture North sales 2026-11"));
  const campaignNav=managerPage.locator('#mgrSidebar [data-nav="campaigns"]'),campaignSection=managerPage.locator("#campaignsSection");
  await campaignNav.evaluate(button=>button.click());
  await campaignSection.getByText("Fixture North open campaign",{exact:true}).waitFor();
  await campaignSection.getByText(/Visible reports: 3/).waitFor();
  assert.equal(await customerSection.textContent(),"");
  await campaignSection.locator("#companyCampaignCategory").selectOption("closed");
  await campaignSection.getByText("Fixture North closed campaign",{exact:true}).waitFor();
  assert.doesNotMatch(await campaignSection.textContent(),/Fixture North open campaign/);
  if(campaignArchiveFixture){
    await campaignSection.getByRole("button",{name:"Archive",exact:true}).click();
    await campaignSection.getByText(/Archive “Fixture North closed campaign” in “Fixture North”/).waitFor();
    assert.equal(archiveFixtureCalls.length,0);
    await campaignSection.getByRole("button",{name:"Cancel",exact:true}).click();
    assert.equal(archiveFixtureCalls.length,0);
    await campaignSection.getByRole("button",{name:"Archive",exact:true}).click();
    await campaignSection.getByRole("button",{name:"Confirm archive",exact:true}).click();
    await campaignSection.getByText("Campaign archived. Reports were preserved.",{exact:true}).waitFor();
    assert.equal(await campaignSection.getByText("Fixture North closed campaign",{exact:true}).count(),0);
    await campaignSection.locator("#companyCampaignCategory").selectOption("archived");
    await campaignSection.getByText("Fixture North archived campaign",{exact:true}).waitFor();
    await campaignSection.getByRole("button",{name:"Restore",exact:true}).click();
    await campaignSection.getByText(/It will stay closed/).waitFor();
    await campaignSection.getByRole("button",{name:"Confirm restore",exact:true}).click();
    await campaignSection.getByText("Campaign restored to the closed list.",{exact:true}).waitFor();
    assert.equal(archiveFixtureCalls[1].expected_archived_at,fixtureArchiveStamp);
    await campaignSection.locator("#companyCampaignCategory").selectOption("closed");
    await campaignSection.getByText("Fixture North closed campaign",{exact:true}).waitFor();
  }else assert.equal(await campaignSection.getByRole("button",{name:/Archive|Delete|Restore|Create/,exact:true}).count(),0);
  const monthNav=managerPage.locator('#mgrSidebar [data-nav="monthly"]'),monthlySection=managerPage.locator("#monthlyReportSection");
  const monthInput=monthlySection.locator("#companyMonthlyMonth"),monthResults=monthlySection.locator("#companyMonthlyResult");
  await monthNav.evaluate(button=>button.click());
  await monthResults.getByText(/Company sales: 120/).waitFor();
  assert.equal(await monthlySection.locator("#mrExcel,#mrPdf").count(),0);
  holdManagerMonth=true;
  const monthHeld=new Promise(resolve=>{onManagerMonthHeld=resolve;});
  const setManagerMonth=month=>monthInput.evaluate((input,value)=>{input.value=value;input.dispatchEvent(new Event("change"));},month);
  await setManagerMonth(monthFixture);
  await monthResults.getByText("Loading the report…",{exact:true}).waitFor();
  await Promise.race([monthHeld,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Monthly fixture not held")),5000))]);
  await managerPage.waitForFunction(()=>document.querySelector("#companyMonthlyStaff").disabled);
  await setManagerMonth(newerMonthFixture);
  await monthResults.getByText(/Company sales: 160/).waitFor();
  const oldMonthResponse=managerPage.waitForResponse(res=>res.url().includes("/monthly_company_sales_performance?")&&
    new URL(res.url()).searchParams.get("month_start")==="eq."+monthFixture+"-01");
  releaseManagerMonth();
  await (await oldMonthResponse).finished();
  assert.doesNotMatch(await monthResults.textContent(),/987,654|Fixture South directory member/);
  assert.ok(monthlyManagerCalls.some(call=>call.scope===companies[0].id&&call.month===newerMonthFixture+"-01"&&call.table==="attendance"));
  const salesNav=managerPage.locator('#mgrSidebar [data-nav="sales"]');
  const salesSection=managerPage.locator("#salesManagementSection"), managerSalesPanel=salesSection.locator("#companySalesPerformancePanel");
  const salesPicker=managerSalesPanel.locator("#companySalesMonth"), saleStatus=managerSalesPanel.locator("#companySaleRequestStatus");
  const legacySalesCount=unscopedStartup.length;
  await managerPage.evaluate(()=>{window.TEAMHUB_COMPANY_MANAGER_SALES_ENABLED=false;window.showSection("salesManagementSection");});
  assert.equal(await salesSection.isHidden(),true);
  assert.equal(await managerSalesPanel.textContent(),"");
  await managerPage.evaluate(()=>{window.TEAMHUB_COMPANY_MANAGER_SALES_ENABLED=true;});
  await salesNav.evaluate(button=>button.click());
  await managerSalesPanel.getByText("Fixture North pending sale request",{exact:true}).waitFor();
  assert.equal(await salesSection.locator("#legacySalesManagementPanel").isHidden(),true);
  await salesPicker.selectOption(newerMonthFixture);
  await managerSalesPanel.getByRole("button",{name:"Apply",exact:true}).click();
  await managerSalesPanel.getByText("Total sales: 160 EGP",{exact:true}).waitFor();
  await saleStatus.selectOption("recorded");
  await managerSalesPanel.getByText("Fixture North recorded sale request",{exact:true}).waitFor();
  await managerSalesPanel.locator("#companySalesLedgerEmployee").selectOption(companies[0].id);
  await managerSalesPanel.locator("#companySalesLedgerResult").getByText("37 EGP",{exact:true}).waitFor();
  assert.doesNotMatch(await managerSalesPanel.textContent(),/Commission|989,898|Approve sale|Reject sale/);
  const salesReadCount=managerSalesReads.length;
  await managerPage.evaluate(()=>window.ELRefreshCurrentView());
  assert.equal(await saleStatus.inputValue(),"recorded");
  assert.equal(await salesPicker.inputValue(),newerMonthFixture);
  assert.equal(managerSalesReads.length,salesReadCount+1);
  assert.equal(managerSalesReads.at(-1).status,"recorded");
  assert.equal(managerSalesReads.at(-1).month,newerMonthFixture+"-01");
  assert.equal(unscopedStartup.length,legacySalesCount);
  assert.ok(monthlyManagerCalls.filter(call=>call.table==="monthly_employee_sales_performance").every(call=>!call.select?.includes("commission")));
  const reportNav=managerPage.locator('#mgrSidebar [data-nav="reports"]');
  const managerReports=managerPage.locator("#reportsSection"),reportDetail=managerReports.locator("#rpCompanyDetail");
  await reportNav.evaluate(button=>button.click());
  await managerReports.getByText("Fixture North daily campaign",{exact:true}).waitFor();
  await managerReports.getByRole("button",{name:"Open",exact:true}).click();
  await reportDetail.getByText("Fixture North daily note",{exact:true}).waitFor();
  await reportDetail.getByText("@north_fixture",{exact:true}).waitFor();
  const downloaded=managerPage.waitForEvent("download");
  await managerReports.getByRole("button",{name:"Export daily summary"}).click();
  const data=await readFile(await (await downloaded).path(),"utf8");
  assert.match(data,/Fixture North daily campaign/);
  assert.doesNotMatch(data,/Fixture South|north_fixture|daily note/);
  await reportDetail.getByRole("button",{name:"Close",exact:true}).click();
  holdManagerDetail=true;
  await managerReports.getByRole("button",{name:"Open",exact:true}).click();
  await managerReports.getByText("Opening report…",{exact:true}).waitFor();
  const switcher=managerPage.locator("[data-manager-workspace-picker]"),managerBody=managerPage.locator("#mgrContent");
  await teamNav.evaluate(button=>button.click());
  await teamsSection.getByRole("heading",{name:"Fixture North Operations"}).waitFor();
  const scheduleNav=managerPage.locator('#mgrSidebar [data-nav="workschedule"]');
  const workSchedule=managerPage.locator("#companyWorkScheduleSection");
  await scheduleNav.evaluate(button=>button.click());
  await workSchedule.getByRole("heading",{name:"Work schedule"}).waitFor();
  await workSchedule.getByText("Fixture North",{exact:true}).waitFor();
  assert.deepEqual(await workSchedule.locator("dd").allTextContents(),["09:15","18:45","Africa/Cairo","0","45"]);
  assert.doesNotMatch(await workSchedule.textContent(),/Private North address|Fixture South/);
  if(scheduleEditorFixture){
    const editor=workSchedule.locator("[data-company-schedule-editor]");
    await editor.getByLabel("New end").fill("07:00");
    await editor.getByRole("button",{name:"Review hours"}).click();
    await editor.getByRole("status").getByText("Choose a same-day end after the start.").waitFor();
    await editor.getByLabel("New end").fill("24:00");
    await editor.getByRole("button",{name:"Review hours"}).click();
    await editor.getByRole("status").getByText(/Fixture North: 09:15:00/).waitFor();
    assert.equal(scheduleEditorCalls.length,0);
    await editor.getByRole("button",{name:"Confirm hours"}).click();
    await editor.getByRole("status").getByText(/Hours saved/).waitFor();
    assert.equal(scheduleEditorCalls.length,1);
    assert.equal((await workSchedule.locator("dd").allTextContents())[1],"24:00");
  }else assert.equal(await workSchedule.locator("input,button,form").count(),0);
  await switcher.locator("summary").click();
  await switcher.getByText(companies[0].name,{exact:true}).waitFor();
  assert.equal(await switcher.getByRole("button",{name:outsideStaffCompany.name}).count(),0);
  await salesNav.evaluate(button=>button.click());
  await managerSalesPanel.getByText("Fixture North pending sale request",{exact:true}).waitFor();
  if (!(await switcher.evaluate(node=>node.open))) await switcher.locator("summary").click();
  holdStaffSwitch=true;
  await switcher.getByRole("button",{name:companies[1].name,exact:true}).click();
  await switcher.getByRole("status").getByText("Verifying the selected workspace.").waitFor();
  assert.equal(await managerBody.isHidden(),true);
  assert.equal(await managerBody.evaluate(node=>node.inert),true);
  assert.doesNotMatch(await switcher.textContent(),/Fixture North/);
  assert.equal(await workSchedule.textContent(),"");
  assert.equal(await teamsSection.textContent(),"");
  assert.equal(await managerSalesPanel.textContent(),"");
  releaseStaffSwitch();
  await managerPage.waitForFunction(()=>window.teamHubCompanyContextProvider.getSnapshot().gate?.companyId==="00000000-0000-4000-8000-000000000022");
  await managerBody.waitFor();
  assert.equal(await managerBody.evaluate(node=>node.inert),false);
  await salesNav.evaluate(button=>button.click());
  await managerSalesPanel.getByText("Fixture South pending sale request",{exact:true}).waitFor();
  assert.doesNotMatch(await managerSalesPanel.textContent(),/Fixture North/);
  assert.deepEqual([...new Set(managerSalesReads.map(call=>call.scope))],companies.map(company=>company.id));
  assert.ok(managerSalesReads.every(call=>call.method==="GET"));
  await deptNav.evaluate(button=>button.click());
  await deptSection.getByRole("heading",{name:"South department 1",exact:true}).waitFor();
  await managerPage.evaluate(()=>window.EL.applyAppLocale("ar",false));
  await deptSection.getByRole("heading",{name:"إدارات الشركة المخصصة",exact:true}).waitFor();
  await deptSection.getByText("تفاصيل الخانات",{exact:true}).click();
  await deptSection.getByText("South reference",{exact:true}).waitFor();
  assert.doesNotMatch(await deptSection.textContent(),/North department|North reference/);
  assert.deepEqual([...new Set(deptReads.map(row=>row.scope))],companies.map(company=>company.id));
  await managerPage.evaluate(()=>window.EL.applyAppLocale("en",false));
  console.log("Manager departments: real navigation, page bounds and lazy scoped fields, stale closed field response fenced, bilingual copy, employee denied.");
  await teamNav.evaluate(button=>button.click());
  await teamsSection.getByRole("heading",{name:"Fixture South Operations"}).waitFor();
  assert.doesNotMatch(await teamsSection.textContent(),/Fixture North|North support/);
  assert.deepEqual([...new Set(managerTeamReads)],[companies[0].id,companies[1].id]);
  assert.equal(managerTeamCreates.length,1);
  await scheduleNav.evaluate(button=>button.click());
  await workSchedule.getByText("Fixture South",{exact:true}).waitFor();
  assert.deepEqual(await workSchedule.locator("dd").allTextContents(),["11:30","20:00","Europe/Paris","15","0"]);
  assert.doesNotMatch(await workSchedule.textContent(),/Private South address|Fixture North/);
  if(scheduleEditorFixture){
    const editor=workSchedule.locator("[data-company-schedule-editor]");
    await editor.getByLabel("New start").fill("12:00");
    await editor.getByRole("button",{name:"Review hours"}).click();
    await editor.getByRole("button",{name:"Confirm hours"}).click();
    await editor.getByRole("status").getByText(/Save not confirmed/).waitFor();
    assert.equal(await editor.getByRole("button",{name:"Review hours"}).isDisabled(),true);
    assert.equal(scheduleEditorCalls.length,2);
    assert.equal((await workSchedule.locator("dd").allTextContents())[0],"11:30");
    console.log("Owner work-schedule browser: reviewed exact hours, explicit midnight end, company separation and stale-save lock.");
  }

  releaseManagerDetail();
  await reportNav.evaluate(button=>button.click());
  await managerReports.getByText("Fixture South daily campaign",{exact:true}).waitFor();
  assert.doesNotMatch(await managerReports.textContent(),/Fixture North|Late report detail/);
  await managerReports.getByRole("button",{name:"Open",exact:true}).click();
  await reportDetail.getByText("Fixture South daily note",{exact:true}).waitFor();
  await reportDetail.getByText("@south_fixture",{exact:true}).waitFor();
  assert.ok(managerReportCalls.every(call=>companies.some(c=>c.id===call.scope)));
  await dayOffNav.evaluate(button=>button.click());
  await dayOff.locator("#dayOffTableBody").getByText("Fixture South directory member",{exact:true}).waitFor();
  assert.doesNotMatch(await dayOff.textContent(),/Fixture North directory member/);
  assert.deepEqual(managerLeaveCalls,[...Array(5).fill(companies[0].id),companies[1].id]);
  console.log("Manager Days Off: real navigation, local scoped retry, hidden late error discarded, uncertain approval does not refresh, and verified approval refreshes calendar/history/selected balance in place.");
  await customerNav.evaluate(button=>button.click());
  await customerSection.getByText("Fixture South registrations",{exact:true}).waitFor();
  assert.doesNotMatch(await customerSection.textContent(),/Fixture North/);
  await campaignNav.evaluate(button=>button.click());
  await campaignSection.getByText("Fixture South open campaign",{exact:true}).waitFor();
  await campaignSection.getByText(/Visible reports: 3/).waitFor();
  assert.doesNotMatch(await campaignSection.textContent(),/Fixture North/);
  if(campaignArchiveFixture){
    assert.equal(await campaignSection.getByRole("button",{name:"Archive",exact:true}).count(),0);
    await campaignSection.locator("#companyCampaignCategory").selectOption("closed");
    await campaignSection.getByText("Fixture South closed campaign",{exact:true}).waitFor();
    await campaignSection.getByRole("button",{name:"Archive",exact:true}).click();
    await campaignSection.getByRole("button",{name:"Confirm archive",exact:true}).click();
    await campaignSection.getByText(/Change not confirmed/).waitFor();
    assert.equal(await campaignSection.getByRole("button",{name:"Archive",exact:true}).isDisabled(),true);
    assert.equal(await campaignSection.getByText("Fixture South closed campaign",{exact:true}).count(),1);
    assert.deepEqual(archiveFixtureCalls.map(x=>x.company_id),[companies[0].id,companies[0].id,companies[1].id]);
    await campaignSection.getByRole("button",{name:"Refresh campaigns",exact:true}).click();
    await campaignSection.getByText("Fixture South closed campaign",{exact:true}).waitFor();
    assert.equal(archiveFixtureCalls.length,3);
    console.log("Company campaign archive browser: reviewed same-company archive and restore, preserved timestamp, no open-campaign controls, stale read needed.");
  }

  assert.ok(managerPortfolioCalls.every(call=>companies.some(company=>company.id===call.scope)));
  await monthNav.evaluate(button=>button.click());
  await monthResults.getByText(/Company sales: 270/).waitFor();
  await monthResults.getByText("Fixture South directory member",{exact:true}).first().waitFor();
  assert.doesNotMatch(await monthResults.textContent(),/Fixture North directory member/);
  await monthlySection.locator("#companyMonthlyStaff").selectOption(companies[1].id);
  assert.doesNotMatch(await monthResults.textContent(),/Company sales:/);
  await managerNav.evaluate(button=>button.click());
  assert.equal(await monthlySection.textContent(),"");
  await staff.waitFor();
  await managerPage.waitForFunction(()=>!document.querySelector("[data-company-staff-roster]").open);
  assert.doesNotMatch(await roster.textContent(),/Fixture North directory member/);
  await roster.locator(":scope > summary").click();
  await roster.getByText(/Fixture South directory member/).waitFor();
  assert.deepEqual([...new Set(staffCalls)],companies.map(company=>company.id));
  assert.equal(staffCalls.at(-1),companies[1].id);
  await pendingInviteBox.locator("summary").click();
  await pendingInviteBox.getByText(/south-1@example.invalid/).waitFor();
  assert.doesNotMatch(await pendingInviteBox.textContent(),/north-|token|revoke/i);
  loseRevokeReceipt=true;
  managerPage.once("dialog",dialog=>dialog.accept());
  await cancelPending.click();
  await pendingInviteBox.getByText("Cancellation was not confirmed. Check the refreshed list.",{exact:true}).waitFor();
  assert.equal(await pendingInviteBox.locator("li").count(),0);
  assert.deepEqual(pendingRevocations.map(x=>x.scope),companies.map(x=>x.id));
  assert.deepEqual(pendingInviteReads,[
    {scope:companies[0].id,page:0},{scope:companies[0].id,page:1},{scope:companies[0].id,page:1},{scope:companies[0].id,page:1},
    {scope:companies[1].id,page:0},{scope:companies[1].id,page:0},
  ]);
  await staff.locator("#backFromCompanyStaffButton").click();
  await pendingInviteBox.locator("li").first().waitFor({state:"detached"});
  console.log("Pending staff invitations: explicit company, exact roster entry, bounded pages, explicit cancellation, lost confirmation reconciled read-only, closing fences late results, no links.");
  await managerPage.locator("#dashboardSection").waitFor();
  await staff.waitFor({state:"hidden"});
  await managerPage.waitForFunction(()=>!document.querySelector("[data-company-staff-roster]").open);
  assert.doesNotMatch(await roster.textContent(),/Fixture South directory member/);
  await scheduleNav.evaluate(button=>button.click());
  await workSchedule.getByText("Fixture South",{exact:true}).waitFor();
  await salesNav.evaluate(button=>button.click());
  await managerSalesPanel.getByText("Fixture South pending sale request",{exact:true}).waitFor();
  if (!(await switcher.evaluate(node=>node.open))) await switcher.locator("summary").click();
  denyStaffSwitch=true;
  await switcher.getByRole("button",{name:companies[0].name,exact:true}).click();
  await managerPage.locator("#loginForm").waitFor();
  assert.equal(await switcher.isHidden(),true);
  assert.equal(await managerPage.locator("#dashboardSection").isHidden(),true);
  assert.equal(await managerBody.evaluate(node=>node.inert),false);
  assert.equal((await managerPage.evaluate(()=>window.teamHubCompanyContextProvider.getSnapshot())).gate.allowed,false);
  assert.equal(await managerReports.textContent(),"");
  assert.equal(await workSchedule.textContent(),"");
  assert.equal(await workSchedule.isHidden(),true);
  assert.equal(await salesSection.isHidden(),true);
  assert.equal(await managerSalesPanel.textContent(),"");
  console.log("Manager Sales & Targets: read-only navigation, isolated workspace data and ledger, month/status pinning, no commissions, employee and denied access blocked.");
  console.log("Manager work teams: real scoped navigation, requested team created in exact workspace, independent staff gates, old teams clear, employee denied.");
  console.log("Manager work schedule: read-only defaults, zero values, two companies, employee and revoked workspace denied, hidden pending verification.");
  await managerContext.close();staffScenario=false;
  console.log("Manager customers and campaigns navigation: exact company, app/month filters, campaign status and metrics, no legacy actions.");
  console.log("Manager monthly reports navigation: exact companies, attendance dates and sales months; old results and legacy export stay closed.");
  console.log("Manager daily reports navigation: exact workspace, detail and linked customers, restricted CSV, stale detail discarded and clear on access denial.");
  console.log("Manager workspace switch: real control, two eligible companies, employee-only choice excluded, old dashboard hidden while verification is pending, refusal closes the manager screen.");
  console.log("Manager staff navigation: real menu, gated roster, selected-company reads, empty after workspace change or leaving the page; legacy form stays closed.");

  console.log("Chromium employee report smoke: real login form/SDK, HTTP 409 and visible workspace buttons, two-company report/customer/private ratings reads, attendance UI success, mismatched confirmation and stale response isolation, upcoming leave per company, rejected login, pre-dashboard workspace choice and deduplicated focus-time revocation after a 503, and a scoped offsite shift from start to checkout"+(editReportFixture?", plus session-only count recovery, revision-conflict refresh and same-day edit":linkedReportFixture?", plus scoped linked report and refresh after unconfirmed":initialReportFixture?", plus a confirmed first daily report":"")+(directCustomerFixture?", plus direct registration, exact retry, conflict review and stale catalog isolation":"")+(assignmentReplyFixture?", plus assignment response, conflict refresh and stale company response isolation":"")+(employeeSalesFixture?", plus scoped employee sales, separate zero/missing/disabled states and old month isolation":"")+(inviteLinkFixture?", plus invite URL scrubbing, explicit acceptance, refreshed membership and expiry":"")+(firstInviteFixture?", plus isolated first-company Auth, MFA denial and no persisted session":"")+(notebookFixture?", plus read-only notebook scope and late-company response isolation":"")+(leadDashboardFixture?", plus isolated lead shell with two teams, company switch and role revocation"+(leadAttendanceFixture?", and date-bound read-only attendance counts":""):", plus team leader shell off by default")+(platformRegistryFixture?", plus separate platform registry authorization, MFA and revocation":", plus platform registry off by default")+". Account-bound device preferences and local employee sign-out/reload passed. All Auth/API responses are synthetic."+(leaveRequestFixture?" Leave-request refresh and isolation passed.":""));
  }
}finally{
  releaseSaleApps();releasePendingInvites();releaseManagerMonth();releaseManagerDetail();releaseStaffSwitch();releaseNorth();releaseAttendance();releaseLeave();releaseLeaveHistory();releaseDirect();releaseAssignmentReply();releaseSales();releaseNote();releaseLead();
  await browser?.close();
  await Promise.all(servers.map(server=>new Promise(resolve=>server.close(resolve))));
  await rm(root,{force:true,recursive:true});
}
