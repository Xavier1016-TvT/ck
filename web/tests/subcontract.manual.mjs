// Isolated acceptance only. Explicit backup -> NEW temporary copy. Never opens the source DB writable.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import * as XLSX from 'xlsx';
if(!process.env.SUBCONTRACT_TEST_BACKUP)throw Error('请指定已有备份 SUBCONTRACT_TEST_BACKUP');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'subcontract-acceptance-'));
process.env.DB_PATH=path.join(dir,'test.db');fs.copyFileSync(process.env.SUBCONTRACT_TEST_BACKUP,process.env.DB_PATH);
process.env.DB_OPEN_EXISTING_ONLY='1';process.env.JWT_SECRET='isolated-subcontract-acceptance';
const {initDatabase,closeDatabase}=await import('../../server/src/db/index.js');
const {installSubcontract}=await import('../../server/src/db/subcontractSchema.js');
const {createApp}=await import('../../server/src/app.js');
const {signToken}=await import('../../server/src/middleware/auth.js');
const db=initDatabase();db.exec('BEGIN');try{installSubcontract(db);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');closeDatabase();throw e;}
const user=db.prepare("SELECT * FROM users WHERE role='admin' LIMIT 1").get();if(!user)throw Error('副本没有管理员');
const samples={
  'first.xlsx':[['编码','型号','规格','单位','数量'],['A001','STM32','LQFP','PCS',1000],['A002','MOS','SOT23','PCS',0]],
  'next.xlsx':[['说明：表头在第二行'],['Qty','Model','code','package'],[600,'STM32','A001','LQFP']],
  'bad.xlsx':[['编码','型号','规格','单位','数量'],['A001','STM32','LQFP','PCS',''],['A001','WRONG','LQFP','PCS',20]],
};
for(const [name,rows] of Object.entries(samples)){const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'库存');fs.writeFileSync(path.join(dir,name),XLSX.write(book,{type:'buffer',bookType:'xlsx'}));}
const api=await new Promise(resolve=>{const s=createApp().listen(0,'127.0.0.1',()=>resolve(s));});
const server=await createServer({configFile:false,root:fileURLToPath(new URL('../',import.meta.url)),plugins:[react(),{name:'subcontract-test-session',configureServer(vite){
  vite.middlewares.use('/__subcontract_test_session',(_req,res)=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify({token:signToken(user)}));});
}}],server:{host:'127.0.0.1',port:5192,strictPort:true,proxy:{'/api':`http://127.0.0.1:${api.address().port}`}}});
try{
  await server.listen();console.log('隔离数据库：'+process.env.DB_PATH);console.log('Excel测试文件：'+dir);console.log('打开：http://127.0.0.1:5192/tests/subcontract.html');console.log('与正式 5173 独立。结束请 Ctrl+C。');
  await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});
}finally{await server.close();await new Promise(resolve=>api.close(resolve));closeDatabase();}
