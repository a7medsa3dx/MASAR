import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {loadCheckedStagingInventory,verifyStagingInventory} from "../scripts/check-staging-sql-inventory.mjs";

const root=new URL("../",import.meta.url);
const fetchFile=path=>readFile(new URL(path,root));
const fixtures=()=>fetchFile("supabase/checks/staging_review_inventory.json").then(buffer=>JSON.parse(buffer.toString()));
test("the offline inventory returns only foundation and backfill to the first-wave fixture",async()=>{
 const {sources,report}=await loadCheckedStagingInventory();
 assert.deepEqual(Object.keys(sources),["foundation","backfill"]);
 assert.deepEqual(report.separate_writer_key_rehearsal,["writer_keys"]);
 assert.ok(report.other_review_drafts.includes("approval_gateway"));
 assert.ok(report.unverified.includes("production_backup_and_rollback"));
 assert.equal(report.queries_executed,0);
 assert.equal(report.deployment_approved,false);
});
test("drift, sequence changes and executable paths are rejected before use",async()=>{
 const inventory=await fixtures();
 await assert.rejects(verifyStagingInventory(inventory,async path=>{
   const bytes=await fetchFile(path);
   return path===inventory.files[1].path?Buffer.concat([bytes,Buffer.from("\n-- drift")]):bytes;
 }),/Draft changed.*backfill/);
 const wrong=structuredClone(inventory);wrong.first_wave_fixture.reverse();
 await assert.rejects(verifyStagingInventory(wrong,fetchFile),/scope or order/);
 const failPath=structuredClone(inventory);failPath.files[0].path="supabase/drafts/../../outside.sql.draft";
 await assert.rejects(verifyStagingInventory(failPath,fetchFile),/Invalid draft inventory row/);
 const outOfOrder=structuredClone(inventory);outOfOrder.files.find(f=>f.id==="approval_writer").after=["approval_gateway"];
 await assert.rejects(verifyStagingInventory(outOfOrder,fetchFile),/before its prerequisite/);
 const noGate=structuredClone(inventory);
 noGate.unverified=noGate.unverified.filter(v=>v!=="production_backup_and_rollback");
 await assert.rejects(verifyStagingInventory(noGate,fetchFile),/release blockers/);
});
