const TOKEN_STORAGE_KEY = "config_workers_admin_token";

const state = {
  token: localStorage.getItem(TOKEN_STORAGE_KEY) || "",
  configs: [],
  currentKey: null,
  savedFormat: "json",
  savedVisibility: "private",
  savedContent: "",
  dirty: false,
  saving: false,
};

const els = {
  loginView: document.getElementById("login-view"),
  loginForm: document.getElementById("login-form"),
  loginToken: document.getElementById("login-token"),
  loginError: document.getElementById("login-error"),
  appView: document.getElementById("app-view"),
  logoutButton: document.getElementById("logout-button"),
  newKeyButton: document.getElementById("new-key-button"),
  newKeyForm: document.getElementById("new-key-form"),
  newKeyFormat: document.getElementById("new-key-format"),
  newKeyVisibility: document.getElementById("new-key-visibility"),
  newKeyValue: document.getElementById("new-key-value"),
  newKeyError: document.getElementById("new-key-error"),
  cancelNewKey: document.getElementById("cancel-new-key"),
  configList: document.getElementById("config-list"),
  emptyState: document.getElementById("empty-state"),
  editor: document.getElementById("editor"),
  currentKey: document.getElementById("current-key"),
  dirtyBadge: document.getElementById("dirty-badge"),
  copyKeyButton: document.getElementById("copy-key-button"),
  deleteButton: document.getElementById("delete-button"),
  saveButton: document.getElementById("save-button"),
  formatSelect: document.getElementById("format-select"),
  visibilitySelect: document.getElementById("visibility-select"),
  updatedAt: document.getElementById("updated-at"),
  contentInput: document.getElementById("content-input"),
  fetchLabel: document.getElementById("fetch-label"),
  fetchUrl: document.getElementById("fetch-url"),
  copyUrlButton: document.getElementById("copy-url-button"),
  saveMessage: document.getElementById("save-message"),
};

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.token) headers.set("Authorization", `Bearer ${state.token}`);
  if (options.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, { ...options, headers });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text };
  }

  if (!response.ok) {
    throw new ApiError(data?.error || `请求失败（${response.status}）`, response.status);
  }
  return data;
}

function formatTime(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function showLogin(message = "") {
  els.appView.hidden = true;
  els.loginView.hidden = false;
  els.loginError.hidden = !message;
  els.loginError.textContent = message;
  els.loginToken.value = "";
  els.loginToken.focus();
}

function showApp() {
  els.loginView.hidden = true;
  els.appView.hidden = false;
}

function handleUnauthorized(message = "管理令牌无效或已过期，请重新登录") {
  state.token = "";
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  closeEditor();
  showLogin(message);
}

function updateDirty() {
  state.dirty =
    els.contentInput.value !== state.savedContent ||
    els.formatSelect.value !== state.savedFormat ||
    els.visibilitySelect.value !== state.savedVisibility;
  els.dirtyBadge.hidden = !state.dirty;
  document.title = state.dirty ? "* Config Workers" : "Config Workers";
}

function updateEditorWrap() {
  const isText = els.formatSelect.value === "text";
  els.contentInput.wrap = isText ? "soft" : "off";
  els.contentInput.classList.toggle("wrap", isText);
}

function updateFetchInfo() {
  if (!state.currentKey) return;
  const encodedKey = encodeURIComponent(state.currentKey);
  if (els.visibilitySelect.value === "public") {
    els.fetchLabel.textContent = "公开读取地址（无需 Key）";
    els.fetchUrl.textContent = `${location.origin}/api/public/${encodedKey}`;
  } else {
    els.fetchLabel.textContent = "读取地址（URL 中含 Key）";
    els.fetchUrl.textContent = `${location.origin}/api/config/${encodedKey}`;
  }
}

function hideMessage() {
  els.saveMessage.hidden = true;
  els.saveMessage.textContent = "";
}

function showMessage(text, type) {
  els.saveMessage.textContent = text;
  els.saveMessage.className = `message ${type}`;
  els.saveMessage.hidden = false;
}

function renderList() {
  els.configList.replaceChildren();
  if (state.configs.length === 0) {
    const empty = document.createElement("p");
    empty.className = "list-empty";
    empty.textContent = "还没有配置，点击上方按钮申请一个 Key。";
    els.configList.append(empty);
    return;
  }

  for (const config of state.configs) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "config-item" + (config.key === state.currentKey ? " active" : "");
    button.dataset.key = config.key;

    const top = document.createElement("div");
    top.className = "config-item-top";

    const keySpan = document.createElement("span");
    keySpan.className = "config-key";
    keySpan.textContent = config.key;
    keySpan.title = config.key;

    const badges = document.createElement("span");
    badges.className = "badges";

    const visibilityBadge = document.createElement("span");
    visibilityBadge.className = `badge${config.visibility === "public" ? " public" : ""}`;
    visibilityBadge.textContent = config.visibility === "public" ? "公开" : "私有";

    const formatBadge = document.createElement("span");
    formatBadge.className = "badge";
    formatBadge.textContent = config.format;

    badges.append(visibilityBadge, formatBadge);
    top.append(keySpan, badges);

    const meta = document.createElement("span");
    meta.className = "muted small";
    meta.textContent = formatTime(config.updatedAt);

    button.append(top, meta);
    button.addEventListener("click", () => openConfig(config.key));
    els.configList.append(button);
  }
}

