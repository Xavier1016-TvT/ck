// Standalone disposable fixture; never reads or copies the production database.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import * as XLSX from 'xlsx';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'subcontract-planning-ui-'));
const ledgerSample=process.env.SUBCONTRACT_REFERENCE_SAMPLE==='1';
const caseSample=ledgerSample||process.env.SUBCONTRACT_BOM_10NF_SAMPLE==='1';
const dualSample=caseSample||process.env.SUBCONTRACT_BOM_DUAL_SAMPLE==='1';
process.env.DB_PATH=path.join(directory,'isolated.db');process.env.DB_OPEN_EXISTING_ONLY='0';process.env.JWT_SECRET='disposable-reference-order-test';
const {bootstrapDatabase}=await import('../../server/src/db/init.js');
const {getDb,closeDatabase}=await import('../../server/src/db/index.js');
const {installSubcontract}=await import('../../server/src/db/subcontractSchema.js');
const {installPlanning}=await import('../../server/src/db/subcontractPlanningSchema.js');
const {installReference}=await import('../../server/src/db/subcontractReferenceSchema.js');
const stock=await import('../../server/src/services/subcontractService.js');
const plan=await import('../../server/src/services/subcontractPlanningService.js');
const {createApp}=await import('../../server/src/app.js');
const {signToken}=await import('../../server/src/middleware/auth.js');
const {readSubcontractWorkbook,bomMatrix,suggestBomMapping}=await import('../src/utils/subcontractBomImport.js');
bootstrapDatabase();const db=getDb();installSubcontract(db);installPlanning(db);
const user=db.prepare("SELECT * FROM users WHERE role='admin' LIMIT 1").get();const f=stock.saveFactory({name:'隔离验收厂'},user.id);
const matrix=[['料号','型号','规格','单位','数量'],ledgerSample?['0001010123','电容0402','10nF/50V','PCS',100]:caseSample?['00001010046','电容0201','10nF/50V','PCS','85877.98']:dualSample?['0001','电容0603','0.1uF/50V','PCS',15]:['0001','MODEL','10K','PCS',100]];
if(dualSample){const mid=Number(db.prepare("INSERT INTO materials(material_code,material_name,spec,package,manufacturer,unit,category) VALUES('ERP-C01','电容','100nF/50V','0603','YAGEO','PCS','passive')").run().lastInsertRowid);db.prepare('INSERT INTO inventory(material_id,quantity) VALUES(?,100)').run(mid);}
if(caseSample){db.exec("UPDATE materials SET material_code='PC0032',spec='10nF/50V',package='0201',manufacturer=NULL WHERE material_code='ERP-C01'; UPDATE inventory SET quantity=0;");}
if(ledgerSample){db.exec("UPDATE materials SET material_code='PC0084',package='0402' WHERE material_code='PC0032'");const mid=db.prepare("SELECT id FROM materials WHERE material_code='PC0084'").get().id;const out=Number(db.prepare("INSERT INTO outbound_orders(order_no,outbound_type,status,operator_id,department,confirmed_at) VALUES('ISOLATED-SEND','other','confirmed',?,'隔离验收厂',datetime('now','localtime'))").run(user.id).lastInsertRowid);db.prepare('INSERT INTO outbound_items(outbound_order_id,material_id,quantity) VALUES(?,?,100)').run(out,mid);}
const initial={factoryId:f.id,matrix,headerRow:0,mapping:{code:0,model:1,specification:2,unit:3,quantity:4},asOf:'2026-10-01T10:00',filename:'样例库存.xlsx',fileBase64:Buffer.from(JSON.stringify(matrix)).toString('base64'),sheetName:'库存',requestKey:randomUUID()};
stock.confirm({...initial,token:stock.preview(initial).token},user.id);
if(ledgerSample)installReference(db);
for(const [orderNo,per] of [['演示A',7],['演示B',5]]){
 const wb=XLSX.utils.book_new();const rows=ledgerSample?[['型号','规格','Footprint','位号','备注','单用量'],['10nF-50V','','C0402','C1-C7','隔离页面样例',7],['10nF/50V','','0402','C8-C14','隔离页面样例',7]]:caseSample?[['型号','规格','Footprint','位号','备注','单用量'],['10nF-50V','','C0201','C1-C6','模拟输入，非用户原始BOM',6]]:dualSample?[['型号','规格','位号','备注','单用量','总用量'],['电容','0603 100nF/50V','C1,C2','',2,20],['NC','0603','C3','不贴','',0]]:[['工厂料号','BOM编码','型号','规格','封装','品牌','单位','单套用量'],['0001','B001','MODEL','10K','0603','YAGEO','PCS',per]];XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'BOM');
 const bytes=XLSX.write(wb,{type:'buffer',bookType:'xlsx'});fs.writeFileSync(path.join(directory,orderNo+'.xlsx'),bytes);
 const sheet=readSubcontractWorkbook(bytes)[0],mapping=suggestBomMapping(sheet.matrix[0]);
 const body={factoryId:f.id,orderNo,orderQuantity:10,filename:orderNo+'.xlsx',fileBase64:bytes.toString('base64'),sheetName:sheet.name,headerRow:0,mapping,matrix:bomMatrix(sheet,mapping,0),requestKey:randomUUID()};
 plan.saveDemand({...body,token:plan.previewDemand(body).token},user.id);
}
const api=await new Promise(resolve=>{const s=createApp().listen(0,'127.0.0.1',()=>resolve(s));});
const web=await createServer({configFile:false,root:fileURLToPath(new URL('../',import.meta.url)),plugins:[react(),{name:'disposable-planning-session',configureServer(vite){vite.middlewares.use('/__planning_session',(_req,res)=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify({token:signToken(user)}));});}}],server:{host:'127.0.0.1',port:5193,strictPort:true,proxy:{'/api':`http://127.0.0.1:${api.address().port}`}}});
try{
 await web.listen();console.log(JSON.stringify({database:process.env.DB_PATH,samples:directory,url:'http://127.0.0.1:5193/tests/subcontractPlanning.html'}));
 await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});
}finally{await web.close();await new Promise(resolve=>api.close(resolve));closeDatabase();}
