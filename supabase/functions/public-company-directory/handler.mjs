import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const SLUG=/^[a-z0-9][a-z0-9-]{1,62}$/;
const valid=value=>typeof value==="string"&&SLUG.test(value);
function project(row){
  if(!valid(row?.slug)||typeof row.name!=="string"||!row.name.trim()||[...row.name].length>120||
    typeof row.summary!=="string"||[...row.summary].length>1600)throw Error("Invalid publication");
  return {slug:row.slug,name:row.name,summary:row.summary};
}

/** @param {{enabled?:()=>boolean,origin?:string|null,getService:Function,sanitizeLogo:Function}} config */
export function buildPublicCompanyDirectoryHandler({enabled=()=>false,origin=null,getService,sanitizeLogo}){
  return async req=>{
    const requested=req.headers.get("Origin");
    const headers={"Cache-Control":"no-store","Vary":"Origin","X-Content-Type-Options":"nosniff",
      "Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"apikey,content-type"};
    if(origin&&requested===origin)headers["Access-Control-Allow-Origin"]=origin;
    const response=(status,value)=>Response.json(value,{status,headers});
    if(!origin||!enabled()||requested!==origin)return response(403,{code:"DIRECTORY_DISABLED"});
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return response(405,{code:"METHOD_NOT_ALLOWED"});
    let body;
    try{
      const raw=await readLimitedRequestBody(req,512);
      if(raw===null)return response(413,{code:"REQUEST_TOO_LARGE"});
      body=JSON.parse(raw);
    }catch{return response(400,{code:"INVALID_READ"});}
    const dir=body?.action==="directory",key=dir?"after":"slug";
    if(!body||typeof body!=="object"||Array.isArray(body)||(!dir&&body.action!=="page")||
      Object.keys(body).some(k=>k!=="action"&&k!==key)||
      ((!dir||Object.hasOwn(body,key))&&!valid(body[key])))return response(400,{code:"INVALID_READ"});
    try{
      const {data,error}=await getService().rpc("read_public_company_directory",{p_action:body.action,p_slug:body[key]??null});
      if(error)throw Error("Read unavailable");
      if(dir){
        if(!Array.isArray(data)||data.length>25)throw Error("Invalid directory");
        const entries=data.map(project);
        if(entries.some((r,i)=>r.slug<=(entries[i-1]?.slug??body.after??"")))throw Error("Invalid cursor ordering");
        return response(200,{entries});
      }
      if(data===null)return response(404,{code:"PUBLIC_PAGE_NOT_FOUND"});
      const page=project(data);
      if(page.slug!==body.slug)throw Error("Mismatched publication");
      let logo=null;
      if(typeof data.logo_png==="string"&&data.logo_png.length<=174764&&/^[A-Za-z0-9+/]+={0,2}$/.test(data.logo_png)){
        try{logo=await sanitizeLogo(data.logo_png);}catch{/* Text stays available if the stored logo is invalid. */}
      }
      return response(200,{page:{...page,logo_png:logo}});
    }catch{return response(503,{code:"DIRECTORY_UNAVAILABLE"});}
  };
}
