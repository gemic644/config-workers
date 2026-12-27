import { parse as parseYaml } from "yaml";
import { parse as parseToml } from "smol-toml";

interface Env {
  CONFIG_KV: KVNamespace;
  ASSETS: Fetcher;
  ADMIN_TOKEN?: string;
}

const FORMATS = ["json", "yaml", "toml", "text"] as const;
type ConfigFormat = (typeof FORMATS)[number];

const VALIDATIONS = ["auto", ...FORMATS] as const;
type Validation = (typeof VALIDATIONS)[number];

const VISIBILITIES = ["private", "public"] as const;
type ConfigVisibility = (typeof VISIBILITIES)[number];

interface StoredFile {
  name: string;
  format: ConfigFormat;
  validation: Validation;
  content: string;
  visibility: ConfigVisibility;
  updatedAt: string;
}

interface ApiKeyEntry {
  key: string;
  label: string;
  createdAt: string;
}

interface FileEntry {
  key: string;
  name: string;
  format: ConfigFormat;
  visibility: ConfigVisibility;
  updatedAt: string;
}

interface WorkspaceRecord {
  name: string;
  createdAt: string;
  apiKeys: ApiKeyEntry[];
  files: FileEntry[];
}

const MAX_CONTENT_LENGTH = 1024 * 1024;
const MAX_LABEL_LENGTH = 64;
const MAX_FILE_NAME_LENGTH = 128;
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const NAME_RULE = "名称只能包含字母、数字、点、下划线和连字符，以字母或数字开头，最长 128 个字符";

// KV 的 list() 是最终一致的，列表统一走显式索引键。
// 工作区名称与文件 Key 都不允许包含 ":"，因此索引键不会与业务键冲突。
const WORKSPACE_INDEX_KEY = "__workspaces__";
const WORKSPACE_PREFIX = "ws:";
const FILE_PREFIX = ":file:";

const CONTENT_TYPES: Record<ConfigFormat, string> = {
  json: "application/json",
  yaml: "application/yaml",
  toml: "application/toml",
  text: "text/plain",
};

const READ_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, X-API-Key",
  "Access-Control-Expose-Headers": "X-Config-Format, X-Config-Visibility",
};

function jsonResponse(data: unknown, status = 200, headers?: HeadersInit): Response {
  const resultHeaders = new Headers(headers);
  resultHeaders.set("Content-Type", "application/json; charset=utf-8");
  resultHeaders.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status, headers: resultHeaders });
}

function isFormat(value: unknown): value is ConfigFormat {
  return typeof value === "string" && (FORMATS as readonly string[]).includes(value);
}

function isValidation(value: unknown): value is Validation {
  return typeof value === "string" && (VALIDATIONS as readonly string[]).includes(value);
}

function isVisibility(value: unknown): value is ConfigVisibility {
  return typeof value === "string" && (VISIBILITIES as readonly string[]).includes(value);
}

function isValidName(value: string): boolean {
  return NAME_PATTERN.test(value);
}

function safeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

function getBearerToken(request: Request): string | null {
  const header = request.headers.get("Authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

function parseContent(format: Exclude<ConfigFormat, "text">, content: string): string | null {
  try {
    if (format === "json") {
      JSON.parse(content);
    } else if (format === "yaml") {
      parseYaml(content);
    } else {
      parseToml(content);
    }
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function isStructured(value: unknown): boolean {
  return value !== null && typeof value === "object";
}

// 自动推断只认 JSON 和 TOML 这类严格格式，且必须是能解析成对象或数组的内容，其余按纯文本处理。
// YAML 语法宽松（"a: b"、"- one"、"{abc}" 都是合法 YAML），不参与推断，需要时请显式选择。
function inferFormat(content: string): ConfigFormat {
  if (content.trim() === "") return "text";
  try {
    if (isStructured(JSON.parse(content))) return "json";
  } catch {
    // 继续尝试下一种格式
  }
  try {
    const value = parseToml(content);
    // 只有注释的文本是合法的空 TOML 文档，不认定为 TOML
    if (isStructured(value) && Object.keys(value).length > 0) return "toml";
  } catch {
    // 不是 TOML
  }
  return "text";
}

function resolveFormat(
  validation: Validation,
  content: string,
): { ok: true; format: ConfigFormat } | { ok: false; error: string } {
  if (validation === "auto") return { ok: true, format: inferFormat(content) };
  if (validation === "text") return { ok: true, format: "text" };
  const parseError = parseContent(validation, content);
  if (parseError) {
    return { ok: false, error: `${validation.toUpperCase()} 解析失败：${parseError}` };
  }
  return { ok: true, format: validation };
}

function isApiKeyEntry(value: unknown): value is ApiKeyEntry {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ApiKeyEntry>;
  return (
    typeof candidate.key === "string" &&
    typeof candidate.label === "string" &&
    typeof candidate.createdAt === "string"
  );
}

function isFileEntry(value: unknown): value is FileEntry {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<FileEntry>;
  return (
    typeof candidate.key === "string" &&
    (candidate.name === undefined || typeof candidate.name === "string") &&
    isFormat(candidate.format) &&
    isVisibility(candidate.visibility) &&
    typeof candidate.updatedAt === "string"
  );
}

function parseWorkspace(raw: string): WorkspaceRecord | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const candidate = value as Partial<WorkspaceRecord>;
    if (typeof candidate.name !== "string") return null;
    return {
      name: candidate.name,
      createdAt: typeof candidate.createdAt === "string" ? candidate.createdAt : "",
      apiKeys: Array.isArray(candidate.apiKeys) ? candidate.apiKeys.filter(isApiKeyEntry) : [],
      files: Array.isArray(candidate.files)
        ? candidate.files
            .filter(isFileEntry)
            .map((file) => ({ ...file, name: file.name ?? "" }))
        : [],
    };
  } catch {
    return null;
  }
}

function parseWorkspaceNames(raw: string): string[] | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return null;
    return value.filter((item): item is string => typeof item === "string" && isValidName(item));
  } catch {
    return null;
  }
}

