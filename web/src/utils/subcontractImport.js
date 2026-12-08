import * as XLSX from 'xlsx';
export const importFields=[['code','工厂原编码'],['model','型号'],['specification','规格'],['unit','单位'],['quantity','数量'],['stockBasis','库存口径'],['warehouse','存储仓库']];
export const excelColumnLabel=(index,header)=>`${XLSX.utils.encode_col(index)} 列「${header||'(空表头)'}」`;
export function readSubcontractWorkbook(buffer){
  const book=XLSX.read(buffer,{type:'array',raw:true,codepage:65001,cellNF:true,sheetStubs:true});
  return book.SheetNames.map(name=>{
    const sheet=book.Sheets[name];
    if(!sheet['!ref'])return {name,matrix:[],cells:{}};
    const end=XLSX.utils.decode_range(sheet['!ref']).e;
    if(end.r>=5001||end.c>=100)throw Error('工作表范围超过5001行或100列，请去掉多余格式或拆分表格');
    // Always retain actual Excel row/column coordinates, including empty leading rows/columns.
    const matrix=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',raw:false,blankrows:true,range:{s:{r:0,c:0},e:end}});
    const cells={};
    for(const [address,cell] of Object.entries(sheet)){
      if(address.startsWith('!'))continue;
      const {r,c}=XLSX.utils.decode_cell(address);
      if(r>end.r||c>end.c)continue;
      cells[address]={type:cell.t,value:cell.v,display:cell.w??XLSX.utils.format_cell(cell),formula:cell.f,format:cell.z};
      // sheet_to_json normally turns Excel errors into blanks; retain errors explicitly.
      if(cell.t==='e')matrix[r][c]=cells[address].display||'#ERROR!';
    }
    return {name,matrix,cells,merges:sheet['!merges']||[]};
  });
}
export function subcontractImportMatrix(sheet,quantityColumn,headerRow){
  return sheet.matrix.map((row,r)=>{
    const copy=[...row];
    if(r<=headerRow||quantityColumn==null)return copy;
    const cell=sheet.cells?.[XLSX.utils.encode_cell({r,c:quantityColumn})];
    // Only the selected quantity uses the raw numeric value (including cached formula results).
    // Codes keep formatted leading zeros. Text quantities still face strict backend validation.
    if(cell?.type==='n'&&typeof cell.value==='number')copy[quantityColumn]=cell.value;
    if(cell?.formula&&(cell.value==null||cell.type==='z'))copy[quantityColumn]='#FORMULA_NO_RESULT!';
    return copy;
  });
}
export function suggestSubcontractMapping(headers,templates={}){
  const normalized=headers.map(v=>String(v??'').trim());
  const saved=Object.values(templates).find(t=>JSON.stringify(t.headers.map(v=>String(v??'').trim()))===JSON.stringify(normalized));
  if(saved)return {mapping:saved.mapping,remembered:true};
  const aliases={code:['工厂编码','品号','原编码','物料编码','编码','料号','code','part number'],model:['型号','物料型号','品名','model','mpn'],specification:['规格','封装','specification','package'],unit:['单位','unit'],quantity:['库存','库存数量','现存量(库存单位)','结存','数量','qty','quantity','stock']};
  const used=new Set();const mapping={};
  aliases.warehouse=["存储仓库","仓库","仓库名称","存储地点名称","存储地点","warehouse"];
  aliases.stockBasis=['库存口径','数量口径','stock basis'];
  for(const [key] of importFields){const index=normalized.findIndex((v,i)=>!used.has(i)&&aliases[key].includes(v.toLowerCase()));mapping[key]=index<0?null:index;if(index>=0)used.add(index);}
  return {mapping,remembered:false};
}
