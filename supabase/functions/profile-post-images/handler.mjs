import {readLimitedRequestBody} from "../_shared/read-limited-request-body.mjs";

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id=value=>typeof value==="string"&&UUID.test(value);
const MEDIA_TYPES=new Set(["image/jpeg","image/png","image/webp"]);
const LIMIT=5*1024*1024;

function projectList(data){
  if(!Array.isArray(data)||data.length>4)return null;
  const rows=[],ids=new Set();
  let previous=0;
  for(const row of data){
    if(!id(row?.image_id)||ids.has(row.image_id.toLowerCase())||!MEDIA_TYPES.has(row.mime_type)||
      !Number.isInteger(row.ordinal)||row.ordinal<=previous||row.ordinal>4)return null;
    previous=row.ordinal;ids.add(row.image_id.toLowerCase());
    rows.push({image_id:row.image_id.toLowerCase(),ordinal:row.ordinal,mime_type:row.mime_type});
  }
  return rows;
}

function locator(data,post,image){
  if(!Array.isArray(data)||data.length!==1)return null;
  const row=data[0],parts=typeof row?.object_name==="string"?row.object_name.split("/"):[];
  if(parts.length!==3||!id(parts[0])||parts[0]!==parts[0].toLowerCase()||parts[1]!==post||parts[2]!==image||
    !MEDIA_TYPES.has(row?.mime_type)||!Number.isSafeInteger(row.byte_length)||row.byte_length<1||row.byte_length>LIMIT)return null;
  return {name:row.object_name,mime:row.mime_type,length:row.byte_length};
}

/** Buffer only the exact approved length (never more than 5 MiB). */
async function readExactImage(stream,length){
  if(!stream?.getReader)return null;
  const bytes=new Uint8Array(length);
  const reader=stream.getReader();
  let offset=0,complete=false;
  try{
    while(true){
      const chunk=await reader.read();
      if(chunk.done){complete=true;break;}
      if(!(chunk.value instanceof Uint8Array)||chunk.value.byteLength>length-offset)return null;
      bytes.set(chunk.value,offset);offset+=chunk.value.byteLength;
    }
    return offset===length?bytes:null;
  }finally{
    if(!complete)try{await reader.cancel();}catch{ /* Already closed. */ }
    reader.releaseLock();
  }
}

function matchesImageType(bytes,mime){
  const at=(values,offset=0)=>values.every((value,i)=>bytes[offset+i]===value);
  if(mime==="image/png")return bytes.length>=33&&at([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);
  if(mime==="image/jpeg")return bytes.length>=4&&at([255,216,255])&&at([255,217],bytes.length-2);
  return bytes.length>=16&&at([82,73,70,70])&&at([87,69,66,80],8)&&
    new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,true)===bytes.length-8;
}

async function readUpload(req){
  const declared=req.headers.get("content-length");
  if(declared!==null&&Number(declared)>LIMIT)return null;
  if(!req.body)return new Uint8Array();
  const bytes=new Uint8Array(LIMIT);
  const reader=req.body.getReader();
  let length=0,done=false;
  try{
    while(!done){
      const chunk=await reader.read();
      done=chunk.done;
      if(done)break;
      if(chunk.value.byteLength>LIMIT-length)return null;
      bytes.set(chunk.value,length);
      length+=chunk.value.byteLength;
    }
    return bytes.subarray(0,length);
  }finally{
    if(!done)try{await reader.cancel();}catch{ /* Already closed. */ }
    reader.releaseLock();
  }
}

async function sha256(bytes){
  const digest=await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
}

async function uploadImage({req,viewer,verified,getServiceClient,normalizePng,writeImage,openImage,json,unavailable}){
  const post=req.headers.get("x-teamhub-post-id")?.toLowerCase();
  const request=req.headers.get("x-teamhub-upload-id")?.toLowerCase();
  const slot=req.headers.get("x-teamhub-image-slot");
  if(!id(post)||!id(request)||!slot||!/^[1-4]$/.test(slot))return json({error:"Invalid image request."},400);
  const input=await readUpload(req);
  if(input===null)return json({error:"Request too large."},413);
  let normalized;
  try{normalized=(await normalizePng(input,"image/png")).bytes;}
  catch{return json({error:"Invalid PNG."},400);}
  if(!normalized.length||normalized.length>LIMIT||req.signal.aborted)return unavailable();

  const digest=await sha256(normalized);
  const service=getServiceClient();
  const args={p_actor:viewer,p_post:post,p_request:request};
  const reservation=await service.rpc("reserve_private_profile_post_image",{
    ...args,p_ordinal:Number(slot),p_mime:"image/png",p_bytes:normalized.length,p_sha256:digest,
  });
  if(reservation.error?.code==="PT409")return json({error:"Upload conflicts with an existing request or slot."},409);
  if(reservation.error?.code==="PT429")return json({error:"Upload limit reached."},429);
  const row=reservation.data?.[0];
  if(reservation.error||reservation.data?.length!==1||!id(row?.image_id)||
    typeof row.finalized!=="boolean"||req.signal.aborted)return unavailable();

  const image=row.image_id.toLowerCase();
  const path=[viewer.toLowerCase(),post,image].join("/");
  if(!row.finalized){
    try{await writeImage(service,path,normalized,req.signal);}
    catch{ /* An interrupted response does not establish whether Storage wrote the object. */ }
  }
  if(req.signal.aborted)return unavailable();
  // A concurrent writer or a lost response can leave the exact object in place.
  // The private bucket and no-overwrite write keep the verified object immutable.
  const stored=await readExactImage(await openImage(service,path,req.signal),normalized.length);
  if(!stored||await sha256(stored)!==digest||req.signal.aborted||await verified()!==viewer||req.signal.aborted)return unavailable();
  const final=await service.rpc("finalize_private_profile_post_image",{...args,p_verified_sha256:digest});
  if(final.error||final.data!==image||req.signal.aborted)return unavailable();
  return json({image_id:image,ordinal:Number(slot),mime_type:"image/png"});
}

