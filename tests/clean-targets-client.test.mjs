import test from 'node:test';
import assert from 'node:assert/strict';
import {saveCleanTarget} from '../platform/clean-targets-client.mjs';
test('company and employee target calls include explicit scope',async()=>{
 const calls=[];const supabase={rpc:async(...args)=>{calls.push(args);return {error:null}}};
 const base={supabase,companyId:'company-a',month:'2026-12',amount:100,isCurrent:()=>true};
 await saveCleanTarget(base);await saveCleanTarget({...base,employeeId:'employee-a'});
 assert.deepEqual(calls,[['clean_save_company_target',{p_company_id:'company-a',p_month_start:'2026-12-01',p_amount:100}],['clean_save_employee_target',{p_company_id:'company-a',p_month_start:'2026-12-01',p_amount:100,p_employee_id:'employee-a'}]]);
});
test('invalid input and stale context never send writes',async()=>{
 const base={supabase:{rpc:async()=>assert.fail('unexpected write')},companyId:'a',month:'2026-12',amount:100,isCurrent:()=>true};
 for(const patch of [{isCurrent:()=>false},{month:'2026-13'},{amount:NaN},{amount:-1},{companyId:''}]) await assert.rejects(saveCleanTarget({...base,...patch}));
});
test('context switch during save suppresses current result',async()=>{
 let current=true;
 const result=await saveCleanTarget({supabase:{rpc:async()=>{current=false;return {error:null}}},companyId:'a',month:'2026-12',amount:100,isCurrent:()=>current});
 assert.equal(result.isCurrent,false);
});
test('RPC errors propagate',async()=>{
 const error=new Error('denied');
 await assert.rejects(saveCleanTarget({supabase:{rpc:async()=>({error})},companyId:'a',month:'2026-12',amount:100,isCurrent:()=>true}),/denied/);
});
