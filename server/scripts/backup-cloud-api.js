/**
 * 从云端 API 备份档案与业务数据到本地 JSON（不重启、不部署）
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.CLOUD_BASE || 'https://inventory-287617-8-1440053635.sh.run.tcloudbase.com';
const USER = process.env.ADMIN_USERNAME || 'admin';
const PASS = process.env.ADMIN_PASSWORD || 'admin123';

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

async function listAll(fetchPage) {
  const all = [];
  let page = 1;
  const pageSize = 100;
  for (;;) {
    const data = await fetchPage(page, pageSize);
    const list = data.list || [];
    all.push(...list);
    if (all.length >= (data.total || 0) || list.length === 0) break;
    page += 1;
  }
  return all;
}

async function main() {
  const login = await req('/api/auth/login', {
    method: 'POST',
    body: { username: USER, password: PASS },
  });
  const token = login.token;

  const materials = await listAll((page, pageSize) =>
    req(`/api/materials?page=${page}&pageSize=${pageSize}`, { token })
  );
  const users = await listAll((page, pageSize) =>
    req(`/api/users?page=${page}&pageSize=${pageSize}`, { token })
  );
  const inventory = await listAll((page, pageSize) =>
    req(`/api/inventory?page=${page}&pageSize=${pageSize}`, { token })
  );
  const inbounds = await listAll((page, pageSize) =>
    req(`/api/inbounds?page=${page}&pageSize=${pageSize}`, { token })
  );
  const outbounds = await listAll((page, pageSize) =>
    req(`/api/outbounds?page=${page}&pageSize=${pageSize}`, { token })
  );
  const adjusts = await listAll((page, pageSize) =>
    req(`/api/adjusts?page=${page}&pageSize=${pageSize}`, { token })
  );
  const transactions = await listAll((page, pageSize) =>
    req(`/api/stock-transactions?page=${page}&pageSize=${pageSize}`, { token })
  );

  const batchesByMaterial = {};
  for (const row of inventory) {
    const mid = row.materialId;
    if (!mid || batchesByMaterial[mid]) continue;
    try {
      const data = await req(`/api/inventory/${mid}/batches?includeClosed=1`, { token });
      batchesByMaterial[mid] = data.list || [];
    } catch {
      batchesByMaterial[mid] = [];
    }
  }

  const backup = {
    exportedAt: new Date().toISOString(),
    base: BASE,
    counts: {
      materials: materials.length,
      users: users.length,
      inventory: inventory.length,
      inbounds: inbounds.length,
      outbounds: outbounds.length,
      adjusts: adjusts.length,
      transactions: transactions.length,
      batchMaterials: Object.keys(batchesByMaterial).length,
    },
    materials,
    users: users.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      status: u.status,
    })),
    inventory,
    inbounds,
    outbounds,
    adjusts,
    transactions,
    batchesByMaterial,
  };

  const outDir = path.resolve(__dirname, '../backups');
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outFile = path.join(outDir, `cloud-backup-${stamp}.json`);
  fs.writeFileSync(outFile, JSON.stringify(backup, null, 2), 'utf8');
  console.log('[backup] saved', outFile);
  console.log('[backup] counts', JSON.stringify(backup.counts));
}

main().catch((err) => {
  console.error('[backup] failed:', err.message);
  process.exit(1);
});