/** @param {{enabled?: () => boolean, uploadEnabled?: () => boolean, normalizePng?: Function, writeImage?: Function, getUserClient?: Function, getServiceClient?: Function, openImage?: Function, allowedOrigins?: string[]}} options */
export function buildProfilePostImagesHandler({enabled=()=>false,uploadEnabled=()=>false,normalizePng,writeImage,getUserClient,getServiceClient,openImage,allowedOrigins=[]}={}){
  const origins=new Set(allowedOrigins);
  return async req=>{
    const origin=req.headers.get("origin");
    const headers={"Cache-Control":"private, no-store","Vary":"Origin, Authorization","X-Content-Type-Options":"nosniff",
      "Content-Security-Policy":"default-src 'none'; sandbox","Access-Control-Allow-Methods":"POST, OPTIONS",
      "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-teamhub-post-id, x-teamhub-upload-id, x-teamhub-image-slot"};
    if(origins.has(origin))headers["Access-Control-Allow-Origin"]=origin;
    const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{...headers,"Content-Type":"application/json"}});
    const unavailable=()=>json({error:"Image unavailable."},404);
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
    if(req.method!=="POST")return json({error:"Method not allowed."},405);
    const upload=req.headers.get("content-type")==="image/png";
    if((origin!==null&&!origins.has(origin))||!(upload?uploadEnabled():enabled()))return unavailable();
    const auth=req.headers.get("authorization")??"";
    if(!auth.startsWith("Bearer ")||!auth.slice(7).trim())return json({error:"Sign in required."},401);

    const verifyUser=()=>{
      const userClient=getUserClient(auth);
      return async()=>{
        const r=await userClient.auth.getUser(auth.slice(7));
        return !r.error&&r.data?.user?.is_anonymous!==true&&id(r.data?.user?.id)?r.data.user.id:null;
      };
    };
    if(upload){
      try{
        const verified=verifyUser(),viewer=await verified();
        if(!viewer)return json({error:"Sign in required."},401);
        return await uploadImage({req,viewer,verified,getServiceClient,normalizePng,writeImage,openImage,json,unavailable});
      }catch{return unavailable();}
    }

    let body;
    try{
      const raw=await readLimitedRequestBody(req,2048);
      if(raw===null)return json({error:"Request too large."},413);
      body=JSON.parse(raw);
    }catch{return json({error:"Invalid image request."},400);}
    const list=body?.action==="list",download=body?.action==="download";
    const allowed=list?["action","post_id"]:["action","post_id","image_id"];
    if(!body||typeof body!=="object"||Array.isArray(body)||(!list&&!download)||
      Object.keys(body).length!==allowed.length||!allowed.every(key=>Object.hasOwn(body,key))||
      !id(body.post_id)||(download&&!id(body.image_id)))return json({error:"Invalid image request."},400);

    const post=body.post_id.toLowerCase(),image=body.image_id?.toLowerCase();
    try{
      const verified=verifyUser(),viewer=await verified();
      if(!viewer)return json({error:"Sign in required."},401);
      const service=getServiceClient();
      const args={p_viewer:viewer,p_post:post};
      if(list){
        const result=await service.rpc("list_profile_post_images",args);
        if(result.error?.code==="42501")return json({images:[]});
        const images=!result.error?projectList(result.data):null;
        return images?json({images}):unavailable();
      }
      async function resolve(){
        const r=await service.rpc("resolve_profile_post_image",{...args,p_image:image});
        return !r.error?locator(r.data,post,image):null;
      }
      const expected=await resolve();
      if(!expected||req.signal.aborted)return unavailable();
      const stream=await openImage(service,expected.name,req.signal);
      const bytes=await readExactImage(stream,expected.length);
      if(!bytes||!matchesImageType(bytes,expected.mime)||req.signal.aborted||await verified()!==viewer)return unavailable();
      // The same current audience and immutable object must still qualify after download.
      const confirmed=await resolve();
      if(!confirmed||req.signal.aborted||confirmed.name!==expected.name||
        confirmed.mime!==expected.mime||confirmed.length!==expected.length)return unavailable();
      return new Response(bytes,{headers:{...headers,"Content-Type":confirmed.mime,"Content-Length":String(confirmed.length)}});
    }catch{return unavailable();}
  };
}
