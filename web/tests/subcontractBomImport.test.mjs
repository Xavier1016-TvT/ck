import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {readFileSync} from 'node:fs';
import {isDnpBomLine} from '../src/utils/bomDnp.js';
import {countDesignators,resolveBomQuantity} from '../src/utils/bomDesignator.js';
import {readSubcontractWorkbook,suggestBomMapping,bomMatrix,detectBomHeader,bomDescriptionOverride} from '../src/utils/subcontractBomImport.js';

// Exercise the actual exported parser without mounting the React page. This is
// the same extraction boundary used by the existing shared-BOM verification.
const page=readFileSync(new URL('../src/pages/boms/BomListPage.jsx',import.meta.url),'utf8');
const helpers=page.slice(page.indexOf('function pick(row,'),page.indexOf('function fileToBase64')).replaceAll('export function','function');
const {parseBomMatrix}=new Function('XLSX','isDnpBomLine','countDesignators','resolveBomQuantity',helpers+';return {parseBomMatrix};')(XLSX,isDnpBomLine,countDesignators,resolveBomQuantity);
test('BOM fields keep model/spec/package/brand separate, internal codes are not factory codes, numeric quantities keep raw precision',()=>{
 const book=XLSX.utils.book_new();const sheet=XLSX.utils.aoa_to_sheet([['说明'],['工厂料号','料号','型号','规格','封装','品牌','单位','单套用量'],['0001','B01','M','10K','0603','BR','PCS',0.100001]]);
 sheet.H3.z='0.00000000';XLSX.utils.book_append_sheet(book,sheet,'BOM');
 for(const bookType of ['xlsx','xls']){
  const s=readSubcontractWorkbook(XLSX.write(book,{type:'array',bookType}))[0],m=suggestBomMapping(s.matrix[1]);
  assert.deepEqual(m,{factory_code:0,bom_code:1,model:2,specification:3,package:4,brand:5,unit:6,designator:null,remark:null,per:7,total:null,dnp:null});
  const rows=bomMatrix(s,m,1);assert.equal(rows[2][0],'0001');assert.equal(rows[2][7],0.100001);
 }
 assert.equal(suggestBomMapping(['料号','用量']).factory_code,null);
 assert.equal(suggestBomMapping(['料号','用量']).bom_code,0);
});

test('VOLTARA title + second-row headers: Description is specification, Comment model, quantities remain distinct',()=>{
 for(const description of ['Description','description','DESCRIPTION',' dEsCrIpTiOn ']){
  const headers=['Qty','总用量','Comment',description,'Designator','备注'];
  const raw=[2,200,'10nF-50V','Capacitor 0402 10nF 50V','C1, C2','原始备注'];
  const matrix=[['Pick Place VOLTARA 70A 4in1 ESC'],headers,raw];
  const mapping=suggestBomMapping(headers);
  assert.equal(detectBomHeader(matrix),1);
  assert.deepEqual([mapping.per,mapping.total,mapping.model,mapping.specification,mapping.designator,mapping.remark],[0,1,2,3,4,5]);
  assert.equal(mapping.factory_code,null);assert.equal(mapping.bom_code,null);
  const parsed=parseBomMatrix(matrix);
  assert.equal(parsed.headerRowIndex,1);assert.equal(parsed.items.length,1);
  const item=parsed.items[0];assert.equal(item.spec,'10nF-50V');assert.equal(item.package,raw[3]);
  assert.equal(item.quantity,2);assert.equal(item.designator,'C1, C2');assert.equal(item.remark,'原始备注');
  const override={specification:'',package:item.package,...bomDescriptionOverride(headers,raw)};
  assert.equal(override.specification,raw[3]);assert.equal(override.package,'');
  assert.equal(mapping.total,1,'total is retained for demand cross-check, never used as unit quantity');
 }
});

test('Description fallback preserves explicit footprints and existing Chinese specification priority',()=>{
 const headers=['Comment','Description','Footprint','Qty','Designator'];
 const raw=['10nF','10nF/50V','C_0402_ShortPads',1,'C1'];
 assert.equal(parseBomMatrix([headers,raw]).items[0].package,'C_0402_ShortPads');
 assert.deepEqual(bomDescriptionOverride(headers,raw),{specification:'10nF/50V',package:'C_0402_ShortPads'});
 const chinese=['型号','规格','Description','数量','位号'];
 const row=['M1','QFN-20','some optional description',1,'U1'];
 assert.equal(parseBomMatrix([chinese,row]).items[0].package,'QFN-20');
 assert.deepEqual(bomDescriptionOverride(chinese,row),{});
 assert.equal(parseBomMatrix([['Comment','Footprint','Qty','Designator'],['1k','R_0201_Short_Pads',1,'R1']]).items[0].package,'R_0201_Short_Pads');
});

test('VOLTARA workbook retains source cells and explicit manual column mapping',()=>{
 const book=XLSX.utils.book_new();
 const matrix=[['Pick Place VOLTARA 70A 4in1 ESC'],['Qty','总用量','Comment','Description','Designator','备注'],[1,100,'NC','0402','C1','DNP']];
 XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(matrix),'BOM');
 const sheet=readSubcontractWorkbook(XLSX.write(book,{type:'array',bookType:'xlsx'}))[0];
 const header=detectBomHeader(sheet.matrix),mapping=suggestBomMapping(sheet.matrix[header]);
 assert.equal(mapping.specification,3);
 const manual={...mapping,specification:5};
 const rows=bomMatrix(sheet,manual,header);
 assert.equal(rows[2][manual.specification],'DNP');assert.equal(rows[2][mapping.specification],'0402');
 assert.equal(parseBomMatrix(sheet.matrix).items[0].dnp,true);
});
test('Chinese/English reordered daily BOM headers never treat total quantity as per-unit quantity',()=>{
 for(const headers of [['型号','规格','位号','备注','单用量','总用量'],['Total Qty','Notes','RefDes','Specification','Model','Unit Qty'],['Quantity (total)','Remark','Designator','Footprint','Value','Qty per board']]){
  const mapping=suggestBomMapping(headers);assert.equal(mapping.factory_code,null);assert.equal(mapping.bom_code,null);assert.notEqual(mapping.per,null);assert.notEqual(mapping.total,null);assert.notEqual(mapping.per,mapping.total);assert.notEqual(mapping.designator,null);assert.notEqual(mapping.remark,null);assert.equal(detectBomHeader([['产品说明'],[],headers]),2);
 }
 assert.equal(suggestBomMapping(['型号','总用量']).per,null);
 assert.equal(suggestBomMapping(['Part Number','Qty']).model,0);
 assert.equal(suggestBomMapping(['Part Number','Qty']).bom_code,null);
});
