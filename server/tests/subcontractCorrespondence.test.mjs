import test from 'node:test';
import assert from 'node:assert/strict';
import {compareCorrespondence,correspondenceProfile,reviewEvidence} from '../src/services/subcontractCorrespondence.js';
import {collectMaterialCandidates,prepareMatchMaterials,matchMaterialLine} from '../src/services/materialMatchCore.js';

test('raw discovery is independent of semantic approval; legacy matching is unchanged',()=>{
 const raw={materialName:'固态电容',spec:'47uF-35V固态电容UMU1V470M0604UXU',quantity:1,identity:{model:'47uF-35V固态电容UMU1V470M0604UXU'}};
 const mats=prepareMatchMaterials([{id:1,material_code:'0001019802',material_name:'固态电容47uF-35V',spec:'UMU1V470M0604UXU',identity:{model:'固态电容47uF-35V',specification:'UMU1V470M0604UXU'}}]);
 const before=matchMaterialLine(raw,mats,0);
 assert.ok(collectMaterialCandidates(raw,mats,{rawSearch:true}).some(m=>m.id===1));
 assert.deepEqual(matchMaterialLine(raw,mats,0),before);
 const compared=compareCorrespondence({model:raw.spec,package:'CAP-SMD/6.3*4.5',unit:'PCS'},{model:mats[0].material_name,specification:mats[0].spec,unit:'PCS'});
 assert.deepEqual(compared.conflicts,[]);assert.ok(compared.missing.length);assert.equal(compared.safe,false);
 assert.equal(compared.source.model,'UMU1V470M0604UXU');assert.equal(compared.target.model,'UMU1V470M0604UXU');
 assert.ok(compareCorrespondence({model:raw.spec},{model:'47UF/35V UMV1V470MD604UXU 黑金'}).conflicts.some(s=>s.includes('型号不同')));
 assert.equal(correspondenceProfile({model:'固态电容'}).model,'');
 const untyped=compareCorrespondence({model:'MODEL',package:'0603',unit:'PCS'},{model:'WRONG',package:'0603',unit:'PCS'});
 assert.deepEqual(untyped.conflicts,[]);assert.ok(untyped.missing.length);assert.equal(untyped.safe,false,'untyped words are reviewable descriptions, not proven MPNs');
});

test('mixed descriptions can be reviewed but actual MPN and electrical conflicts cannot be approved',()=>{
 const source={model:'CH32V203F8U6',package:'QFN-20',unit:'PCS'};
 assert.ok(compareCorrespondence(source,{...source,model:'CH32V203F6U6'}).conflicts.length);
 assert.equal(correspondenceProfile({model:'NR4018-330M'}).properties.resistance,undefined,'MPN suffix must not become an electrical rating');
 assert.ok(compareCorrespondence({model:'LPS4018-333MRC'},{model:'LPS4018-333MRB/NR4018-330M'}).conflicts.length,'multiple explicit different MPNs are not missing data');
 assert.deepEqual(compareCorrespondence({model:'MSMA1225R0010FGM',package:'R1225'},{model:'MSMA1225R0010FGM',package:'1225'}).conflicts,[]);
 assert.ok(compareCorrespondence({model:'MSMA1225R0010FGM',package:'R1225'},{model:'MSMA1225R0010FGM',package:'2512'}).conflicts.length);
 const cap={model:'10nF-50V',package:'C0402',unit:'PCS'};
 for(const model of ['10nF/50V','10NF \\ 50v','0.01uF 50V'])assert.equal(compareCorrespondence(cap,{...cap,model}).safe,true);
 for(const patch of [{model:'10nF/25V'},{model:'100nF/50V'},{package:'0603'},{model:'10nF/50V 5%',specification:'10%'}])assert.ok(compareCorrespondence(cap,{...cap,...patch}).conflicts.length);
 const suffix=compareCorrespondence({model:'MAX15462AATA+T',package:'DFN8',unit:'PCS'},{model:'MAX15462AATA',package:'DFN8',unit:'PCS'});
 assert.deepEqual(suffix.conflicts,[]);assert.ok(suffix.missing.length);
 assert.ok(reviewEvidence(suffix,{reason:'已核对同一物料'}));
 assert.equal(reviewEvidence(suffix,{reason:'依据原厂订货说明核对电气和封装一致，仅包装后缀不同'}),'');
});
