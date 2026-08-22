# 部署说明（未来换新 CloudBase 环境用）

这份文档按**当前仓库实际代码**整理。以后只拿到 GitHub 项目和一个新的腾讯云 CloudBase 环境时，按本文从零部署即可。

当前（即将停用）CloudBase 环境 ID：`warehouse-d1gjh1g0b573691eb`  
云托管服务名：`inventory`  
代码备份仓库：<https://github.com/Xavier1016-TvT/ck>

---

## 1. 项目技术栈

这是一个**前后端同仓**的 SMT 仓库 / 生产 / 采购 ERP。没有用 CloudBase 云数据库、云函数、云存储。业务数据在**容器里的 SQLite 文件**。

### 前端

| 项 | 实际使用 |
| --- | --- |
| 目录 | `web/` |
| 框架 | React 19 + React Router 7 |
| UI | Ant Design 6、`@ant-design/icons` |
| 构建 | Vite 8（开发端口 `127.0.0.1:5173`） |
| 其它 | dayjs、xlsx（BOM/备料导出） |
| 请求 | `web/src/api/client.js` 用相对路径 `/api`，**没有** `VITE_*` 环境变量 |

开发时 Vite 把 `/api`、`/uploads` 代理到 `http://localhost:3001`。  
生产时前端 `npm run build` 产物在 `web/dist`，由后端 Express **同一端口托管**（见 `server/src/app.js`）。

### 后端

| 项 | 实际使用 |
| --- | --- |
| 目录 | `server/` |
| 运行时 | Node.js（ESM） |
| 框架 | Express 4 |
| 鉴权 | JWT（`jsonwebtoken`）+ 密码哈希（`bcryptjs`） |
| 配置 | `dotenv` 读 `server/.env` |
| 日志 | morgan |
| 其它 | cors |

入口：`server/src/index.js` → 启动时自动 `bootstrapDatabase()`（建表 + 迁移 + 种子管理员）。

### 数据库

| 项 | 实际使用 |
| --- | --- |
| 类型 | **SQLite 单文件** |
| 驱动 | Node.js 内置 `node:sqlite`（`DatabaseSync`），**不是** MySQL / 腾讯云数据库 |
| 本地默认路径 | `server/data/inventory.db` |
| 云端路径 | `/mnt/data/inventory.db`（必须把 CFS/持久盘挂到 `/mnt/data`） |
| 初始化 | 启动即执行 `server/src/db/schema.sql`，再跑 `server/src/db/init.js` 里的增量迁移 |
| 手工命令 | `cd server && npm run db:init`（一般不必单独跑，`npm start` 会自动初始化） |

**没有** CloudBase 文档型数据库、**没有**云函数、**没有**对象存储（COS）。上传文件写在容器内 `server/uploads/`（BOM 源文件、物料图等），**不在 CFS 上**，重新发布容器会丢，除非另行挂盘或迁走。

### 主要 npm 依赖（业务相关）

**后端：** express、cors、dotenv、jsonwebtoken、bcryptjs、morgan  

**前端：** react、react-dom、react-router-dom、antd、@ant-design/icons、dayjs、xlsx、vite、@vitejs/plugin-react

根目录**没有** `package.json`，前后端各自安装。

---

## 2. 项目运行方式

### 环境要求

- **Node.js 22.5+**（推荐 22 或 24）。必须带内置 `node:sqlite`。Docker 镜像用的是 `node:22-bookworm-slim`。
- 包管理器：**npm**（已有 `server/package-lock.json`、`web/package-lock.json`）
- 不需要安装 MySQL、Redis、Python

### 本地开发（两个终端）

```bash
# 终端 1：后端
cd server
copy .env.example .env    # Windows；已有 .env 可跳过
npm install
npm run dev               # node --watch，默认 3001

# 终端 2：前端
cd web
npm install
npm run dev               # http://127.0.0.1:5173
```

浏览器打开 **http://127.0.0.1:5173**。  
种子管理员（仅当库里还没有该用户）：`.env` 里的 `ADMIN_USERNAME` / `ADMIN_PASSWORD`，示例文件是 `admin` / `admin123`。

健康检查：<http://localhost:3001/api/health>

### 生产构建（本机验证）

```bash
cd web && npm install && npm run build
cd ../server && npm install --omit=dev && npm start
```