function parseStoredFile(raw: string): StoredFile | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const candidate = value as Partial<StoredFile>;
    if (!isFormat(candidate.format) || typeof candidate.content !== "string") return null;
    return {
      name: typeof candidate.name === "string" ? candidate.name : "",
      format: candidate.format,
      validation: isValidation(candidate.validation) ? candidate.validation : "auto",
      content: candidate.content,
      visibility: candidate.visibility === "public" ? "public" : "private",
      updatedAt: typeof candidate.updatedAt === "string" ? candidate.updatedAt : "",
    };
  } catch {
    return null;
  }
}

function workspaceKey(name: string): string {
  return `${WORKSPACE_PREFIX}${name}`;
}

function fileKey(name: string, key: string): string {
  return `${WORKSPACE_PREFIX}${name}${FILE_PREFIX}${key}`;
}

async function loadWorkspace(env: Env, name: string): Promise<WorkspaceRecord | null> {
  const raw = await env.CONFIG_KV.get(workspaceKey(name), "text");
  return raw === null ? null : parseWorkspace(raw);
}

async function saveWorkspace(env: Env, workspace: WorkspaceRecord): Promise<void> {
  await env.CONFIG_KV.put(workspaceKey(workspace.name), JSON.stringify(workspace));
}

async function loadFile(env: Env, name: string, key: string): Promise<StoredFile | null> {
  const raw = await env.CONFIG_KV.get(fileKey(name, key), "text");
  return raw === null ? null : parseStoredFile(raw);
}

