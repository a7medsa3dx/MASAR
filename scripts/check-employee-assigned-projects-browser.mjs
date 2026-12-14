/** Chromium fixture for employee Today; never connects to the app backend. */
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";

const {chromium}=await import(pathToFileURL(process.env.TEAMHUB_PLAYWRIGHT_MODULE??"node_modules/playwright-core/index.mjs").href);
const served=new Set(["/platform/employee-assigned-projects-view.mjs","/platform/company-attendance-client.mjs"]);
const server=createServer(async(req,res)=>{
  if(req.url==="/"){
    return res.writeHead(200,{"Content-Type":"text/html","Cache-Control":"no-store"}).end(
      '<!doctype html><html lang="en"><body><section id="employeeDashboardSection">'+
      '<div class="emp-tab on" data-tab="today"><p id="legacy">Legacy Today</p></div></section></body></html>');
  }
  if(!served.has(req.url))return res.writeHead(404).end();
  try{res.writeHead(200,{"Content-Type":"text/javascript"}).end(await readFile(new URL(".."+req.url,import.meta.url)));}
  catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
let browser;
try{
  browser=await chromium.launch({executablePath:process.env.TEAMHUB_CHROMIUM||undefined,args:["--no-sandbox"],headless:true});
  const context=await browser.newContext({serviceWorkers:"block",viewport:{width:360,height:800}});
  await context.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const page=await context.newPage();
  await page.goto(origin);
  await page.evaluate(async()=>{
    const {installEmployeeAssignedProjects}=await import("/platform/employee-assigned-projects-view.mjs");
    const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
    const [employee,north,south,project]=[1,2,3,4].map(id);
    const checked=(condition,label)=>{if(!condition)throw new Error(label);};
    const wait=async(predicate,message)=>{for(let i=0;i<120;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw new Error(message);};
    const calls=[];
    const readProjects=({companyId,page,signal})=>new Promise(resolve=>calls.push({companyId,page,signal,resolve}));
    function ready(company,role="member"){
      return {authStatus:"authenticated",userId:employee,gate:{allowed:true,decision:"open_dashboard",role,companyId:company},
        company:{active:{actor:{user_id:employee,company_id:company,role},company:{id:company}}}};
    }
    let snapshot=ready(north);
    window.APP={profile:{id:employee}};
    const provider={enabled:true,getSnapshot:()=>snapshot};
    const query=()=>document.querySelector("[data-employee-assigned-projects]");
    const change=next=>{snapshot=next;window.dispatchEvent(new Event("teamhub:company-context-change"));};
    const body=(company,name,role="lead",employeeId=employee,page=0)=>({company_id:company,employee_id:employeeId,page,
      items:[{project_id:project,name,project_role:role}]});
    checked(installEmployeeAssignedProjects({provider,readProjects})===null&&!query(),"default must not mount");
    checked(installEmployeeAssignedProjects({provider,enabled:true})===null&&!query(),"no reader must not mount");
    const handle=installEmployeeAssignedProjects({provider,readProjects,enabled:true});
    const panel=query(),list=panel.querySelector("ul"),status=panel.querySelector("[role=status]");
    const buttons=panel.querySelectorAll("button");
    panel.open=true;
    await wait(()=>calls.length===1,"north not requested");
    checked(calls[0].companyId===north,"north request scope");
    document.documentElement.lang="ar";
    await wait(()=>calls.length===2,"refresh on language switch");
    checked(calls[0].signal.aborted,"earlier language request not aborted");
    change(ready(south));
    checked(calls[1].signal.aborted&&!panel.open&&!list.textContent,"workspace switch did not clear");
    panel.open=true;
    await wait(()=>calls.length===3,"south not requested");
    checked(calls[2].companyId===south,"south request scope");
    calls[2].resolve(body(south,"<em>جنوب</em>","member"));
    await wait(()=>list.textContent.includes("جنوب")&&list.textContent.includes("عضو"),"south missing");
    checked(!list.querySelector("em"),"project label should be inert");
    calls[0].resolve(body(north,"Old north"));
    calls[1].resolve(body(north,"Older north"));
    await new Promise(r=>setTimeout(r,40));
    checked(!list.textContent.includes("north")&&list.textContent.includes("جنوب"),"late request overwrote current rows");

    buttons[0].click();
    await wait(()=>calls.length===4,"refresh did not run");
    calls[3].resolve(body(north,"Wrong backend company"));
    await wait(()=>status.textContent.includes("تعذّر")&&!list.textContent,"wrong-company data not rejected");
    buttons[0].click();
    await wait(()=>calls.length===5,"second refresh did not run");
    calls[4].resolve(body(south,"Wrong actor","lead",id(9)));
    await wait(()=>status.textContent.includes("تعذّر")&&!list.textContent,"other employee not rejected");
    buttons[0].click();
    await wait(()=>calls.length===6,"third refresh did not run");
    calls[5].resolve(body(south,"Wrong project role","owner"));
    await wait(()=>status.textContent.includes("تعذّر")&&!list.textContent,"invalid project role not rejected");
    buttons[0].click();
    await wait(()=>calls.length===7,"fourth refresh did not run");
    const rows=Array.from({length:26},(_,i)=>({project_id:id(100+i),name:"Project "+i,project_role:"lead"}));
    calls[6].resolve({company_id:south,employee_id:employee,page:0,items:rows});
    await wait(()=>list.children.length===25&&!buttons[2].hidden,"paging did not limit results");
    buttons[2].click();
    await wait(()=>calls.length===8,"second page not requested");
    checked(calls[7].page===1,"wrong second page requested");
    calls[7].resolve(body(south,"Page two","member",employee,1));
    await wait(()=>list.textContent.includes("Page two"),"second page not rendered");
    change({...ready(south),gate:{allowed:false}});
    checked(!list.textContent&&panel.hidden&&!panel.open,"revocation did not clear results");
    change(ready(north,"owner"));
    checked(panel.hidden,"owner mode showed employee-only panel");
    change(ready(north));
    panel.open=true;
    await wait(()=>calls.length===9,"reopened north not requested");
    window.APP.profile=null;
    change({authStatus:"signed_out"});
    calls[8].resolve(body(north,"Signed out request"));
    await new Promise(r=>setTimeout(r,40));
    checked(panel.hidden&&!list.textContent&&calls[8].signal.aborted,"sign out did not clear projects");
    checked(document.getElementById("legacy").textContent==="Legacy Today","legacy content modified");
    handle.destroy();
    checked(!query(),"destroy did not unmount");
  });
  console.log("Employee projects Chromium: default-off, guarded reader, bilingual labels, paging, workspace change, revocation and signout passed.");
}finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
