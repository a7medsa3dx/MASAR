import {parsePlatformOversightCursor,PLATFORM_OVERSIGHT_PAGE_SIZE} from "./platform-oversight-pagination.mjs";

const STATES=new Set(["active","suspended","archived"]);
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const name=(value,max)=>typeof value==="string"&&value.trim().length>0&&[...value].length<=max;

/** No tenant role, employee ID or chosen company grants platform registry access. */
export async function loadPlatformCompanyRegistry({supabase,enabled=false,cursor=null,current=()=>true}={}){
  if(enabled!==true||!current())return null;
  const parsed=parsePlatformOversightCursor({cursor});
  if(!parsed.ok)throw new Error("Select a valid platform registry page.");
  const {data,error}=await supabase.auth.getSession();
  if(!current())return null;
  const session=data?.session,user=session?.user?.id;
  if(error||typeof user!=="string"||!UUID.test(user)||session.user.is_anonymous===true||
    typeof session.access_token!=="string"||!session.access_token.trim())throw new Error("Sign in to view the platform registry.");
  const {data:body,error:invokeError}=await supabase.functions.invoke("platform-oversight",{
    headers:{Authorization:"Bearer "+session.access_token},body:parsed.cursor?{cursor:parsed.cursor}:{},
  });
  if(!current())return null;
  const checked=await supabase.auth.getSession();
  if(!current()||checked.error||checked.data?.session?.user?.id!==user||checked.data.session.user.is_anonymous===true)return null;
  if(invokeError?.context?.status===403)return Object.freeze({access:"denied"});
  if(invokeError||body?.success!==true||!Array.isArray(body.companies)||body.companies.length>PLATFORM_OVERSIGHT_PAGE_SIZE)
    throw new Error("Could not verify the platform registry.");
  const rows=[],seen=new Set();
  for(const item of body.companies){
    const row=item?.company;
    const key=parsePlatformOversightCursor({cursor:{id:row?.id,created_at:row?.created_at}});
    if(!key.ok||seen.has(key.cursor.id)||key.cursor.id===parsed.cursor?.id||!name(row.name,200)||
      !name(row.slug,120)||!STATES.has(row.status))throw new Error("Invalid company registry row.");
    seen.add(key.cursor.id);
    rows.push(Object.freeze({id:key.cursor.id,name:row.name,slug:row.slug,status:row.status,createdAt:row.created_at}));
  }
  const next=parsePlatformOversightCursor({cursor:body.next_cursor});
  if(!Object.hasOwn(body,"next_cursor")||!next.ok)throw new Error("Invalid platform registry next page.");
  if(next.cursor&&(rows.length!==PLATFORM_OVERSIGHT_PAGE_SIZE||next.cursor.id!==rows.at(-1)?.id||
    next.cursor.created_at!==rows.at(-1)?.createdAt))throw new Error("Platform registry cursor does not match the page.");
  return Object.freeze({access:"allowed",rows:Object.freeze(rows),nextCursor:next.cursor?Object.freeze(next.cursor):null});
}
