import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {readSubcontractWorkbook,suggestSubcontractMapping,subcontractImportMatrix,excelColumnLabel} from '../src/utils/subcontractImport.js';
import {parseUnits} from '../../server/src/services/subcontractService.js';
test('Excel reordered columns, headers, original zero/blank/code preservation and per-factory templates',()=>{
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['说明'],['Qty','Model','code','package'],[0,'M','0001','SOT'],['','N','0002','QFP']]),'库存');
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['数量','型号'],[12,'X']]),'其他');
  for(const bookType of ['xlsx','xls']){
    const parsed=readSubcontractWorkbook(XLSX.write(book,{type:'array',bookType}));
    assert.equal(parsed.length,2);assert.equal(parsed[0].matrix[2][0],'0');assert.equal(parsed[0].matrix[3][0],'');assert.equal(parsed[0].matrix[2][2],'0001');
    const guessed=suggestSubcontractMapping(parsed[0].matrix[1]);assert.equal(guessed.mapping.quantity,0);assert.equal(guessed.mapping.code,2);
    const custom={a:{headers:parsed[0].matrix[1],mapping:{quantity:0,code:2,model:1,specification:3,unit:null}}};
    assert.equal(suggestSubcontractMapping(parsed[0].matrix[1],custom).remembered,true);
    assert.equal(suggestSubcontractMapping(parsed[0].matrix[1],{}).remembered,false);
  }
});
import { mutationTopics } from '../src/workspace/dataInvalidation.js';

test('subcontract notifications do not invalidate formal stock or production',()=>{
  assert.deepEqual(mutationTopics('/api/subcontract/imports/preview','POST'),[]);
  assert.deepEqual(mutationTopics('/api/subcontract/imports/confirm','POST'),['subcontract']);
  assert.deepEqual(mutationTopics('/api/subcontract/factories/1','PATCH'),['subcontract']);
});

test('reported quantities: numeric, formatted, cached formula and text values use strict six-decimal validation',()=>{
  const examples=['97,667.100','635.000','2,000.000','2,031,309.540','0.470','0.000'];
  const expected=[97667100000,635000000,2000000000,2031309540000,470000,0];
  for(const kind of ['numeric','formula','text'])for(const bookType of ['xlsx','xls']){
    const sheet={F3:{t:'s',v:'料号'},G3:{t:'s',v:'品名'},H3:{t:'s',v:'规格'},I3:{t:'s',v:'现存量（库存单位）'},'!ref':'F3:I9'};
    examples.forEach((text,i)=>{
      const row=i+4;sheet[`F${row}`]={t:'n',v:i+1,z:'000000'};
      sheet[`G${row}`]={t:'s',v:`MODEL${i}`};sheet[`H${row}`]={t:'s',v:'0603'};
      sheet[`I${row}`]=kind==='text'?{t:'s',v:text}:{t:'n',v:Number(text.replaceAll(',','')),z:'#,##0.00000000',...(kind==='formula'?{f:text.replaceAll(',','')}: {})};
    });
    const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'库存');
    const parsed=readSubcontractWorkbook(XLSX.write(book,{type:'array',bookType}))[0];
    assert.equal(parsed.matrix[2][5],'料号');assert.equal(parsed.matrix[2][8],'现存量（库存单位）');
    assert.equal(parsed.matrix[3][5],'000001','keep formatted factory codes');
    const data=subcontractImportMatrix(parsed,8,2);
    assert.deepEqual(data.slice(3).map(r=>parseUnits(r[8])),expected);
    assert.deepEqual(examples.map(parseUnits),expected);
    if(kind!=='text'){
      assert.equal(parsed.cells.I4.value,97667.1);assert.equal(parsed.cells.I4.display,'97,667.10000000');
      assert.throws(()=>parseUnits(parsed.matrix[3][8]),/最多6位小数/,'old display-text path rejects format padding');
    }
  }
  assert.equal(excelColumnLabel(5,'料号'),'F 列「料号」');
  assert.equal(excelColumnLabel(8,'现存量'),'I 列「现存量」');
  assert.equal(excelColumnLabel(26,'型号'),'AA 列「型号」');
});

test('blank, errors, negative, suffixes and excess precision still fail after Excel extraction',()=>{
  for(const value of ['',null,-1,'abc','12 PCS','1,23.000','1.0000001','#DIV/0!','#VALUE!'])assert.throws(()=>parseUnits(value));
  assert.equal(parseUnits('0.000001'),1);
  const sheet=XLSX.utils.aoa_to_sheet([['数量'],[0],[-1],['12 PCS'],[''],[0.000001],[0.0000001]]);
  sheet.A8={t:'e',v:7,f:'1/0'};sheet.A9={t:'e',v:15,f:'1+"bad"'};sheet.A10={t:'n',f:'SUM(B10:C10)'};sheet['!ref']='A1:A10';
  const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'库存');
  const parsed=readSubcontractWorkbook(XLSX.write(book,{type:'array',bookType:'xlsx'}))[0];
  const matrix=subcontractImportMatrix(parsed,0,0);
  assert.equal(parseUnits(matrix[1][0]),0);assert.equal(parseUnits(matrix[5][0]),1);
  for(const r of [2,3,4,6,7,8,9])assert.throws(()=>parseUnits(matrix[r][0]),`row ${r+1}`);
  assert.equal(matrix[7][0],'#DIV/0!');assert.equal(matrix[8][0],'#VALUE!');
  assert.equal(matrix[9][0],'#FORMULA_NO_RESULT!');
  assert.equal(subcontractImportMatrix({matrix:[['Qty'],['']],cells:{A2:{type:'n',formula:'SUM(B2:C2)'}}},0,0)[1][0],'#FORMULA_NO_RESULT!');
});