async function loadConfigs() {
  const data = await api("/api/admin/configs");
  state.configs = Array.isArray(data.configs) ? data.configs : [];
  renderList();
}

function closeEditor() {
  state.currentKey = null;
  state.savedContent = "";
  state.savedFormat = "json";
  state.savedVisibility = "private";
  els.editor.hidden = true;
  els.emptyState.hidden = false;
  els.contentInput.value = "";
  els.formatSelect.value = "json";
  updateEditorWrap();
  els.visibilitySelect.value = "private";
  updateDirty();
  renderList();
}

async function openConfig(key, { skipConfirm = false } = {}) {
  if (!skipConfirm && state.dirty && !confirm("当前配置有未保存的修改，确定切换吗？")) {
    return;
  }

  try {
    const data = await api(`/api/admin/configs/${encodeURIComponent(key)}`);
    state.currentKey = data.key;
    state.savedFormat = data.format;
    state.savedVisibility = data.visibility === "public" ? "public" : "private";
    state.savedContent = data.content;

    els.currentKey.textContent = data.key;
    els.formatSelect.value = data.format;
    updateEditorWrap();
    els.visibilitySelect.value = state.savedVisibility;
    els.contentInput.value = data.content;
    els.updatedAt.textContent = data.updatedAt ? `更新于 ${formatTime(data.updatedAt)}` : "";
    updateFetchInfo();
    els.emptyState.hidden = true;
    els.editor.hidden = false;
    hideMessage();
    updateDirty();
    renderList();
  } catch (error) {
    if (error.status === 401) return handleUnauthorized();
    alert(error.message);
  }
}

async function saveConfig() {
  if (!state.currentKey || state.saving) return;
  state.saving = true;
  els.saveButton.disabled = true;

  try {
    const data = await api(`/api/admin/configs/${encodeURIComponent(state.currentKey)}`, {
      method: "PUT",
      body: JSON.stringify({
        format: els.formatSelect.value,
        content: els.contentInput.value,
        visibility: els.visibilitySelect.value,
      }),
    });

    state.savedFormat = data.format;
    state.savedVisibility = data.visibility === "public" ? "public" : "private";
    state.savedContent = data.content;
    els.updatedAt.textContent = data.updatedAt ? `更新于 ${formatTime(data.updatedAt)}` : "";
    updateFetchInfo();
    updateDirty();
    showMessage("已保存", "success");
    try {
      await loadConfigs();
    } catch {
      // 列表刷新失败不影响保存结果
    }
  } catch (error) {
    if (error.status === 401) return handleUnauthorized();
    showMessage(error.message, "error");
  } finally {
    state.saving = false;
    els.saveButton.disabled = false;
  }
}

