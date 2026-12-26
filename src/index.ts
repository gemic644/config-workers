import { parse as parseYaml } from "yaml";
import { parse as parseToml } from "smol-toml";

interface Env {
  CONFIG_KV: KVNamespace;
  ASSETS: Fetcher;
  ADMIN_TOKEN?: string;
}

const FORMATS = ["json", "yaml", "toml", "text"] as const;
type ConfigFormat = (typeof FORMATS)[number];

const VISIBILITIES = ["private", "public"] as const;
type ConfigVisibility = (typeof VISIBILITIES)[number];

interface StoredConfig {
  format: ConfigFormat;
  content: string;
  visibility: ConfigVisibility;
  updatedAt: string;
}

interface ConfigMeta {
  format: ConfigFormat;
  visibility: ConfigVisibility;
  updatedAt: string;
}

const MAX_CONTENT_LENGTH = 1024 * 1024;
const KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// 以 _ 开头，不会与合法配置 Key 冲突
const INDEX_KEY = "__config_index__";

const CONTENT_TYPES: Record<ConfigFormat, string> = {
  json: "application/json",
  yaml: "application/yaml",
  toml: "application/toml",
  text: "text/plain",
};

const DEFAULT_CONTENT: Record<ConfigFormat, string> = {
  json: "{}\n",
  yaml: "# YAML 配置\n",
  toml: "# TOML 配置\n",
  text: "",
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

function isVisibility(value: unknown): value is ConfigVisibility {
  return typeof value === "string" && (VISIBILITIES as readonly string[]).includes(value);
}

function isValidKey(key: string): boolean {
  return KEY_PATTERN.test(key);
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

function validateContent(format: ConfigFormat, content: string): string | null {
  if (format === "text") return null;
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

function parseStoredConfig(raw: string): StoredConfig | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const candidate = value as Partial<StoredConfig>;
    if (!isFormat(candidate.format) || typeof candidate.content !== "string") return null;
    return {
      format: candidate.format,
      content: candidate.content,
      visibility: candidate.visibility === "public" ? "public" : "private",
      updatedAt: typeof candidate.updatedAt === "string" ? candidate.updatedAt : "",
    };
  } catch {
    return null;
  }
}

interface ConfigIndexEntry {
  key: string;
  format: ConfigFormat;
  visibility: ConfigVisibility;
  updatedAt: string;
}

function parseIndex(raw: string): ConfigIndexEntry[] | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return null;
    const entries: ConfigIndexEntry[] = [];
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const candidate = item as Partial<ConfigIndexEntry>;
      if (typeof candidate.key !== "string" || !isValidKey(candidate.key)) continue;
      if (!isFormat(candidate.format)) continue;
      entries.push({
        key: candidate.key,
        format: candidate.format,
        visibility: candidate.visibility === "public" ? "public" : "private",
        updatedAt: typeof candidate.updatedAt === "string" ? candidate.updatedAt : "",
      });
    }
    return entries;
  } catch {
    return null;
  }
}

