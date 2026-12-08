import test from 'node:test';
import assert from 'node:assert/strict';
import {referenceRows} from '../src/utils/subcontractReferenceRows.js';
test('duplicate quantity display uses six-place decimal sums and retains original sources without summing shared stock',()=>{
 const a={source_row:2,model:'C',specification:'0603',demand:'0.000001',allocated:'0.000001',shortage:'0',referenceAvailable:'10',companyAvailable:70,external:{targetId:1},erp:{targetId:2}};
 const rows=referenceRows([a,{...a,source_row:3,demand:'0.2',allocated:'0.1',shortage:'0.1',referenceAvailable:'9.999999'},{...a,source_row:4,specification:'0805'}]);
 assert.equal(rows.length,2);assert.equal(rows[0].demand,'0.200001');assert.equal(rows[0].allocated,'0.100001');assert.equal(rows[0].shortage,'0.1');assert.equal(rows[0].referenceAvailable,'10');assert.equal(rows[0].companyAvailable,70);assert.equal(rows[0].sources.length,2);assert.equal(a.demand,'0.000001');
});
test('ledger material merge shows one projected balance for total demand and keeps raw rows for source review',()=>{
 const a={ledger_mode:true,source_row:2,model:'10nF-50V',package:'C0402',unit:'PCS',demand:'30',referenceGroupDemand:'60',referenceCurrent:'100',referenceProjected:'40',referenceGap:'0',external:{targetId:1},erp:{targetId:2},companyAvailable:0};
 const rows=referenceRows([a,{...a,source_row:3,model:'10nF/50V',package:'0402',unit:'pcs'}]);assert.equal(rows.length,1);assert.equal(rows[0].demand,'60');assert.equal(rows[0].referenceGroupDemand,'60');assert.equal(rows[0].referenceProjected,'40');assert.equal(rows[0].referenceCurrent,'100');assert.equal(rows[0].companyAvailable,0);assert.equal(rows[0].sources[1].package,'0402');
});
