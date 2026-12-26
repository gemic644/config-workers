# Config Workers

基于 Cloudflare Workers + KV 的个人配置中心：每个 API Key 对应一份配置文件（JSON / YAML / TOML / 纯文本），支持私有（凭 Key 读取）和公开（无需 Key 读取）两种可见性，并可通过网页管理端申请 Key、编辑与删除配置。

## 功能

- 一个 Key 对应一份配置，Key 可由管理页面随机生成或自定义
- 配置区分私有（默认，需要 Key 读取）和公开（无需 Key，通过 `/api/public/<key>` 读取）
- 支持 JSON、YAML、TOML 和纯文本（`text`，不做格式校验），保存时按所选格式校验，保留原始排版和注释
- 读取接口返回原始配置文本，并按格式设置 `Content-Type`
- 管理页面：令牌登录、申请新 Key、切换配置、设置可见性、编辑保存、删除、复制 Key 与读取地址
- 读取接口支持 CORS

## 目录结构

```
.
├── public/            管理页面（HTML / CSS / 原生 JS）
├── src/index.ts       Worker：读取 API + 管理 API
├── wrangler.toml      Worker、KV、静态资源绑定
├── .dev.vars.example  本地环境变量示例
└── package.json
```

## 本地运行

```bash
npm install
cp .dev.vars.example .dev.vars   # 修改其中的 ADMIN_TOKEN
npm run dev
```

打开 <http://localhost:8787>，输入 `.dev.vars` 中的 `ADMIN_TOKEN` 登录。

本地 KV 数据保存在 `.wrangler/state`，不需要先创建远程 KV。

## 部署到 Cloudflare

```bash
npx wrangler login

# 1. 创建 KV 命名空间，将返回的 id 填入 wrangler.toml
npx wrangler kv namespace create CONFIG_KV

# 2. 设置管理令牌（管理页面和所有 /api/admin/* 接口使用）
npx wrangler secret put ADMIN_TOKEN

# 3. 部署
npm run deploy
```

部署后打开 Worker 地址，使用 `ADMIN_TOKEN` 登录管理页面，点击“申请新 Key”即可得到第一份配置。

仓库已连接 Cloudflare Workers Builds：向 `main` 分支推送提交后会自动执行 `npx wrangler deploy` 完成部署。

## API

### 读取配置

#### 私有配置（默认）

两种传 Key 的方式，返回内容相同：

```bash
# 方式一：Key 放在路径中，适合只能配置 URL 的客户端
curl https://<your-worker>.workers.dev/api/config/<key>

# 方式二：Key 放在 Header 中（推荐，避免 Key 出现在访问日志里）
curl -H "Authorization: Bearer <key>" https://<your-worker>.workers.dev/api/config
curl -H "X-API-Key: <key>" https://<your-worker>.workers.dev/api/config
```

#### 公开配置

公开配置可以通过不含任何 Key 的固定地址匿名读取：

```bash
curl https://<your-worker>.workers.dev/api/public/<key>
```

- `/api/public/<key>` 只对 `visibility = public` 的配置返回内容，私有配置或不存在的配置统一返回 404
- 已知 Key 时，公开配置仍可用上面的 `/api/config` 方式读取
- 公开配置的 Key 会出现在公开 URL 中，切换为公开前请确认配置内容不含敏感信息

#### 响应

- 成功：HTTP 200，响应体为配置原文
- `Content-Type`：`application/json` / `application/yaml` / `application/toml` / `text/plain`（附带 `charset=utf-8`）
- `X-Config-Format`：`json` / `yaml` / `toml` / `text`
- `X-Config-Visibility`：`private` / `public`
- 失败：JSON `{ "error": "..." }`，私有读取时 Key 缺失或非法返回 401，配置不存在返回 404

读取接口允许跨域（`Access-Control-Allow-Origin: *`，方法 `GET, OPTIONS`，请求头 `Authorization, X-API-Key`）。

### 管理 API

所有管理接口都需要请求头 `Authorization: Bearer <ADMIN_TOKEN>`。

| 方法   | 路径                     | 说明                                         |
| ------ | ------------------------ | -------------------------------------------- |
| GET    | `/api/admin/configs`     | 配置列表（Key、格式、可见性、更新时间）       |
| GET    | `/api/admin/configs/:key`| 获取指定配置的完整内容                       |
| PUT    | `/api/admin/configs/:key`| 创建或更新配置，请求体 `{ format, content, visibility? }` |
| DELETE | `/api/admin/configs/:key`| 删除配置                                     |
| POST   | `/api/admin/keys`        | 申请新 Key，请求体 `{ format?, key?, visibility? }` |

示例：

```bash
# 申请一个私有的 YAML 配置 Key（不传 key 则自动生成）
curl -X POST https://<your-worker>.workers.dev/api/admin/keys \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"format":"yaml","key":"my-app"}'

# 申请一个公开配置的 Key
curl -X POST https://<your-worker>.workers.dev/api/admin/keys \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"format":"json","key":"public-site","visibility":"public"}'

# 更新配置，并将可见性设为公开
curl -X PUT https://<your-worker>.workers.dev/api/admin/configs/my-app \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary '{"format":"yaml","content":"name: demo\nport: 8080\n","visibility":"public"}'
```

请求体说明：

- `format` 必须是 `json`、`yaml`、`toml` 或 `text`
- `content` 必须是字符串，最大 1 MiB（1,048,576 字符）；`json` / `yaml` / `toml` 需通过对应格式解析校验，`text` 原样保存不校验
- `visibility` 可选，必须是 `private`（默认）或 `public`；`PUT` 不传时保留原有可见性，新建时默认为 `private`
- 自定义 `key` 只能包含字母、数字、点、下划线和连字符，以字母或数字开头，最长 128 个字符

## 安全说明

- `ADMIN_TOKEN` 只放在 Worker Secret 或本地 `.dev.vars` 中，不要提交到仓库
- 读取 Key 只有读取权限，修改配置必须持有 `ADMIN_TOKEN`
- 公开配置可被任何人通过 `/api/public/<key>` 读取，其 Key 会暴露在 URL 中，不要存放敏感内容
- 服务端未配置 `ADMIN_TOKEN` 时，所有管理接口返回 503
- 优先使用 Header 传递私有配置的读取 Key；路径方式会让 Key 出现在访问日志中
- 配置存储在 KV，写入后其他边缘节点可能存在短暂延迟（最终一致）；读取响应已设置 `Cache-Control: no-store`

## 脚本

```bash
npm run dev        # 本地开发
npm run deploy     # 部署到 Cloudflare
npm run typecheck  # TypeScript 类型检查
```
