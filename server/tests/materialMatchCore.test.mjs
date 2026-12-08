import test from 'node:test';
import assert from 'node:assert/strict';
import {matchMaterialLine,collectMaterialCandidates,prepareMatchMaterials} from '../src/services/materialMatchCore.js';
import {compareIdentity} from '../src/utils/subcontractBomIdentity.js';

const materials=[{id:1,material_code:'R1',material_name:'电阻',spec:'1K',package:'0201',manufacturer:null},{id:2,material_code:'R2',material_name:'电阻',spec:'1K/5%',package:'0201',manufacturer:null},{id:3,material_code:'C1',material_name:'电容',spec:'100nF/50V',package:'0402',manufacturer:'A'}];
test('legacy priority, reasons, candidate order and skip-DNP behavior are unchanged',()=>{
 const source={spec:'1k',package:'R_0201_Short_Pads',quantity:1};
 const r=matchMaterialLine(source,materials,0);assert.equal(r.selectedMaterialId,1);assert.equal(r.matchReason,'型号+规格（Footprint宽松）');
 const doubled=[...materials,{...materials[0],id:4,material_code:'R4'}],multiple=matchMaterialLine(source,doubled,0);assert.deepEqual(multiple.candidates.map(r=>r.id),[1,4]);
 assert.equal(matchMaterialLine({...source,materialCode:'C1'},materials,0).selectedMaterialId,3,'legacy code match must keep its first priority');
 assert.equal(matchMaterialLine({...source,spec:'NC',quantity:1},materials,0).status,'nc');
 assert.notEqual(matchMaterialLine({...source,spec:'NC',quantity:1},materials,0,{skipDnp:true}).status,'nc');
});
test('both domains enumerate the same core candidates; SI fallback and aliases do not approve substitutions',()=>{
 const targets=prepareMatchMaterials(materials);
 const hits=collectMaterialCandidates({spec:'1K',package:'R_0201_Short_Pads',quantity:1},targets,{canonical:true});assert.deepEqual(hits.map(r=>r.id),[1,2]);
 const cap=collectMaterialCandidates({spec:'0.1uF\\50V',package:'C_0402_ShortPads',quantity:1},targets,{canonical:true});assert.deepEqual(cap.map(r=>r.id),[3]);
 const alias=collectMaterialCandidates({spec:'vendor-value',quantity:1},targets,{findAliasHits:()=>[{id:3,materialCode:'C1',spec:'100nF/50V',package:'0402'}]});assert.equal(alias[0].matchReason,'别名匹配');
 for(const pkg of ['R_0201_Short_Pads','R_0201_ShortPads'])assert.equal(compareIdentity({model:'1k',package:pkg,unit:'PCS'},{model:'1K',package:'0201',unit:'PCS'}).safe,true);
 assert.equal(compareIdentity({model:'10nF-50V',package:'C_0402_ShortPads',unit:'PCS'},{model:'10nF/50V',package:'0402',unit:'PCS'}).safe,true);
 assert.equal(compareIdentity({model:'1k',package:'R_0201_Short_Pads',unit:'PCS'},{model:'1K/5%',package:'0201',unit:'PCS'}).safe,false);
 assert.equal(compareIdentity({model:'10nF/50V',package:'C_0402_1608Metric_ShortPads',unit:'PCS'},{model:'10nF/50V',package:'0402',unit:'PCS'}).safe,false);
});

test('unrecognized package names need review rather than invented incompatibility; explicit size and pin conflicts still block',()=>{
 const input={model:'STM32L431KBU3',package:'UFQFPN-32(5x5)',unit:'PCS'},target={...input,package:'QFN-32'};
 const review=compareIdentity(input,target);assert.deepEqual(review.conflicts,[]);assert.ok(review.missing.some(s=>s.includes('封装描述待核对')));assert.equal(review.safe,false);
 assert.ok(compareIdentity({...input,package:'3OZ-28-WQFN_1'},{...input,package:'QFN-24'}).conflicts.some(s=>s.includes('引脚数')));
 assert.ok(compareIdentity({model:'1K',package:'R1225',unit:'PCS'},{model:'1K',package:'2512',unit:'PCS'}).conflicts.some(s=>s.includes('封装')));
 assert.ok(compareIdentity({model:'10nF/50V',package:'C0402',unit:'PCS'},{model:'10nF/50V',package:'0201',unit:'PCS'}).conflicts.some(s=>s.includes('封装')));
});
