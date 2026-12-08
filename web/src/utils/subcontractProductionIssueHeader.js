export const productionIssueFields=['数量','型号','封装','总用量','备注','发出数量'];

export const standardIssueMetadata=['订单名称','生产数量','外协厂'];
export const standardIssueFields=['单台用量',...productionIssueFields.slice(1)];
export const hasIssueHeader=sheet=>sheet.matrix.some(row=>productionIssueFields.every(name=>row.map(v=>String(v??'').trim()).includes(name)))||
 standardIssueMetadata.every((name,i)=>String(sheet.matrix[0]?.[i]??'').trim()===name);

export function productionIssueHeader(sheet) {
  const clean=value=>String(value??'').trim();
  if(standardIssueMetadata.every((name,i)=>clean(sheet.matrix[0]?.[i])===name)){
    const values=sheet.matrix[1]||[];
    const orderName=clean(values[0]),rawQty=clean(values[1]),productionQty=Number(rawQty),factoryName=clean(values[2]);
    if(!orderName)throw Error('标准模板 A2 缺少订单名称');
    if(!/^\d+$/.test(rawQty)||!Number.isSafeInteger(productionQty)||productionQty<=0)throw Error('标准模板 B2 生产数量必须为正整数');
    if(!factoryName)throw Error('标准模板 C2 缺少外协厂');
    if(!standardIssueFields.every((name,i)=>clean(sheet.matrix[3]?.[i])===name))throw Error('标准模板第 4 行字段不完整或顺序错误');
    return {header:3,columns:standardIssueFields.map((_,i)=>i),orderName,productionQty,factoryName,standard:true};
  }
  const header=sheet.matrix.findIndex(row=>productionIssueFields.every(name=>row.map(clean).includes(name)));
  if(header<0)throw Error('找不到完整发料清单表头');
  const columns=productionIssueFields.map(name=>sheet.matrix[header].map(clean).indexOf(name));
  const demandColumn=columns[3];
  const merged=sheet.merges?.find(range=>range.s.r===0&&range.s.c<=demandColumn&&range.e.c>=demandColumn);
  const qtyColumn=merged?.s.c??demandColumn;
  const raw=clean(sheet.matrix[0]?.[qtyColumn]).replace(/[,，]/g,'');
  const productionQty=/^\d+$/.test(raw)?Number(raw):0;
  const address=column=>{let result='';for(let n=column+1;n;n=Math.floor((n-1)/26))result=String.fromCharCode(65+(n-1)%26)+result;return result+'1';};
  if(!Number.isSafeInteger(productionQty)||productionQty<=0||header===0)
    throw Error('无法识别生产数量，请检查工作表「'+sheet.name+'」首行 '+address(qtyColumn)+'（总用量列上方或合并单元格起点）');
  const orderName=sheet.matrix[0].slice(0,qtyColumn).map(clean).find(value=>value&&!/^\d+$/.test(value));
  if(!orderName)throw Error('无法识别生产订单名称，请检查工作表「'+sheet.name+'」首行生产数量左侧');
  return {header,columns,orderName,productionQty};
}
