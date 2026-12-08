import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

// Ignore only the prototype of ordinary data records. Preserve keys, types, values,
// array order and binary data; never use JSON coercion to decide equality.
export function structuredValue(value,seen=new Set()){
 if(value===null)return ['null'];
 const type=typeof value;
 if(type==='string'||type==='boolean'||type==='undefined')return [type,value];
 if(type==='bigint')return ['bigint',value.toString()];
 if(type==='number'){if(!Number.isFinite(value))throw Error('比较数据包含非有限数字');return ['number',Object.is(value,-0)?'-0':value];}
 if(type!=='object')throw Error('比较数据包含非数据字段：'+type);
 if(seen.has(value))throw Error('比较数据包含循环引用');
 if(value instanceof Uint8Array)return ['bytes',Buffer.from(value).toString('base64')];
 if(!Array.isArray(value)&&Object.getPrototypeOf(value)!==Object.prototype&&Object.getPrototypeOf(value)!==null)throw Error('不支持的对象类型，禁止静默跳过');
 seen.add(value);
 try{
  if(Array.isArray(value)){
   if(Reflect.ownKeys(value).some(k=>k!=='length'&&(typeof k!=='string'||!/^\d+$/.test(k))))throw Error('数组包含额外字段');
   return ['array',value.length,Array.from({length:value.length},(_,i)=>Object.hasOwn(value,i)?structuredValue(value[i],seen):['hole'])];
  }
  const keys=Reflect.ownKeys(value);if(keys.some(k=>typeof k!=='string'))throw Error('比较数据包含Symbol字段');
  return ['record',keys.sort().map(key=>{const d=Object.getOwnPropertyDescriptor(value,key);if(!Object.hasOwn(d,'value'))throw Error('比较数据包含访问器字段');return [key,structuredValue(d.value,seen)];})];
 }finally{seen.delete(value);}
}
export function assertStructuredEqual(actual,expected,message='数据库结构或摘要不一致'){
 assert.deepStrictEqual(structuredValue(actual),structuredValue(expected),message);
}
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const digest=rows=>createHash('sha256').update(JSON.stringify(rows)).digest('hex');
export function captureSqliteSnapshot(db){
 const definitions=db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),tables={},typedTables={};
 for(const {name} of definitions.filter(r=>r.type==='table')){
  // Retain compatibility with the existing persisted approval snapshot format.
  const rows=db.prepare(`SELECT * FROM ${quote(name)}`).all().map(r=>JSON.stringify(r)).sort();
  tables[name]={count:rows.length,hash:digest(rows)};
  const columns=db.prepare(`PRAGMA table_xinfo(${quote(name)})`).all();
  const statement=db.prepare(`SELECT ${columns.flatMap((c,i)=>[`${quote(c.name)} AS ${quote('__value_'+i)}`,`typeof(${quote(c.name)}) AS ${quote('__type_'+i)}`]).join(',')} FROM ${quote(name)}`);
  statement.setReadBigInts(true);const values=statement.all();
  // Capture value and storage class together; do not depend on matching row orders
  // between separate SELECTs. INTEGER 1 and REAL 1.0 remain different.
  const typedRows=values.map(row=>JSON.stringify(columns.map((c,i)=>[c.name,row['__type_'+i],structuredValue(row['__value_'+i])]))).sort();
  typedTables[name]={columns,count:values.length,hash:digest(typedRows)};
 }
 return {state:{definitions,tables},typedTables};
}
export function assertSqliteIntegrity(db){
 assertStructuredEqual(db.prepare('PRAGMA integrity_check').all().map(r=>r.integrity_check),['ok'],'数据库完整性检查失败');
 assertStructuredEqual(db.prepare('PRAGMA foreign_key_check').all(),[],'数据库外键检查失败');
}
export function checkBackupSnapshots(source,backup,approved){
 assertSqliteIntegrity(source);assertSqliteIntegrity(backup);
 const current=captureSqliteSnapshot(source),saved=captureSqliteSnapshot(backup);
 assertStructuredEqual(saved.state,approved,'备份与审批依据的字段、类型、值、结构或摘要不同');
 assertStructuredEqual(current.state,saved.state,'源库与备份结构、表数量、行数或数据摘要不同');
 assertStructuredEqual(current.typedTables,saved.typedTables,'源库与备份字段定义、值类型或SQLite存储类型不同');
 return {tableCount:Object.keys(current.state.tables).length,schemaObjectCount:current.state.definitions.length,integrity:'ok',foreignKeyErrors:[],structuredComparison:true,sqliteStorageTypesChecked:true};
}