async function rebuildWorkspaceNames(env: Env): Promise<string[]> {
  const names: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.CONFIG_KV.list({ prefix: WORKSPACE_PREFIX, cursor });
    for (const item of page.keys) {
      const name = item.name.slice(WORKSPACE_PREFIX.length);
      if (!name.includes(":")) names.push(name);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  await env.CONFIG_KV.put(WORKSPACE_INDEX_KEY, JSON.stringify(names));
  return names;
}

async function loadWorkspaceNames(env: Env): Promise<string[]> {
  const raw = await env.CONFIG_KV.get(WORKSPACE_INDEX_KEY, "text");
  if (raw !== null) {
    const parsed = parseWorkspaceNames(raw);
    if (parsed) return parsed;
  }
  return await rebuildWorkspaceNames(env);
}

function generateApiKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `cw_${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

function hasApiKey(workspace: WorkspaceRecord, candidate: string | null): boolean {
  if (!candidate) return false;
  let matched = false;
  for (const entry of workspace.apiKeys) {
    if (safeEqual(entry.key, candidate)) matched = true;
  }
  return matched;
}

function fileResponse(file: StoredFile): Response {
  const headers = new Headers(READ_CORS_HEADERS);
  headers.set("Content-Type", `${CONTENT_TYPES[file.format]}; charset=utf-8`);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Config-Format", file.format);
  headers.set("X-Config-Visibility", file.visibility);
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(file.content, { status: 200, headers });
}

async function loadWorkspaceFile(
  env: Env,
  name: string,
  key: string,
): Promise<{ workspace: WorkspaceRecord; file: StoredFile } | null> {
  const workspace = await loadWorkspace(env, name);
  if (!workspace) return null;
  const file = await loadFile(env, name, key);
  if (!file) return null;
  return { workspace, file };
}

function notFoundResponse(): Response {
  return jsonResponse({ error: "配置不存在" }, 404, READ_CORS_HEADERS);
}

// GET /api/w/:workspace/:key —— 需要该工作区的 API Key
async function handleReadFile(request: Request, env: Env, name: string, key: string): Promise<Response> {
  const workspace = isValidName(name) ? await loadWorkspace(env, name) : null;
  // 工作区不存在与 API Key 无效返回相同结果，避免暴露工作区是否存在
  const apiKey = getBearerToken(request) || request.headers.get("X-API-Key");
  if (!workspace || !hasApiKey(workspace, apiKey)) {
    return jsonResponse({ error: "缺少或无效的 API Key" }, 401, READ_CORS_HEADERS);
  }
  if (!isValidName(key)) return notFoundResponse();
  const file = await loadFile(env, name, key);
  if (!file) return notFoundResponse();
  return fileResponse(file);
}

// GET /api/public/:workspace/:key —— 仅公开文件，无需任何 Key
async function handleReadPublicFile(env: Env, name: string, key: string): Promise<Response> {
  if (!isValidName(name) || !isValidName(key)) return notFoundResponse();
  const loaded = await loadWorkspaceFile(env, name, key);
  if (!loaded || loaded.file.visibility !== "public") return notFoundResponse();
  return fileResponse(loaded.file);
}

type JsonBody = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

async function readJsonObject(request: Request): Promise<JsonBody> {
  const text = await request.text();
  if (text.trim() === "") return { ok: true, body: {} };
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { ok: false, error: "请求体必须是 JSON 对象" };
    }
    return { ok: true, body: value as Record<string, unknown> };
  } catch {
    return { ok: false, error: "请求体必须是合法的 JSON" };
  }
}

function methodNotAllowed(allow: string): Response {
  return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: allow });
}

async function createWorkspace(request: Request, env: Env): Promise<Response> {
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);

  const name = typeof parsed.body.name === "string" ? parsed.body.name.trim() : "";
  if (!isValidName(name)) {
    return jsonResponse({ error: `无效的工作区名称。${NAME_RULE}` }, 400);
  }
  if ((await loadWorkspace(env, name)) !== null) {
    return jsonResponse({ error: "工作区已存在" }, 409);
  }

  const workspace: WorkspaceRecord = {
    name,
    createdAt: new Date().toISOString(),
    apiKeys: [],
    files: [],
  };
  await saveWorkspace(env, workspace);

  const names = await loadWorkspaceNames(env);
  if (!names.includes(name)) {
    await env.CONFIG_KV.put(WORKSPACE_INDEX_KEY, JSON.stringify([...names, name]));
  }
  return jsonResponse(workspace, 201);
}

async function deleteWorkspace(env: Env, name: string): Promise<Response> {
  const workspace = await loadWorkspace(env, name);
  if (!workspace) return jsonResponse({ error: "工作区不存在" }, 404);

  await Promise.all(
    workspace.files.map((file) => env.CONFIG_KV.delete(fileKey(name, file.key))),
  );
  await env.CONFIG_KV.delete(workspaceKey(name));

  const names = await loadWorkspaceNames(env);
  await env.CONFIG_KV.put(
    WORKSPACE_INDEX_KEY,
    JSON.stringify(names.filter((item) => item !== name)),
  );
  return jsonResponse({ ok: true });
}

async function createApiKey(
  request: Request,
  env: Env,
  workspace: WorkspaceRecord,
): Promise<Response> {
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);

  const label = parsed.body.label === undefined ? "" : parsed.body.label;
  if (typeof label !== "string" || label.length > MAX_LABEL_LENGTH) {
    return jsonResponse({ error: `label 必须是长度不超过 ${MAX_LABEL_LENGTH} 的字符串` }, 400);
  }

  let key: string;
  do {
    key = generateApiKey();
  } while (workspace.apiKeys.some((entry) => entry.key === key));

  const entry: ApiKeyEntry = { key, label: label.trim(), createdAt: new Date().toISOString() };
  workspace.apiKeys.push(entry);
  await saveWorkspace(env, workspace);
  return jsonResponse(entry, 201);
}

async function updateApiKey(
  request: Request,
  env: Env,
  workspace: WorkspaceRecord,
  key: string,
): Promise<Response> {
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);

  const label = parsed.body.label;
  if (typeof label !== "string" || label.length > MAX_LABEL_LENGTH) {
    return jsonResponse({ error: `label 必须是长度不超过 ${MAX_LABEL_LENGTH} 的字符串` }, 400);
  }

  const entry = workspace.apiKeys.find((item) => item.key === key);
  if (!entry) return jsonResponse({ error: "API Key 不存在" }, 404);

  entry.label = label.trim();
  await saveWorkspace(env, workspace);
  return jsonResponse(entry);
}

async function deleteApiKey(
  env: Env,
  workspace: WorkspaceRecord,
  key: string,
): Promise<Response> {
  const remaining = workspace.apiKeys.filter((entry) => entry.key !== key);
  if (remaining.length === workspace.apiKeys.length) {
    return jsonResponse({ error: "API Key 不存在" }, 404);
  }
  workspace.apiKeys = remaining;
  await saveWorkspace(env, workspace);
  return jsonResponse({ ok: true });
}

function parseFileName(value: unknown): { ok: true; name: string } | { ok: false; error: string } {
  if (typeof value !== "string" || value.length > MAX_FILE_NAME_LENGTH) {
    return { ok: false, error: `name 必须是长度不超过 ${MAX_FILE_NAME_LENGTH} 的字符串` };
  }
  return { ok: true, name: value.trim() };
}

async function createFile(
  request: Request,
  env: Env,
  workspace: WorkspaceRecord,
): Promise<Response> {
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);

  const key = typeof parsed.body.key === "string" ? parsed.body.key.trim() : "";
  if (!isValidName(key)) {
    return jsonResponse({ error: `无效的 Key。${NAME_RULE}` }, 400);
  }
  if (workspace.files.some((file) => file.key === key)) {
    return jsonResponse({ error: "该 Key 已存在" }, 409);
  }
  const parsedName = parseFileName(parsed.body.name ?? "");
  if (!parsedName.ok) {
    return jsonResponse({ error: parsedName.error }, 400);
  }
  const visibility = parsed.body.visibility ?? "private";
  if (!isVisibility(visibility)) {
    return jsonResponse({ error: "visibility 必须是 private / public" }, 400);
  }

  const file: StoredFile = {
    name: parsedName.name,
    format: "text",
    validation: "auto",
    content: "",
    visibility,
    updatedAt: new Date().toISOString(),
  };
  await env.CONFIG_KV.put(fileKey(workspace.name, key), JSON.stringify(file));
  workspace.files.push({
    key,
    name: file.name,
    format: file.format,
    visibility: file.visibility,
    updatedAt: file.updatedAt,
  });
  await saveWorkspace(env, workspace);
  return jsonResponse({ key, ...file }, 201);
}

async function upsertFile(
  request: Request,
  env: Env,
  workspace: WorkspaceRecord,
  key: string,
): Promise<Response> {
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return jsonResponse({ error: parsed.error }, 400);
  const body = parsed.body;

  if (typeof body.content !== "string") {
    return jsonResponse({ error: "content 必须是字符串" }, 400);
  }
  if (body.content.length > MAX_CONTENT_LENGTH) {
    return jsonResponse({ error: `配置内容不能超过 ${MAX_CONTENT_LENGTH} 个字符` }, 400);
  }
  const validation = body.validation ?? "auto";
  if (!isValidation(validation)) {
    return jsonResponse({ error: `validation 必须是 ${VALIDATIONS.join(" / ")}` }, 400);
  }
  const resolved = resolveFormat(validation, body.content);
  if (!resolved.ok) return jsonResponse({ error: resolved.error }, 400);

  const existing = await loadFile(env, workspace.name, key);

  let name: string;
  if (body.name === undefined) {
    name = existing?.name ?? "";
  } else {
    const parsedName = parseFileName(body.name);
    if (!parsedName.ok) return jsonResponse({ error: parsedName.error }, 400);
    name = parsedName.name;
  }

  let visibility: ConfigVisibility;
  if (body.visibility === undefined) {
    visibility = existing?.visibility ?? "private";
  } else if (isVisibility(body.visibility)) {
    visibility = body.visibility;
  } else {
    return jsonResponse({ error: "visibility 必须是 private / public" }, 400);
  }

  const file: StoredFile = {
    name,
    format: resolved.format,
    validation,
    content: body.content,
    visibility,
    updatedAt: new Date().toISOString(),
  };
  await env.CONFIG_KV.put(fileKey(workspace.name, key), JSON.stringify(file));

  workspace.files = [
    ...workspace.files.filter((entry) => entry.key !== key),
    { key, name: file.name, format: file.format, visibility: file.visibility, updatedAt: file.updatedAt },
  ];
  await saveWorkspace(env, workspace);
  return jsonResponse({ key, ...file });
}

async function handleFile(
  request: Request,
  env: Env,
  workspace: WorkspaceRecord,
  key: string,
): Promise<Response> {
  if (!isValidName(key)) {
    return jsonResponse({ error: `无效的 Key。${NAME_RULE}` }, 400);
  }

  if (request.method === "GET") {
    const file = await loadFile(env, workspace.name, key);
    if (!file) return jsonResponse({ error: "配置不存在" }, 404);
    return jsonResponse({ key, ...file });
  }

  if (request.method === "PUT") {
    return await upsertFile(request, env, workspace, key);
  }

  if (request.method === "DELETE") {
    await env.CONFIG_KV.delete(fileKey(workspace.name, key));
    workspace.files = workspace.files.filter((entry) => entry.key !== key);
    await saveWorkspace(env, workspace);
    return jsonResponse({ ok: true });
  }

  return methodNotAllowed("GET, PUT, DELETE");
}

// /api/admin/workspaces...
async function handleAdmin(request: Request, env: Env, segments: string[]): Promise<Response> {
  if (!env.ADMIN_TOKEN) {
    return jsonResponse({ error: "服务端未配置 ADMIN_TOKEN" }, 503);
  }
  const token = getBearerToken(request);
  if (!token || !safeEqual(token, env.ADMIN_TOKEN)) {
    return jsonResponse({ error: "管理令牌无效" }, 401);
  }

  if (segments[2] !== "workspaces") {
    return jsonResponse({ error: "Not Found" }, 404);
  }

  if (segments.length === 3) {
    if (request.method === "GET") {
      return jsonResponse({ workspaces: await loadWorkspaceNames(env) });
    }
    if (request.method === "POST") {
      return await createWorkspace(request, env);
    }
    return methodNotAllowed("GET, POST");
  }

  const name = segments[3];
  if (!isValidName(name)) {
    return jsonResponse({ error: `无效的工作区名称。${NAME_RULE}` }, 400);
  }

  if (segments.length === 4) {
    if (request.method === "GET") {
      const workspace = await loadWorkspace(env, name);
      if (!workspace) return jsonResponse({ error: "工作区不存在" }, 404);
      return jsonResponse(workspace);
    }
    if (request.method === "DELETE") {
      return await deleteWorkspace(env, name);
    }
    return methodNotAllowed("GET, DELETE");
  }

  const workspace = await loadWorkspace(env, name);
  if (!workspace) return jsonResponse({ error: "工作区不存在" }, 404);

  const section = segments[4];

  if (section === "apikeys") {
    if (segments.length === 5) {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return await createApiKey(request, env, workspace);
    }
    if (segments.length === 6) {
      if (request.method === "PATCH") {
        return await updateApiKey(request, env, workspace, segments[5]);
      }
      if (request.method === "DELETE") {
        return await deleteApiKey(env, workspace, segments[5]);
      }
      return methodNotAllowed("PATCH, DELETE");
    }
    return jsonResponse({ error: "Not Found" }, 404);
  }

  if (section === "files") {
    if (segments.length === 5) {
      if (request.method !== "POST") return methodNotAllowed("POST");
      return await createFile(request, env, workspace);
    }
    if (segments.length === 6) {
      return await handleFile(request, env, workspace, segments[5]);
    }
    return jsonResponse({ error: "Not Found" }, 404);
  }

  return jsonResponse({ error: "Not Found" }, 404);
}

function decodeSegments(pathname: string): string[] | null {
  const segments: string[] = [];
  for (const raw of pathname.split("/")) {
    if (raw === "") continue;
    try {
      segments.push(decodeURIComponent(raw));
    } catch {
      return null;
    }
  }
  return segments;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const segments = decodeSegments(url.pathname);

    try {
      if (segments && segments[0] === "api") {
        if (segments[1] === "w" || segments[1] === "public") {
          if (request.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: READ_CORS_HEADERS });
          }
          if (request.method !== "GET") {
            return jsonResponse(
              { error: "Method Not Allowed" },
              405,
              { ...READ_CORS_HEADERS, Allow: "GET, OPTIONS" },
            );
          }
          if (segments.length !== 4) {
            return jsonResponse({ error: "Not Found" }, 404, READ_CORS_HEADERS);
          }
          const [name, key] = [segments[2], segments[3]];
          return segments[1] === "w"
            ? await handleReadFile(request, env, name, key)
            : await handleReadPublicFile(env, name, key);
        }

        if (segments[1] === "admin") {
          return await handleAdmin(request, env, segments);
        }

        return jsonResponse({ error: "Not Found" }, 404);
      }

      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }
      return new Response("Not Found", { status: 404 });
    } catch (error) {
      console.error(error);
      return jsonResponse({ error: "服务器内部错误" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
