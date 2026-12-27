import { appendFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

function getInput(name) {
  const upper = name.replace(/ /g, "_").toUpperCase();
  return (
    process.env[`INPUT_${upper}`] ??
    process.env[`INPUT_${upper.replace(/-/g, "_")}`] ??
    ""
  ).trim();
}

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

function setOutput(name, value) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    console.log(value);
    return;
  }
  let delimiter = `ghadelimiter_${randomUUID()}`;
  while (value.includes(delimiter)) delimiter += "_";
  appendFileSync(outputPath, `${name}<<${delimiter}\n${value}\n${delimiter}\n`);
}

const rawUrl = getInput("url");
const workspace = getInput("workspace");
const apiKey = getInput("api-key");
const key = getInput("key");

if (!rawUrl) fail("缺少输入参数 url");
if (!workspace) fail("缺少输入参数 workspace");
if (!apiKey) fail("缺少输入参数 api-key");
if (!key) fail("缺少输入参数 key");

let baseUrl;
try {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("协议必须是 http 或 https");
  }
  baseUrl = parsed.toString().replace(/\/+$/, "");
} catch (error) {
  fail(`无效的 url：${error instanceof Error ? error.message : String(error)}`);
}

const endpoint = `${baseUrl}/api/w/${encodeURIComponent(workspace)}/${encodeURIComponent(key)}`;

let response;
try {
  response = await fetch(endpoint, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "User-Agent": "config-workers-action",
    },
  });
} catch (error) {
  fail(`请求 Config Workers 失败：${error instanceof Error ? error.message : String(error)}`);
}

if (!response.ok) {
  const body = await response.text();
  let detail = body;
  try {
    const parsed = JSON.parse(body);
    if (parsed && typeof parsed.error === "string") detail = parsed.error;
  } catch {
    // 保留原始响应内容
  }
  fail(`读取配置失败（HTTP ${response.status}）：${detail || response.statusText}`);
}

const value = await response.text();
setOutput("value", value);
