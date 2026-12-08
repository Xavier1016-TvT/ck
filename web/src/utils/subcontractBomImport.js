import {readSubcontractWorkbook,subcontractImportMatrix} from './subcontractImport.js';
export {readSubcontractWorkbook};
export const bomFields=[['factory_code','工厂料号（可选）'],['bom_code','BOM自身编码（可选）'],['model','型号'],['specification','规格'],['package','封装'],['brand','品牌'],['unit','单位'],['designator','位号'],['remark','备注'],['per','单用量'],['total','总用量（仅核对）'],['dnp','不贴标记']];
const aliases={factory_code:['工厂料号','工厂编码','外协料号'],bom_code:['料号','编码','物料编码','bom编码','partnumber','materialcode'],model:['型号','规格型号','model','mpn','comment','value','part'],specification:['规格','specification','参数','description'],package:['封装','package','footprint','封装形式'],brand:['品牌','厂家','制造商','brand','manufacturer'],unit:['单位','unit','uom'],designator:['位号','designator','refdes','reference','references','designators'],remark:['备注','remark','remarks','note','notes'],per:['单用量','单套用量','单板用量','用量','数量','quantity','qty','qty.','qtyper','unitqty','quantityper','quantityperboard'],total:['总用量','总数量','需求量','需求数量','total','totalqty','totalquantity','requiredqty'],dnp:['不贴标记','不贴','dnp','fitted','populate','是否贴装','装配']};
const headerKey=v=>String(v??'').normalize('NFKC').trim().toLowerCase().replace(/[.\s_()（）]/g,'');
aliases.bom_code=aliases.bom_code.filter(v=>v!=='partnumber');aliases.bom_code.push('bomcode','itemcode');
aliases.model.push('partnumber','manufacturerpartnumber','mfrpartnumber','modelno','物料型号');
aliases.per.push('singleqty','singlequantity','perunit','perboard','qty/board','qty/unit','quantity/board','quantity/unit','qtyperboard','unitquantity','单用量pcs');
aliases.total.push('quantitytotal');
export function suggestBomMapping(headers){
 const mapping={},used=new Set();
 for(const [key] of bomFields){const col=headers.findIndex((v,i)=>!used.has(i)&&aliases[key].includes(headerKey(v)));mapping[key]=col<0?null:col;if(col>=0)used.add(col);}
 return mapping;
}
export function bomMatrix(sheet,mapping,header){return subcontractImportMatrix(sheet,mapping.per,header);}
// The shared ERP parser exposes specification as `package`. In the comparison
// table Description belongs to specification, and must not be cleared by the
// original-row overrides or mistaken for an explicit Footprint.
export function bomDescriptionOverride(headers,raw){
 const mapping=suggestBomMapping(headers),col=mapping.specification;
 if(col==null||headerKey(headers[col])!=='description')return {};
 return {specification:String(raw[col]??'').trim(),package:mapping.package==null?'':String(raw[mapping.package]??'').trim()};
}
export function detectBomHeader(matrix){let best=0,score=0;for(let i=0;i<Math.min(matrix.length,30);i++){const mapping=suggestBomMapping(matrix[i]);const n=Object.values(mapping).filter(v=>v!==null).length;if(n>score&&n>=2){score=n;best=i;}}return best;}
