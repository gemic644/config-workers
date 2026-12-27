# Config Workers

基于 Cloudflare Workers + KV 的个人配置中心：在管理页面中按**工作区**组织配置，每个工作区可以申请多个 **API Key**，并在工作区下创建 **Key / Value** 形式的配置文件。配置文件支持 JSON、YAML、TOML 和纯文本，并区分私有与公开两种可见性。

## 功能

- 工作区：名称唯一，创建后不可重名
- API Key：每个工作区可申请多个 API Key，用于读取该工作区下的私有文件
- 文件：在工作区下创建 Key 并编写对应的 Value，创建时不需要选择类型；可填写名称/备注，列表与编辑页优先显示名称，读取地址仍使用 Key
- 校验类型：编写 Value 时可选择校验类型；不选则自动推断，无法推断时按纯文本处理
- 可见性：私有文件需要 API Key 读取，公开文件可通过固定地址匿名读取
- 读取接口返回 Value 原文，并按格式设置 `Content-Type`
- 管理页面：令牌登录、工作区与 API Key 管理、文件编辑与删除、复制读取地址

## 目录结构

```
.
├── action.yml         GitHub Action 定义
├── fetch.mjs          GitHub Action 入口脚本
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

部署后打开 Worker 地址，使用 `ADMIN_TOKEN` 登录管理页面：

1. 新建工作区
2. 为工作区申请 API Key
3. 在工作区下新建文件，编写 Value 后保存

仓库已连接 Cloudflare Workers Builds：向 `main` 分支推送提交后会自动执行 `npx wrangler deploy` 完成部署。

## 校验类型与格式推断

创建文件时不需要选择类型。保存 Value 时可以选择校验类型：

| 校验类型 | 行为 |
| --- | --- |
| `auto`（默认） | 自动推断 JSON / TOML，不因解析失败而拒绝保存 |
| `json` / `yaml` / `toml` | 按所选格式解析校验，解析失败返回错误，不覆盖原内容 |
| `text` | 原样保存，不做任何校验 |

`auto` 的推断顺序为 JSON → TOML；只有能解析为对象或数组的内容才会被认定为结构化格式，其余（包括空内容、普通文本、单个标量、只有注释的文本）都按纯文本处理。

YAML 不参与自动推断：它的语法过于宽松，`a: b`、`- one`、`{abc}` 这类普通文本都是合法 YAML，自动推断会误标。需要 YAML 时请显式选择 `yaml`，否则以 `auto` 保存的 YAML 内容会以 `text/plain` 返回。

推断结果会记录为文件的格式，用于读取时的 `Content-Type`。格式在保存时确定，之后即使内容变化，读取时也不会重新推断。

## API

### 读取文件

#### 私有文件

私有文件需要携带该工作区的 API Key：

```bash
curl -H "Authorization: Bearer <api-key>" https://<your-worker>.workers.dev/api/w/<workspace>/<key>
curl -H "X-API-Key: <api-key>" https://<your-worker>.workers.dev/api/w/<workspace>/<key>
```

- API Key 缺失或无效返回 401
- 工作区或文件不存在返回 404

#### 公开文件

公开文件可以通过不含任何 Key 的固定地址匿名读取：

```bash
curl https://<your-worker>.workers.dev/api/public/<workspace>/<key>
```

- 该地址只对公开文件返回内容，私有文件或不存在的文件统一返回 404

#### 响应

- 成功：HTTP 200，响应体为 Value 原文
- `Content-Type`：`application/json` / `application/yaml` / `application/toml` / `text/plain`（附带 `charset=utf-8`）
- `X-Config-Format`：`json` / `yaml` / `toml` / `text`
- `X-Config-Visibility`：`private` / `public`
- 失败：JSON `{ "error": "..." }`

读取接口允许跨域（`Access-Control-Allow-Origin: *`，方法 `GET, OPTIONS`，请求头 `Authorization, X-API-Key`）。

### 管理 API

所有管理接口都需要请求头 `Authorization: Bearer <ADMIN_TOKEN>`。

| 方法   | 路径                                              | 说明 |
| ------ | ------------------------------------------------- | ---- |
| GET    | `/api/admin/workspaces`                           | 工作区名称列表 |
| POST   | `/api/admin/workspaces`                           | 创建工作区，请求体 `{ name }` |
| GET    | `/api/admin/workspaces/:ws`                       | 工作区详情（含 API Key 与文件列表） |
| DELETE | `/api/admin/workspaces/:ws`                       | 删除工作区及其全部文件和 API Key |
| POST   | `/api/admin/workspaces/:ws/apikeys`               | 申请 API Key，请求体 `{ label? }` |
| PATCH  | `/api/admin/workspaces/:ws/apikeys/:key`          | 修改 API Key 名称，请求体 `{ label }` |
| DELETE | `/api/admin/workspaces/:ws/apikeys/:key`          | 删除 API Key |
| POST   | `/api/admin/workspaces/:ws/files`                 | 新建文件，请求体 `{ key, name?, visibility? }` |
| GET    | `/api/admin/workspaces/:ws/files/:key`            | 获取文件 |
| PUT    | `/api/admin/workspaces/:ws/files/:key`            | 保存文件，请求体 `{ content, name?, validation?, visibility? }` |
| DELETE | `/api/admin/workspaces/:ws/files/:key`            | 删除文件 |

示例：

```bash
# 创建工作区
curl -X POST https://<your-worker>.workers.dev/api/admin/workspaces \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"prod"}'