有 `web/dist` 时，只开 **3001** 即可同时访问页面和 API。

### 生产镜像（CloudBase 实际用这个）

根目录 `Dockerfile`：

1. 安装 `server`（omit dev）和 `web` 依赖  
2. `cd web && npm run build`  
3. 工作目录 `/app/server`，`npm start`  
4. 容器环境变量见下文（已写在 Dockerfile 里）

---

## 3. CloudBase 部署信息

当前项目**只用了云托管（Cloud Run / 容器服务）**，配置在根目录 `cloudbaserc.json`：

```json
{
  "envId": "warehouse-d1gjh1g0b573691eb",
  "version": "2.0",
  "cloudrun": { "name": "inventory" }
}
```

换新环境后，把 `envId` 改成新的。服务名可继续用 `inventory`。

| CloudBase 能力 | 本项目是否使用 |
| --- | --- |
| 云托管（容器） | **是**，服务名 `inventory`，容器端口 **3001** |
| 云函数 | **否**，仓库里没有 `functions/` / `cloudfunctions/` |
| 云数据库（文档库） | **否** |
| 云存储 / COS | **否** |
| HTTP 访问服务（静态托管那套） | 不作为主入口；页面由容器自己提供 |
| CFS / 持久盘 | **必须**挂到容器 `/mnt/data`，否则每次发布都是空库 |

历史上本环境的公网域名形态类似：

`https://inventory-****-*.sh.run.tcloudbase.com`

新环境会换新域名。脚本里的默认值 `CLOUD_BASE` 指向旧地址，换环境后要改（见环境变量）。

CLI：本机曾用 **CloudBase CLI 3.5.7**（`npm i -g @cloudbase/cli`）。登录：`tcb login`。

实际部署命令（仓库根目录，会走 `Dockerfile`）：

```bash
tcb login
tcb cloudrun deploy -e <新环境ID> -s inventory --source . --port 3001 --force
```

若出现「是否灰度发布」，选 **No**（PowerShell 可：`"No`n" | tcb cloudrun deploy ...`）。

控制台看构建：

`https://tcb.cloud.tencent.com/dev?envId=<环境ID>#/platform-run/service/detail?serverName=inventory&tabId=deploy`

**发布后必做：** 在该服务的网络 / 存储里，把 CFS（或等价持久盘）挂到 **`/mnt/data`**。Dockerfile 已写死 `DB_PATH=/mnt/data/inventory.db`。不挂盘 = 每次发版库存和生产数据清空。

`.dockerignore` 会排除本地 `.db`、`data/`、`uploads/`、`.env`、`tmp-*`，避免把本机库打进镜像。

---

## 4. 环境变量

应用通过 `server/src/config/index.js` 和若干脚本读取。前端**没有**构建期环境变量。

### 运行时（服务真正用到的）

| 变量 | 用途 | 默认 / 生产建议 |
| --- | --- | --- |
| `PORT` | HTTP 端口 | `3001`（须与云托管端口一致） |
| `NODE_ENV` | Node 环境 | 镜像里是 `production` |
| `TZ` | 容器时区 | 镜像里是 `Asia/Shanghai` |
| `JWT_SECRET` | 签发登录 Token，**必须改成随机长串** | 代码兜底 `dev-secret`（不能用于生产） |
| `JWT_EXPIRES_IN` | Token 有效期 | `7d` |
| `DB_PATH` | SQLite 文件路径 | 本地 `./data/inventory.db`；云端 **`/mnt/data/inventory.db`** |
| `ADMIN_USERNAME` | 库为空时创建的管理员用户名 | `admin` |
| `ADMIN_PASSWORD` | 仅**首次建库**写入哈希；以后改 `.env` **不会**改已有账号密码 | 示例 `admin123`，生产务必改 |
| `BACKUP_DIR` | 整库备份目录 | 不设则在数据库同级 `backups/`；镜像默认 `/mnt/data/backups` |
| `BACKUP_KEEP_DAYS` | 备份保留天数 | `14` |
| `BACKUP_HOUR` | 每天几点自动备份（0–23） | `2`（上海时区） |
| `BACKUP_TZ` | 备份调度时区 | `Asia/Shanghai` |
| `BACKUP_SCHEDULE_ENABLED` | 设为 `0` 关闭进程内每日备份 | 默认开启 |

