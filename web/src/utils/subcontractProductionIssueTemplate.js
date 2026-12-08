import * as XLSX from 'xlsx';
import {standardIssueFields,standardIssueMetadata} from './subcontractProductionIssueHeader.js';

export function buildProductionIssueTemplate(example=false,factoryName=''){
 const sheet=XLSX.utils.aoa_to_sheet([
  standardIssueMetadata,
  example?['示例生产订单',2100,factoryName||'重庆']:['','',''],
  [],
  standardIssueFields,
  ...(example?[[1,'20pF/50V','0402',2100,'',2100],[2,'1K','0402',4200,'库存',''],[1,'100nF/50V','0603','','','']]:[]),
 ]);
 sheet['!cols']=[{wch:22},{wch:18},{wch:18},{wch:14},{wch:18},{wch:14}];
 const book=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(book,sheet,'生产发料清单');
 return book;
}
export function downloadProductionIssueTemplate(example,factoryName){
 XLSX.writeFile(buildProductionIssueTemplate(example,factoryName),example?'生产发料标准模板-示例.xlsx':'生产发料标准模板-空白.xlsx');
}
