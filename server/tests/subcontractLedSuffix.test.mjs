import test from 'node:test';
import assert from 'node:assert/strict';
import {parseIdentity,compareIdentity,explicitIncompatibility} from '../src/utils/subcontractBomIdentity.js';
import {reviewEvidence as differenceEvidenceError} from '../src/services/subcontractCorrespondence.js';

const led={model:'LED Blue',package:'LED_0402_1005Metric',unit:'PCS'};
const max={model:'MAX15462AATA+T',package:'TDFN-8(2x2)',unit:'PCS'};
test('LED category, color and real MPN stay separate; blue descriptions alone never auto-confirm',()=>{
 for(const target of [{model:'发光管0402',specification:'LEDB',unit:'PCS'},{model:'Blue 蓝色',package:'0402',kindHint:'LED灯 semiconductor',unit:'PCS'}]){
  const r=compareIdentity(led,target);assert.deepEqual(r.conflicts,[]);assert.equal(r.safe,false);assert.equal(r.source.properties.package,'0402');assert.equal(r.target.model,'');assert.equal(r.target.properties.color,'BLUE');assert.equal(r.reviewDifferences[0].kind,'led_identity');
  assert.ok(differenceEvidenceError(r,{verified:true,reason:'已核对同一物料'}));
  const reason=`LED Blue / ${r.reviewDifferences[0].targetModel}，依据：隔离模拟料盘标签及图纸，蓝色、实际型号和光电参数及封装一致（非生产依据）`;
  assert.equal(differenceEvidenceError(r,{verified:true,reason}),'');
 }
 assert.ok(compareIdentity(led,{model:'发光管0402',specification:'LEDR',unit:'PCS'}).conflicts.some(s=>s.includes('颜色')));
 assert.ok(compareIdentity(led,{model:'发光管0603',specification:'LEDB',unit:'PCS'}).conflicts.some(s=>s.includes('封装')));
 assert.ok(compareIdentity({...led,model:'LED Blue 3V 20mA'},{model:'LED Blue 2V 30mA',package:'0402',unit:'PCS'}).conflicts.some(s=>s.includes('耐压')));
 const real=compareIdentity({model:'LTST-C190TBKT',package:'0402',kindHint:'LED灯',unit:'PCS'},{model:'LTST-C190KRKT',package:'0402',kindHint:'LED灯',unit:'PCS'});assert.ok(real.conflicts.some(s=>s.includes('型号不同')));
});
test('only bounded +T/+ ordering suffix differences are reviewable and full originals are retained',()=>{
 for(const model of ['MAX15462AATA+','MAX15462AATA']){
  const r=compareIdentity(max,{model,package:'DFN-8',unit:'PCS'});assert.deepEqual(r.conflicts,[]);assert.equal(r.safe,false);assert.equal(r.source.model,max.model);assert.equal(r.target.model,model);assert.equal(r.reviewDifferences[0].baseModel,'MAX15462AATA');assert.ok(r.missing.some(s=>s.includes('后缀待核对')));
  for(const reason of ['已核对','后缀只是包装差异',`${max.model} / ${model} 已核对`])assert.ok(differenceEvidenceError(r,{verified:true,reason}));
  assert.equal(differenceEvidenceError(r,{verified:true,reason:`${max.model} / ${model}，依据：隔离模拟原厂订货说明，核对后缀为包装差异，电气和封装一致（非生产依据）`}),'');
 }
 for(const model of ['MAX15462BATA','MAX15462AATA+R','MAX15463AATA'])assert.ok(compareIdentity(max,{model,package:'DFN-8',unit:'PCS'}).conflicts.some(s=>s.includes('型号不同')));
 assert.ok(compareIdentity(max,{model:'MAX15462AATA',package:'QFN-24',unit:'PCS'}).conflicts.some(s=>s.includes('引脚数')));
 assert.ok(compareIdentity({...max,remark:'后缀T代表不同器件版本'},{model:'MAX15462AATA',package:'DFN-8',unit:'PCS'}).conflicts.length);
 assert.equal(explicitIncompatibility('后缀代表器件版本差异'),true);assert.equal(explicitIncompatibility('后缀仅包装，不代表器件版本差异'),false);
 assert.equal(parseIdentity(max).model,'MAX15462AATA+T');
});
