# SMT 库存系统 - 后端

## 技术栈

- Node.js + Express（ESM）
- SQLite（Node.js 内置 `node:sqlite`，本地免部署、无需 C++ 编译）
- JWT + bcryptjs

## 目录

```
server/
├── data/                 # SQLite 数据文件（自动生成，勿提交）
├── src/
│   ├── config/           # 环境配置
│   ├── constants/        # 固定分类等常量
│   ├── db/               # schema / 连接 / 初始化
│   ├── middleware/       # 鉴权、错误处理
│   ├── routes/           # 路由（按模块扩展）
│   ├── utils/            # 响应与错误工具
│   ├── app.js
│   └── index.js
├── .env.example
└── package.json
```

## 环境要求

- Node.js **22.5+**（推荐 24），使用内置 `node:sqlite`
- 无需安装 MySQL / Visual Studio

```bash
cd E:\仓库系统\server
npm install
npm run dev
```

默认端口：`3001`  
默认管理员：`admin` / `admin123`（见 `.env`）

## 已提供接口

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查 + DB 连通 |
| GET | `/api/meta/categories` | 物料固定分类枚举 |
