import test from "node:test";
import assert from "node:assert/strict";
import {checkLinkedReportCustomers} from "../platform/company-linked-report-customer-payload.mjs";
const row={phone:" 01000000001 ",whatsapp_username:"@Fixture.A",notes:" synthetic ",is_foreign:false,
  apps:[{application_type_id:"1",amount:25.5}]};
test("linked report customer shape normalizes only contact and bounded exact application fields",()=>{
 assert.deepEqual(checkLinkedReportCustomers([row],1),[{...row,phone:"01000000001",whatsapp_username:"@fixture.a",notes:"synthetic"}]);
 assert.equal(checkLinkedReportCustomers([{...row,company_id:"other"}],1),null);
 assert.equal(checkLinkedReportCustomers([row],2),null);
});
test("linked report payload rejects duplicate contacts/apps, malformed amount and invalid forms",()=>{
 for(const value of [[row,row],[{...row,apps:[...row.apps,...row.apps]}],
   [{...row,apps:[{application_type_id:"1",amount:1.001}]}],[{...row,is_foreign:true}]]){
   assert.equal(checkLinkedReportCustomers(value,value.length),null);
 }
});
