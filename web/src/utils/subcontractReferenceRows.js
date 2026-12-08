// Quantities remain decimal strings throughout display aggregation.
const units=value=>{const [whole,fraction='']=String(value??0).split('.');return BigInt(whole)*1000000n+BigInt(fraction.padEnd(6,'0'));};
const decimal=value=>`${value/1000000n}${value%1000000n?'.'+String(value%1000000n).padStart(6,'0').replace(/0+$/,''):''}`;
export function referenceRows(rows){
 const groups=new Map();
 for(const row of rows){
  const signature=row.ledger_mode&&row.external?.targetId?JSON.stringify(['ledger',row.external.targetId,row.dnp]):JSON.stringify([row.model,row.specification,row.package,row.brand,row.unit,row.stock_basis,row.dnp,row.external?.targetId,row.erp?.targetId,row.external?.selection?.targetId,row.erp?.selection?.targetId]);
  const group=groups.get(signature);
  if(group){group.sources.push(row);for(const field of ['demand','allocated','shortage'])group[field]=decimal(units(group[field])+units(row[field]));if(row.ledger_mode&&group.erp?.targetId!==row.erp?.targetId){group.erp={status:'multiple',reason:'来源行对应ERP物料不同，展开核对'};group.companyAvailable=null;}}
  else groups.set(signature,{...row,sources:[row]});
 }
 return [...groups.values()];
}