### 仅脚本使用（部署 ERP 本身可不配）

| 变量 | 用途 |
| --- | --- |
| `CLOUD_BASE` | 远程备份/恢复/巡检时访问的云端根 URL。不设则用代码里写死的**旧环境域名** |
| `STRICT_PROD_PATH` | 部署检查是否强制 `DB_PATH` 必须是 `/mnt/data/inventory.db` |
| `RESTORE_CHUNK` | 从备份灌云端时的分批条数 |
| `RESTORE_USER_PASSWORD` | 恢复用户表时的占位密码（脚本默认占位，不要写进仓库） |

### 已有本地文件，换环境要重新配

存在：

- `server/.env`（**已在 `.gitignore`，不会进 GitHub**）
- `server/.env.example`（在仓库里，无密钥）

当前本机 `.env` 里实际出现过的键名（此处不写值）：

`PORT`、`JWT_SECRET`、`JWT_EXPIRES_IN`、`DB_PATH`、`ADMIN_USERNAME`、`ADMIN_PASSWORD`

**新环境必须重新配置：** `JWT_SECRET`（新随机值）、`ADMIN_PASSWORD`（若是空库首次启动）、`DB_PATH=/mnt/data/inventory.db`、以及脚本用的 `CLOUD_BASE`（改成新公网域名）。  
不要把真实密钥写进 Git。

---

## 5. 数据库

- **类型：** SQLite 文件库，WAL 模式。
- **结构定义：** `server/src/db/schema.sql`
- **增量迁移：** `server/src/db/init.js` 的 `migrateSchema()`（只 `ALTER TABLE` 加列/加表，不删历史数据）
- **新建环境：** 容器第一次启动会自动建空库 + 管理员。若要带上旧业务数据，必须把备份的 `inventory.db` **拷到 CFS 的** `/mnt/data/inventory.db`（停服务或确认无写入后再拷）。

### 主要表（按业务）

| 分组 | 表名 |
| --- | --- |
| 账号 | `users` |
| 物料 / 库存 | `materials`、`inventory`、`inventory_batches`、`inbound_orders`、`inbound_items`、`outbound_orders`、`outbound_items`、`outbound_batch_allocs`、`adjust_orders`、`adjust_items`、`stock_transactions`、`stock_txn_batch_lines`、`sequence_counters` |
| 产品 / BOM | `products`、`product_components`、`product_knowledge`、`material_knowledge`、`material_aliases`、`boms`、`bom_items` |
| 生产 | `work_orders`、`work_order_items`、`work_order_bom_snapshot`、`work_order_milestones`、`work_order_prep_lists`、`work_order_prep_items`、`work_order_prep_item_sources`、`work_order_factory_sends`、`work_order_factory_send_items`、`work_order_factory_send_item_sources`、`kit_orders`、`kit_items`、`work_order_shipments`、`work_order_deliveries`、`work_order_produce_logs`、`wo_stock_locks`、`wo_stock_lock_logs` |
| 采购 | `suppliers`、`purchase_requests`、`purchase_request_items`、`purchase_orders`、`purchase_items`、`purchase_receipts`、`purchase_receipt_items`、`wo_purchase_arrived` |

演示数据（可选，会污染空库）：`cd server && npm run seed:demo`

备份：

```bash
cd server
npm run backup              # 本地 VACUUM INTO
npm run backup:remote       # 调云端 /api/maintenance/backup-db（需 CLOUD_BASE + 管理员账号）
```

恢复文件：`npm run db:restore`（见 `server/scripts/restore-db-file.js`）。

---

## 6. 从零重新部署（只记得 GitHub + 新 CloudBase）

1. 安装 Node.js 22+、Git、`npm i -g @cloudbase/cli`。
2. `git clone https://github.com/Xavier1016-TvT/ck.git`（或当时的备份仓），进入仓库根目录。
3. 本地可先按第 2 节跑通；复制 `server/.env.example` 为 `server/.env`，改 `JWT_SECRET` 和管理员密码。
4. 腾讯云开通新 CloudBase 环境，记下**新 envId**。改 `cloudbaserc.json` 的 `envId`。
5. `tcb login`，然后在仓库根目录执行：  
   `tcb cloudrun deploy -e <新envId> -s inventory --source . --port 3001 --force`  
   灰度问询选 No。