async function deleteConfig() {
  if (!state.currentKey) return;
  const key = state.currentKey;
  if (!confirm(`确定删除配置 "${key}" 吗？此操作不可恢复。`)) return;

  try {
    await api(`/api/admin/configs/${encodeURIComponent(key)}`, { method: "DELETE" });
  } catch (error) {
    if (error.status === 401) return handleUnauthorized();
    alert(error.message);
    return;
  }

  state.configs = state.configs.filter((item) => item.key !== key);
  closeEditor();
  try {
    await loadConfigs();
  } catch {
    // 列表刷新失败不影响删除结果
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    textarea.remove();
    return ok;
  }
}

function flashButton(button, text = "已复制") {
  const original = button.textContent;
  button.textContent = text;
  button.disabled = true;
  setTimeout(() => {
    button.textContent = original;
    button.disabled = false;
  }, 1200);
}

els.loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const token = els.loginToken.value.trim();
  if (!token) return;

  els.loginError.hidden = true;
  state.token = token;

  try {
    await loadConfigs();
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    els.loginToken.value = "";
    showApp();
    if (state.configs.length > 0) {
      await openConfig(state.configs[0].key, { skipConfirm: true });
    }
  } catch (error) {
    state.token = "";
    els.loginError.textContent = error.message;
    els.loginError.hidden = false;
  }
});

els.logoutButton.addEventListener("click", () => {
  if (state.dirty && !confirm("当前配置有未保存的修改，确定退出吗？")) return;
  handleUnauthorized("");
});

els.newKeyButton.addEventListener("click", () => {
  els.newKeyForm.hidden = !els.newKeyForm.hidden;
  els.newKeyError.hidden = true;
  if (!els.newKeyForm.hidden) els.newKeyValue.focus();
});

els.cancelNewKey.addEventListener("click", () => {
  els.newKeyForm.reset();
  els.newKeyError.hidden = true;
  els.newKeyForm.hidden = true;
});

els.newKeyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  els.newKeyError.hidden = true;

  if (state.dirty && !confirm("当前配置有未保存的修改，确定新建并切换吗？")) return;

  const payload = {
    format: els.newKeyFormat.value,
    visibility: els.newKeyVisibility.value,
  };
  const customKey = els.newKeyValue.value.trim();
  if (customKey) payload.key = customKey;

  try {
    const created = await api("/api/admin/keys", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    els.newKeyForm.reset();
    els.newKeyForm.hidden = true;
    await loadConfigs();
    await openConfig(created.key, { skipConfirm: true });
  } catch (error) {
    if (error.status === 401) return handleUnauthorized();
    els.newKeyError.textContent = error.message;
    els.newKeyError.hidden = false;
  }
});

els.copyKeyButton.addEventListener("click", async () => {
  if (!state.currentKey) return;
  if (await copyText(state.currentKey)) flashButton(els.copyKeyButton);
});

els.copyUrlButton.addEventListener("click", async () => {
  if (await copyText(els.fetchUrl.textContent || "")) flashButton(els.copyUrlButton);
});

els.saveButton.addEventListener("click", saveConfig);
els.deleteButton.addEventListener("click", deleteConfig);

els.formatSelect.addEventListener("change", () => {
  updateEditorWrap();
  updateDirty();
});
els.visibilitySelect.addEventListener("change", () => {
  updateFetchInfo();
  updateDirty();
});
els.contentInput.addEventListener("input", updateDirty);

els.contentInput.addEventListener("keydown", (event) => {
  if (event.key === "Tab") {
    event.preventDefault();
    const input = els.contentInput;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const indent = "  ";
    input.value = input.value.slice(0, start) + indent + input.value.slice(end);
    input.selectionStart = input.selectionEnd = start + indent.length;
    updateDirty();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
    event.preventDefault();
    saveConfig();
  }
});

window.addEventListener("beforeunload", (event) => {
  if (state.dirty) {
    event.preventDefault();
    event.returnValue = "";
  }
});

async function init() {
  if (!state.token) {
    showLogin();
    return;
  }

  try {
    await loadConfigs();
    showApp();
    if (state.configs.length > 0) {
      await openConfig(state.configs[0].key, { skipConfirm: true });
    }
  } catch (error) {
    if (error.status === 401) {
      handleUnauthorized();
    } else {
      showLogin(error.message);
    }
  }
}

init();
