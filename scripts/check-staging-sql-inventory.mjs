/** Offline only: load and hash reviewed drafts without executing or exporting SQL. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root=new URL("../",import.meta.url);
const sections=["first_wave_fixture","writer_key_rehearsal","later_reviews"];
const byId={foundation:"20261205_workspace_membership_foundation",backfill:"20261206_operational_company_id_backfill",
  writer_keys:"20261213_pre_cutover_legacy_writer_keys"};
const offlineId=/^[a-z_]+$/;
const draftPath=/^supabase\/drafts\/\d{8}_[a-z0-9_]+\.sql\.draft$/;
const keys=(v,n)=>!!v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===n.length&&n.every(k=>Object.hasOwn(v,k));
function require(ok,message){if(!ok)throw Error(message);}

export async function verifyStagingInventory(inventory,fetchFile) {
  require(keys(inventory,["version","kind",...sections,"files","unverified"])&&inventory.version===1&&
    inventory.kind==="offline_review_not_a_migration","Invalid offline review inventory");
  require(JSON.stringify(inventory.first_wave_fixture)===JSON.stringify(["foundation","backfill"])&&
    JSON.stringify(inventory.writer_key_rehearsal)===JSON.stringify(["writer_keys"])&&Array.isArray(inventory.later_reviews),
    "Unexpected synthetic execution scope or order");
  require(Array.isArray(inventory.files)&&inventory.files.length>=3&&Array.isArray(inventory.unverified)&&
    ["hosted_schema_and_existing_triggers","production_backup_and_rollback","staging_and_release_approval"].every(k=>inventory.unverified.includes(k)),
    "Required release blockers must stay explicit");
  const grouped=sections.flatMap(s=>inventory[s]);
  require(grouped.length===inventory.files.length&&new Set(grouped).size===grouped.length,"Duplicate or unclassified draft");
  const prior=new Set(), paths=new Set(), sources={};
  for(let i=0;i<inventory.files.length;i++){
    const row=inventory.files[i];
    require(keys(row,["id","path","sha256","after"])&&row.id===grouped[i]&&offlineId.test(row.id)&&
      draftPath.test(row.path)&&!paths.has(row.path)&&/^[a-f0-9]{64}$/.test(row.sha256)&&
      Array.isArray(row.after)&&new Set(row.after).size===row.after.length,"Invalid draft inventory row");
    if(Object.hasOwn(byId,row.id))
      require(row.path==="supabase/drafts/"+byId[row.id]+".sql.draft","Unexpected file in synthetic rehearsal");
    require(row.after.every(id=>prior.has(id)),"Draft is ordered before its prerequisite: "+row.id);
    if(row.id==="backfill")require(row.after.includes("foundation"),"Backfill must follow foundation");
    if(row.id==="writer_keys")require(row.after.includes("backfill"),"Writer key rehearsal is separate and follows backfill");
    const bytes=await fetchFile(row.path);
    require(Buffer.isBuffer(bytes)&&createHash("sha256").update(bytes).digest("hex")===row.sha256,
      "Draft changed since the scope review: "+row.id);
    prior.add(row.id);paths.add(row.path);
    if(inventory.first_wave_fixture.includes(row.id))sources[row.id]=bytes.toString("utf8");
  }
  return {sources,report:{scope:"review_inventory_only",synthetic_first_wave:inventory.first_wave_fixture,
    separate_writer_key_rehearsal:inventory.writer_key_rehearsal,
    other_review_drafts:inventory.later_reviews,unverified:inventory.unverified,
    deployment_approved:false,queries_executed:0}};
}
export async function loadCheckedStagingInventory(){
  const inventory=JSON.parse(await readFile(new URL("supabase/checks/staging_review_inventory.json",root),"utf8"));
  return verifyStagingInventory(inventory,path=>readFile(new URL(path,root)));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(process.argv.length!==2)throw Error("Offline inventory accepts no URLs or database arguments.");
    console.log(JSON.stringify((await loadCheckedStagingInventory()).report,null,2));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