# 申请 API Key
curl -X POST https://<your-worker>.workers.dev/api/admin/workspaces/prod/apikeys \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"label":"laptop"}'

# 新建文件（不需要指定类型）
curl -X POST https://<your-worker>.workers.dev/api/admin/workspaces/prod/files \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"key":"app.json","visibility":"private"}'

# 保存 Value（自动推断格式）
curl -X PUT https://<your-worker>.workers.dev/api/admin/workspaces/prod/files/app.json \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary '{"content":"{\"name\": \"demo\"}\n"}'

# 保存 Value（指定 JSON 校验并设为公开）
curl -X PUT https://<your-worker>.workers.dev/api/admin/workspaces/prod/files/app.json \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary '{"content":"{\"name\": \"demo\"}\n","validation":"json","visibility":"public"}'
```

请求体说明：

- 工作区名称与文件 Key：只能包含字母、数字、点、下划线和连字符，以字母或数字开头，最长 128 个字符；工作区名称区分大小写
- `name`：文件名称/备注，可选，最长 128 个字符；`PUT` 不传时保留原有名称
- `content`：字符串，最大 1 MiB（1,048,576 字符）
- `validation`：`auto`（默认）/ `json` / `yaml` / `toml` / `text`
- `visibility`：`private`（默认）/ `public`；`PUT` 不传时保留原有可见性
- `label`：API Key 名称/备注，可选，最长 64 个字符，可通过 `PATCH` 修改

## 数据模型

KV 中的键：

| 键 | 内容 |
| --- | --- |
| `__workspaces__` | 工作区名称索引（JSON 数组） |
| `ws:<workspace>` | 工作区记录：`name`、`createdAt`、`apiKeys`、`files`（文件条目含 `key`、`name`、`format`、`visibility`、`updatedAt`） |
| `ws:<workspace>:file:<key>` | 文件：`name`、`format`、`validation`、`content`、`visibility`、`updatedAt` |

KV 的 `list()` 是最终一致的，列表统一读取显式索引；`__workspaces__` 缺失或损坏时会自动扫描重建。

## GitHub Action

仓库根目录提供 `action.yml`，可在 GitHub Actions 工作流中读取指定工作区与 Key 的配置值，输出为 `value`。

```yaml
- id: config
  uses: gemic644/config-workers@main
  with:
    url: https://<your-worker>.workers.dev
    workspace: prod
    api-key: ${{ secrets.CONFIG_API_KEY }}
    key: app.json

- run: echo "${{ steps.config.outputs.value }}"
```

输入参数：

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `url` | 是 | Config Workers 服务地址 |
| `workspace` | 是 | 工作区名称 |
| `api-key` | 是 | 工作区 API Key |
| `key` | 是 | 配置文件 Key |

输出参数：

| 参数 | 说明 |
| --- | --- |
| `value` | 配置文件 Value 原文（支持多行） |

## 安全说明

- `ADMIN_TOKEN` 只放在 Worker Secret 或本地 `.dev.vars` 中，不要提交到仓库
- API Key 只能读取所属工作区的私有文件；修改配置必须持有 `ADMIN_TOKEN`
- 公开文件可被任何人通过 `/api/public/<workspace>/<key>` 读取，不要存放敏感内容
- 服务端未配置 `ADMIN_TOKEN` 时，所有管理接口返回 503
- 配置存储在 KV，写入后其他边缘节点可能存在短暂延迟（最终一致）；读取响应已设置 `Cache-Control: no-store`

## 脚本

```bash
npm run dev        # 本地开发
npm run deploy     # 部署到 Cloudflare
npm run typecheck  # TypeScript 类型检查
```
