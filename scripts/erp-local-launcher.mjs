import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Verified local installation, deliberately NOT the handoff test copy.
const self = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(self), '..');
const databasePath = 'C:\\韩\\仓库\\server\\data\\inventory.db';
const stateDir = path.join(process.env.LOCALAPPDATA, 'ERP-new-local-launcher');
const stateFile = path.join(stateDir, 'session.json');
const lockFile = path.join(stateDir, 'launch.lock');
let ownsLock = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const file = (token, name) => path.join(stateDir, `${token}-${name}`);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const occupied = (port) => new Promise((resolve) => {
  const socket = net.connect(port, '127.0.0.1');
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('error', () => resolve(false));
  socket.setTimeout(1500, () => { socket.destroy(); resolve(true); });
});
function powershell(code) {
  return spawn('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(code, 'utf16le').toString('base64')], { stdio: 'inherit' });
}
const psQuote = (s) => "'" + s.replaceAll("'", "''") + "'";
function openWindow(role, token) {
  const command = `""${process.execPath}" "${self}" ${role} ${token}"`;
  return new Promise((resolve, reject) => {
    const child = powershell(`Start-Process -FilePath $env:ComSpec -ArgumentList @('/d','/k',${psQuote(command)}) -WindowStyle Normal`);
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error('无法打开服务窗口')));
  });
}
async function worker(role, token) {
  const session = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  if (session.token !== token || session.root !== root) throw new Error('启动会话不匹配');
  const web = role === 'frontend';
  process.chdir(path.join(root, web ? 'web' : 'server'));
  const servers = new Set();
  const identity = (req, res, next) => {
    if (req.url === '/__erp_launcher_identity') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ token, root, role, databasePath: web ? null : databasePath }));
    } else if (next) next();
    else return false;
    return true;
  };
  let vite;
  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    console.log('正在关闭本窗口启动的服务，等待在途请求结束……');
    if (vite) await vite.close();
    else {
      await Promise.all([...servers].map((s) => new Promise((resolve, reject) => s.close((e) => e ? reject(e) : resolve()))));
      const database = await import(pathToFileURL(path.join(root, 'server/src/db/index.js')));
      database.closeDatabase();
    }
    fs.writeFileSync(file(token, `${role}.stopped`), 'stopped');
    console.log('服务已安全关闭。此窗口可以关闭。');
    process.exit(0);
  }
  process.on('SIGINT', () => stop().catch(console.error));
  if (web) {
    const api = await import(pathToFileURL(path.join(root, 'web/node_modules/vite/dist/node/index.js')));
    vite = await api.createServer({ root: path.join(root, 'web'), plugins: [{ name: 'erp-launcher-identity', configureServer(server) { server.middlewares.use(identity); } }], server: { host: '127.0.0.1', port: 5173, strictPort: true } });
    await vite.listen();
    vite.printUrls();
  } else {
    process.env.PORT = '3001';
    process.env.DB_PATH = databasePath;
    process.env.DB_OPEN_EXISTING_ONLY = '1';
    const original = http.Server.prototype.listen;
    http.Server.prototype.listen = function (...args) {
      servers.add(this);
      const handlers = this.listeners('request');
      this.removeAllListeners('request');
      this.on('request', (req, res) => {
        if (!identity(req, res)) for (const handler of handlers) handler.call(this, req, res);
      });
      return original.apply(this, args);
    };
    await import(pathToFileURL(path.join(root, 'server/src/index.js')));
  }
  fs.writeFileSync(file(token, `${role}.ready`), String(process.pid));
  setInterval(() => {
    if (fs.existsSync(file(token, 'stop'))) stop().catch((e) => { console.error(e); process.exitCode = 1; });
  }, 500);
}
async function main(mode) {
  fs.mkdirSync(stateDir, { recursive: true });
  if (mode === 'stop') {
    if (!fs.existsSync(stateFile)) { console.log('没有本助手启动的会话；不会关闭其他服务。'); return; }
    const s = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (s.root !== root) throw new Error('会话不属于当前新版项目，不执行关闭。');
    fs.writeFileSync(file(s.token, 'stop'), 'stop');
    for (let i = 0; i < 60; i++) {
      const running = ['backend', 'frontend'].some((role) => {
        const ready = file(s.token, `${role}.ready`);
        return fs.existsSync(ready) && alive(Number(fs.readFileSync(ready, 'utf8'))) && !fs.existsSync(file(s.token, `${role}.stopped`));
      });
      if (!running) { console.log('本会话服务已停止。未操作其他 Node 进程。'); return; }
      await sleep(500);
    }
    throw new Error('仍有服务等待退出，请查看对应窗口。没有强制结束进程。');
  }
  if (mode !== 'start') throw new Error('参数必须为 start 或 stop');
  try { fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx' }); ownsLock = true; }
  catch {
    const owner = Number(fs.readFileSync(lockFile, 'utf8'));
    if (!owner || alive(owner)) throw new Error('另一个启动操作正在进行，请勿重复双击。');
    fs.unlinkSync(lockFile);
    fs.writeFileSync(lockFile, String(process.pid), { flag: 'wx' });
    ownsLock = true;
  }
  if (!fs.existsSync(databasePath) || !fs.statSync(databasePath).isFile()) throw new Error(`正式数据库不存在，禁止创建空库：${databasePath}`);
  for (const entry of ['server/src/index.js', 'server/node_modules', 'web/node_modules/vite/dist/node/index.js']) {
    if (!fs.existsSync(path.join(root, entry))) throw new Error(`正式项目缺少 ${entry}，不会创建空数据库或使用测试副本`);
  }
  const prior = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null;
  // Check BOTH ports before launching either service. HTTP accessibility alone
  // does not prove that a listener belongs to this version or database.
  const busy = {};
  for (const [role, port] of [['backend', 3001], ['frontend', 5173]]) {
    busy[role] = await occupied(port);
    if (!busy[role]) continue;
    let identity;
    try { identity = await (await fetch(`http://127.0.0.1:${port}/__erp_launcher_identity`, { signal: AbortSignal.timeout(1500) })).json(); } catch {}
    if (!prior || prior.root !== root || identity?.root !== root || identity?.role !== role || identity?.token !== prior.token || (role === 'backend' && identity.databasePath !== databasePath) || fs.existsSync(file(prior.token, 'stop'))) {
      throw new Error(`端口 ${port} 未能验证为本助手启动的新版服务。当前运行的是旧版服务，请先关闭旧服务后再启动新版。若是其他程序，请先释放该端口；不会杀进程。`);
    }
  }
  const token = prior && !fs.existsSync(file(prior.token, 'stop')) ? prior.token : randomUUID();
  fs.writeFileSync(stateFile, JSON.stringify({ token, root, time: new Date().toISOString() }));
  for (const [role, port] of [['backend', 3001], ['frontend', 5173]]) {
    if (busy[role]) {
      console.log(`${port} 已在运行，检查就绪后复用，不重复启动。`);
    } else {
      for (const suffix of ['ready', 'stopped']) {
        const marker = file(token, `${role}.${suffix}`);
        if (fs.existsSync(marker)) fs.unlinkSync(marker);
      }
      await openWindow(role, token);
    }
  }
  for (let i = 0; i < 60; i++) {
    try {
      const [backend, frontend] = await Promise.all([
        fetch('http://127.0.0.1:3001/api/health', { signal: AbortSignal.timeout(1500) }),
        fetch('http://127.0.0.1:5173/home', { signal: AbortSignal.timeout(1500) }),
      ]);
      if (backend.ok && frontend.ok) {
        const health = await backend.json();
        const html = await frontend.text();
        if (health.code === 0 && health.data?.database === 'ok' && html.includes('SMT')) {
          console.log('服务就绪，正在打开 ERP 首页。');
          return;
        }
      }
    } catch { /* Existing services may still be starting. */ }
    await sleep(500);
  }
  throw new Error('服务未就绪或端口被其他程序占用，请查看服务窗口；未结束任何进程。');
}
try {
  if (['backend', 'frontend'].includes(process.argv[2])) await worker(process.argv[2], process.argv[3]);
  else await main(process.argv[2]);
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { if (ownsLock) fs.unlinkSync(lockFile); }