6. 控制台等镜像构建成功、服务状态 **normal**。
7. **挂载 CFS 到 `/mnt/data`**（与 Dockerfile 中 `DB_PATH`、`BACKUP_DIR` 一致）。不挂则空库且发版丢失。
8. 若有旧数据：把备份的 `inventory.db` 放到 CFS `/mnt/data/inventory.db`，必要时重启服务。没有备份就是空库，用 `.env` / 镜像环境变量里的账号登录。
9. 打开新的 `*.sh.run.tcloudbase.com` 域名，登录检查库存、生产单。脚本远程备份时把 `CLOUD_BASE` 改成这个新域名。
10. 生产务必使用强 `JWT_SECRET`；首次登录后尽快改管理员密码（改 `.env` 不能改已存在用户，需在系统用户页或 `server/scripts/reset-admin-password.js`）。

---

## 7. 命令速查

| 目的 | 命令 |
| --- | --- |
| 装依赖 | `cd server && npm install`　`cd web && npm install` |
| 开发后端 | `cd server && npm run dev` |
| 开发前端 | `cd web && npm run dev` |
| 构建前端 | `cd web && npm run build` |
| 生产启动 | `cd server && npm start` |
| 初始化库 | `cd server && npm run db:init` |
| 本地备份 | `cd server && npm run backup` |
| 部署检查 | `cd server && npm run predeploy:check:local` |
| 部署上云 | 仓库根目录：`tcb cloudrun deploy -e <envId> -s inventory --source . --port 3001 --force` |

---

## 8. 风险检查（现在停掉旧环境之前）

### 旧 CloudBase 到期 / 销毁后会消失

- 云托管服务 `inventory` 和它的公网域名  
- 环境 ID `warehouse-d1gjh1g0b573691eb` 及控制台配置  
- **挂在 `/mnt/data` 上的 SQLite 和自动备份**（这是全部业务账）  
- 容器里的 `server/uploads/`（BOM 原文件、图片；**不在 Git、也不在 CFS**）  
- 该环境上的 CFS 盘（若随环境释放）

### 已经在 GitHub 里的（代码不会因环境到期丢失）

- 前后端源码、`Dockerfile`、`cloudbaserc.json`、`schema.sql`、`init.js` 迁移  
- `.env.example`、`.dockerignore`、本 `DEPLOY.md`  
- **不包含** `.env`、`*.db`、`server/data/`、`web/dist`、`node_modules`

### 现在最好立刻备份（不要只依赖云环境）

1. **云端数据库文件** `/mnt/data/inventory.db`（以及 `/mnt/data/backups/` 里的整库备份）  
   可用登录后的维护接口，或本机：`cd server && npm run backup:remote`（先确认 `CLOUD_BASE` 仍指向还能访问的旧域名）。  
2. **本机** `server/data/inventory.db`（若日常也在本地录入）。  
3. **`server/uploads/`** 整目录（BOM 上传文件）。  
4. 把 `JWT_SECRET`、现用管理员密码记在密码本（不要提交 Git）。  
5. 记下当前 CloudBase 是否单独买了 CFS、到期时间；盘没了库就没了。

没有库文件备份，新环境只能从空库重新建档。

---

## 9. 未来重新部署 ERP 的最短清单（≤10 步）

1. 备份旧云 `/mnt/data/inventory.db`（以及 `uploads`），拷到自己电脑或网盘。  
2. `git clone` 本仓库，安装 Node 22+ 与 `@cloudbase/cli`。  
3. 新建 CloudBase 环境，修改 `cloudbaserc.json` 的 `envId`。  
4. `tcb login` 后在仓库根目录：`tcb cloudrun deploy -e <新envId> -s inventory --source . --port 3001 --force`。  
5. 等待服务 **normal**。  
6. 给该服务挂 CFS 到 **`/mnt/data`**。  
7. 把备份的 `inventory.db` 放到 `/mnt/data/inventory.db`（没有备份则跳过，用空库）。  
8. 配置强 `JWT_SECRET`；空库时设好首次 `ADMIN_USERNAME` / `ADMIN_PASSWORD`。  
9. 打开新的 `*.sh.run.tcloudbase.com`，用管理员登录验证。  
10. 把脚本里的 `CLOUD_BASE` 改成新域名，并确认每日备份写在 `/mnt/data/backups`。