async function scanConfigIndex(env: Env): Promise<ConfigIndexEntry[]> {
  const entries: ConfigIndexEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.CONFIG_KV.list({ cursor });
    const loaded = await Promise.all(
      page.keys
        .filter((item) => item.name !== INDEX_KEY)
        .map(async (item) => {
          const raw = await env.CONFIG_KV.get(item.name, "text");
          if (raw === null) return null;
          const config = parseStoredConfig(raw);
          if (!config) return null;
          return {
            key: item.name,
            format: config.format,
            visibility: config.visibility,
            updatedAt: config.updatedAt,
          };
        }),
    );
    for (const entry of loaded) {
      if (entry) entries.push(entry);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return entries;
}

async function loadConfigIndex(env: Env): Promise<ConfigIndexEntry[]> {
  const raw = await env.CONFIG_KV.get(INDEX_KEY, "text");
  if (raw !== null) {
    const parsed = parseIndex(raw);
    if (parsed) return parsed;
  }
  const entries = await scanConfigIndex(env);
  await env.CONFIG_KV.put(INDEX_KEY, JSON.stringify(entries));
  return entries;
}

async function saveConfigIndexEntry(env: Env, entry: ConfigIndexEntry): Promise<void> {
  const entries = await loadConfigIndex(env);
  const next = entries.filter((item) => item.key !== entry.key);
  next.push(entry);
  await env.CONFIG_KV.put(INDEX_KEY, JSON.stringify(next));
}

async function removeConfigIndexEntry(env: Env, key: string): Promise<void> {
  const entries = await loadConfigIndex(env);
  const next = entries.filter((item) => item.key !== key);
  await env.CONFIG_KV.put(INDEX_KEY, JSON.stringify(next));
}

function generateKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `cw_${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

type LoadedConfig =
  | { status: "ok"; config: StoredConfig }
  | { status: "missing" }
  | { status: "corrupted" };

async function loadStoredConfig(env: Env, key: string): Promise<LoadedConfig> {
  const raw = await env.CONFIG_KV.get(key, "text");
  if (raw === null) return { status: "missing" };
  const config = parseStoredConfig(raw);
  if (!config) return { status: "corrupted" };
  return { status: "ok", config };
}

function configResponse(config: StoredConfig): Response {
  const headers = new Headers(READ_CORS_HEADERS);
  headers.set("Content-Type", `${CONTENT_TYPES[config.format]}; charset=utf-8`);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Config-Format", config.format);
  headers.set("X-Config-Visibility", config.visibility);
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(config.content, { status: 200, headers });
}

async function handleReadConfig(request: Request, env: Env, keyFromPath?: string): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: READ_CORS_HEADERS });
  }

  const key = keyFromPath || getBearerToken(request) || request.headers.get("X-API-Key") || "";
  if (!key || !isValidKey(key)) {
    return jsonResponse({ error: "缺少或无效的 API Key" }, 401, READ_CORS_HEADERS);
  }

  const loaded = await loadStoredConfig(env, key);
  if (loaded.status === "missing") {
    return jsonResponse({ error: "配置不存在" }, 404, READ_CORS_HEADERS);
  }
  if (loaded.status === "corrupted") {
    console.error(`KV value for key "${key}" is corrupted`);
    return jsonResponse({ error: "配置数据已损坏" }, 500, READ_CORS_HEADERS);
  }
  return configResponse(loaded.config);
}

async function handleReadPublicConfig(request: Request, env: Env, keyFromPath?: string): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: READ_CORS_HEADERS });
  }

  if (!keyFromPath || !isValidKey(keyFromPath)) {
    return jsonResponse({ error: "配置不存在" }, 404, READ_CORS_HEADERS);
  }

  const loaded = await loadStoredConfig(env, keyFromPath);
  if (loaded.status === "missing") {
    return jsonResponse({ error: "配置不存在" }, 404, READ_CORS_HEADERS);
  }
  if (loaded.status === "corrupted") {
    console.error(`KV value for key "${keyFromPath}" is corrupted`);
    return jsonResponse({ error: "配置数据已损坏" }, 500, READ_CORS_HEADERS);
  }
  if (loaded.config.visibility !== "public") {
    return jsonResponse({ error: "配置不存在" }, 404, READ_CORS_HEADERS);
  }
  return configResponse(loaded.config);
}

async function readJsonBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false };
  }
}

async function handleAdmin(request: Request, env: Env, segments: string[]): Promise<Response> {
  if (!env.ADMIN_TOKEN) {
    return jsonResponse({ error: "服务端未配置 ADMIN_TOKEN" }, 503);
  }
  const token = getBearerToken(request);
  if (!token || !safeEqual(token, env.ADMIN_TOKEN)) {
    return jsonResponse({ error: "管理令牌无效" }, 401);
  }

  // /api/admin/configs
  if (segments.length === 3 && segments[2] === "configs") {
    if (request.method !== "GET") {
      return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "GET" });
    }
    const configs = await loadConfigIndex(env);
    configs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return jsonResponse({ configs });
  }

  // /api/admin/keys
  if (segments.length === 3 && segments[2] === "keys") {
    if (request.method !== "POST") {
      return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "POST" });
    }
    let body: Record<string, unknown> = {};
    const text = await request.text();
    if (text.trim()) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          body = parsed as Record<string, unknown>;
        } else {
          return jsonResponse({ error: "请求体必须是 JSON 对象" }, 400);
        }
      } catch {
        return jsonResponse({ error: "请求体必须是合法的 JSON" }, 400);
      }
    }

    const format = body.format ?? "json";
    if (!isFormat(format)) {
      return jsonResponse({ error: `format 必须是 ${FORMATS.join(" / ")}` }, 400);
    }
    const visibility = body.visibility ?? "private";
    if (!isVisibility(visibility)) {
      return jsonResponse({ error: "visibility 必须是 private / public" }, 400);
    }

    let key: string;
    if (typeof body.key === "string" && body.key.trim() !== "") {
      key = body.key.trim();
      if (!isValidKey(key)) {
        return jsonResponse(
          { error: "Key 只能包含字母、数字、点、下划线和连字符，以字母或数字开头，最长 128 个字符" },
          400,
        );
      }
      if ((await env.CONFIG_KV.get(key)) !== null) {
        return jsonResponse({ error: "该 Key 已存在" }, 409);
      }
    } else {
      do {
        key = generateKey();
      } while ((await env.CONFIG_KV.get(key)) !== null);
    }

    const content = DEFAULT_CONTENT[format];
    const updatedAt = new Date().toISOString();
    const config: StoredConfig = { format, content, visibility, updatedAt };
    await env.CONFIG_KV.put(key, JSON.stringify(config), {
      metadata: { format, visibility, updatedAt } satisfies ConfigMeta,
    });
    await saveConfigIndexEntry(env, { key, format, visibility, updatedAt });
    return jsonResponse({ key, ...config }, 201);
  }

  // /api/admin/configs/:key
  if (segments.length === 4 && segments[2] === "configs") {
    const key = decodeSegment(segments[3]);
    if (!key || !isValidKey(key)) {
      return jsonResponse({ error: "无效的 Key" }, 400);
    }

    if (request.method === "GET") {
      const raw = await env.CONFIG_KV.get(key, "text");
      if (raw === null) return jsonResponse({ error: "配置不存在" }, 404);
      const config = parseStoredConfig(raw);
      if (!config) return jsonResponse({ error: "配置数据已损坏" }, 500);
      return jsonResponse({ key, ...config });
    }

    if (request.method === "PUT") {
      const parsed = await readJsonBody(request);
      if (!parsed.ok) return jsonResponse({ error: "请求体必须是合法的 JSON" }, 400);
      const body = parsed.value as { format?: unknown; content?: unknown; visibility?: unknown };
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return jsonResponse({ error: "请求体必须是 JSON 对象" }, 400);
      }
      if (!isFormat(body.format)) {
        return jsonResponse({ error: `format 必须是 ${FORMATS.join(" / ")}` }, 400);
      }
      if (typeof body.content !== "string") {
        return jsonResponse({ error: "content 必须是字符串" }, 400);
      }
      if (body.content.length > MAX_CONTENT_LENGTH) {
        return jsonResponse({ error: `配置内容不能超过 ${MAX_CONTENT_LENGTH} 个字符` }, 400);
      }
      const validationError = validateContent(body.format, body.content);
      if (validationError) {
        return jsonResponse({ error: `${body.format.toUpperCase()} 解析失败：${validationError}` }, 400);
      }

      let visibility: ConfigVisibility;
      if (body.visibility === undefined) {
        const existing = await loadStoredConfig(env, key);
        visibility = existing.status === "ok" ? existing.config.visibility : "private";
      } else if (isVisibility(body.visibility)) {
        visibility = body.visibility;
      } else {
        return jsonResponse({ error: "visibility 必须是 private / public" }, 400);
      }

      const updatedAt = new Date().toISOString();
      const config: StoredConfig = { format: body.format, content: body.content, visibility, updatedAt };
      await env.CONFIG_KV.put(key, JSON.stringify(config), {
        metadata: { format: config.format, visibility, updatedAt } satisfies ConfigMeta,
      });
      await saveConfigIndexEntry(env, { key, format: config.format, visibility, updatedAt });
      return jsonResponse({ key, ...config });
    }

    if (request.method === "DELETE") {
      await env.CONFIG_KV.delete(key);
      await removeConfigIndexEntry(env, key);
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "Method Not Allowed" }, 405, { Allow: "GET, PUT, DELETE" });
  }

  return jsonResponse({ error: "Not Found" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const segments = url.pathname.split("/").filter(Boolean);

    try {
      if (segments[0] === "api") {
        if (segments[1] === "config") {
          if (request.method !== "GET" && request.method !== "OPTIONS") {
            return jsonResponse({ error: "Method Not Allowed" }, 405, { ...READ_CORS_HEADERS, Allow: "GET, OPTIONS" });
          }
          if (segments.length > 3) {
            return jsonResponse({ error: "Not Found" }, 404, READ_CORS_HEADERS);
          }
          const keyFromPath = segments[2] === undefined ? undefined : decodeSegment(segments[2]);
          if (keyFromPath === null) {
            return jsonResponse({ error: "缺少或无效的 API Key" }, 401, READ_CORS_HEADERS);
          }
          return await handleReadConfig(request, env, keyFromPath);
        }
        if (segments[1] === "public") {
          if (request.method !== "GET" && request.method !== "OPTIONS") {
            return jsonResponse({ error: "Method Not Allowed" }, 405, { ...READ_CORS_HEADERS, Allow: "GET, OPTIONS" });
          }
          if (segments.length !== 3) {
            return jsonResponse({ error: "Not Found" }, 404, READ_CORS_HEADERS);
          }
          const keyFromPath = decodeSegment(segments[2]);
          if (keyFromPath === null) {
            return jsonResponse({ error: "配置不存在" }, 404, READ_CORS_HEADERS);
          }
          return await handleReadPublicConfig(request, env, keyFromPath);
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
