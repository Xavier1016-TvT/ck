/**

 * 把本地 API 备份 JSON 恢复到云端（物料导入；跳过已存在编码）

 * 用法：

 *   node scripts/restore-cloud-from-backup.js

 *   node scripts/restore-cloud-from-backup.js path/to/backup.json

 */

import fs from 'fs';

import path from 'path';

import { fileURLToPath } from 'url';



const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE = process.env.CLOUD_BASE || 'https://inventory-287617-8-1440053635.sh.run.tcloudbase.com';

const USER = process.env.ADMIN_USERNAME || 'admin';

const PASS = process.env.ADMIN_PASSWORD || 'admin123';

const CHUNK = Number(process.env.RESTORE_CHUNK || 200);



async function req(pathname, { method = 'GET', token, body } = {}) {

  const res = await fetch(`${BASE}${pathname}`, {

    method,

    headers: {

      'Content-Type': 'application/json',

      ...(token ? { Authorization: `Bearer ${token}` } : {}),

    },

    body: body ? JSON.stringify(body) : undefined,

  });

  const json = await res.json();

  if (json.code !== 0) throw new Error(`${pathname}: ${json.message || res.status}`);

  return json.data;

}



function latestBackupFile() {

  const dir = path.resolve(__dirname, '../backups');

  const files = fs

    .readdirSync(dir)

    .filter((f) => f.startsWith('cloud-backup-') && f.endsWith('.json'))

    .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))

    .sort((a, b) => b.t - a.t);

  if (!files.length) throw new Error(`未找到备份：${dir}`);

  return path.join(dir, files[0].f);

}



async function main() {

  const file = process.argv[2]

    ? path.resolve(process.argv[2])

    : latestBackupFile();

  const backup = JSON.parse(fs.readFileSync(file, 'utf8'));

  const materials = backup.materials || [];

  console.log('[restore] file', file);

  console.log('[restore] materials', materials.length, 'users', (backup.users || []).length);



  const login = await req('/api/auth/login', {

    method: 'POST',

    body: { username: USER, password: PASS },

  });

  const token = login.token;



  let created = 0;

  let skipped = 0;

  const failed = [];



  for (let i = 0; i < materials.length; i += CHUNK) {

    const chunk = materials.slice(i, i + CHUNK).map((m) => ({

      materialCode: m.materialCode,

      materialName: m.materialName,

      spec: m.spec,

      package: m.package,

      category: m.category,

      subcategory: m.subcategory,

      brand: m.brand,

      remark: m.remark,

    }));

    const data = await req('/api/materials/import', {

      method: 'POST',

      token,

      body: { items: chunk },

    });

    created += data.created || 0;

    skipped += data.skipped || 0;

    if (Array.isArray(data.failed) && data.failed.length) {

      failed.push(...data.failed);

    }

    console.log(

      `[restore] chunk ${i + 1}-${i + chunk.length}/${materials.length}`,

      `created=${data.created} skipped=${data.skipped} failed=${(data.failed || []).length}`

    );

  }



  // 非 admin 用户：仅创建缺失账号（默认密码需事后重置）

  const users = (backup.users || []).filter((u) => u.username && u.username !== USER);

  for (const u of users) {

    try {

      await req('/api/users', {

        method: 'POST',

        token,

        body: {

          username: u.username,

          displayName: u.displayName || u.username,

          role: u.role || 'warehouse',

          password: process.env.RESTORE_USER_PASSWORD || 'ChangeMe123!',

        },

      });

      console.log('[restore] user created', u.username);

    } catch (err) {

      console.log('[restore] user skip/fail', u.username, err.message);

    }

  }



  console.log('[restore] done', { created, skipped, failed: failed.length });

  if (failed.length) {

    console.log('[restore] first failures', JSON.stringify(failed.slice(0, 10)));

  }

}



main().catch((err) => {

  console.error('[restore] failed:', err.message);

  process.exit(1);

});

