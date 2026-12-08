// Read-only execution check, deliberately incapable of starting a migration.
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {checkBackupSnapshots} from './lib/sqliteSnapshotCheck.mjs';

const options={};for(let i=2;i<process.argv.length;i+=2){const key=process.argv[i];if(!['--database','--backup','--expected','--report'].includes(key)||!process.argv[i+1]||options[key])throw Error('检查参数无效或重复');options[key]=process.argv[i+1];}
for(const key of ['--database','--backup','--expected'])if(!options[key]||!fs.statSync(options[key]).isFile())throw Error('必须指定已有文件：'+key);
if(fs.realpathSync(options['--database']).toLowerCase()===fs.realpathSync(options['--backup']).toLowerCase())throw Error('源库和备份必须是不同文件');
const approval=JSON.parse(fs.readFileSync(options['--expected'],'utf8'));
if(!approval.state?.definitions||!approval.state?.tables)throw Error('审批前检查记录不完整');
const source=new DatabaseSync(options['--database'],{readOnly:true}),saved=new DatabaseSync(options['--backup'],{readOnly:true});let result;
try{
 source.exec('PRAGMA query_only=ON');saved.exec('PRAGMA query_only=ON');const version=source.prepare('PRAGMA data_version').get().data_version;
 source.exec('BEGIN');saved.exec('BEGIN');result=checkBackupSnapshots(source,saved,approval.state);saved.exec('ROLLBACK');source.exec('ROLLBACK');
 if(source.prepare('PRAGMA data_version').get().data_version!==version)throw Error('检查期间源库有其他连接提交，必须停止');
 result={passed:true,checkedAt:new Date().toISOString(),database:path.resolve(options['--database']),backup:path.resolve(options['--backup']),...result,migrationExecuted:false};
 if(options['--report'])fs.writeFileSync(options['--report'],JSON.stringify(result,null,2),{flag:'wx'});
 console.log(JSON.stringify(result,null,2));
}catch(e){process.exitCode=1;console.error('备份检查失败，禁止继续：'+e.message);}finally{source.close();saved.close();}
