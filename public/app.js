const TOKEN_STORAGE_KEY = "config_workers_admin_token";

const state = {
  token: localStorage.getItem(TOKEN_STORAGE_KEY) || "",
  workspaces: [],
  workspace: null,
  currentKey: null,
  editingApiKey: null,
  saved: null,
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
  newWorkspaceButton: document.getElementById("new-workspace-button"),
  newWorkspaceForm: document.getElementById("new-workspace-form"),
  newWorkspaceName: document.getElementById("new-workspace-name"),
  newWorkspaceError: document.getElementById("new-workspace-error"),
  cancelNewWorkspace: document.getElementById("cancel-new-workspace"),
  workspaceList: document.getElementById("workspace-list"),
  newApiKeyButton: document.getElementById("new-apikey-button"),
  newApiKeyForm: document.getElementById("new-apikey-form"),
  newApiKeyLabel: document.getElementById("new-apikey-label"),
  newApiKeyError: document.getElementById("new-apikey-error"),
  cancelNewApiKey: document.getElementById("cancel-new-apikey"),
  apiKeyList: document.getElementById("apikey-list"),
  filesTitle: document.getElementById("files-title"),
  newFileButton: document.getElementById("new-file-button"),
  deleteWorkspaceButton: document.getElementById("delete-workspace-button"),
  newFileForm: document.getElementById("new-file-form"),
  newFileKey: document.getElementById("new-file-key"),
  newFileName: document.getElementById("new-file-name"),
  newFileVisibility: document.getElementById("new-file-visibility"),
  newFileError: document.getElementById("new-file-error"),
  cancelNewFile: document.getElementById("cancel-new-file"),
  fileList: document.getElementById("file-list"),
  emptyState: document.getElementById("empty-state"),
  editor: document.getElementById("editor"),
  currentKey: document.getElementById("current-key"),
  fileName: document.getElementById("file-name"),
  dirtyBadge: document.getElementById("dirty-badge"),
  deleteButton: document.getElementById("delete-button"),
  saveButton: document.getElementById("save-button"),
  validationSelect: document.getElementById("validation-select"),
  visibilitySelect: document.getElementById("visibility-select"),
  currentFormat: document.getElementById("current-format"),
  updatedAt: document.getElementById("updated-at"),
  contentInput: document.getElementById("content-input"),
  fetchLabel: document.getElementById("fetch-label"),
  fetchUrl: document.getElementById("fetch-url"),
  fetchHint: document.getElementById("fetch-hint"),
  copyUrlButton: document.getElementById("copy-url-button"),
  saveMessage: document.getElementById("save-message"),
};

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function enc(value) {
  return encodeURIComponent(value);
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

function formatName(format) {
  return format === "text" ? "文本" : format.toUpperCase();
}

function emptyNote(text) {
  const note = document.createElement("p");
  note.className = "list-empty";
  note.textContent = text;
  return note;
}

function createBadge(text, className = "") {
  const badge = document.createElement("span");
  badge.className = `badge ${className}`.trim();
  badge.textContent = text;
  return badge;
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

function updateDirty() {
  const saved = state.saved;
  state.dirty = Boolean(
    saved &&
      (els.contentInput.value !== saved.content ||
        els.fileName.value !== saved.name ||
        els.validationSelect.value !== saved.validation ||
        els.visibilitySelect.value !== saved.visibility),
  );
  els.dirtyBadge.hidden = !state.dirty;
  document.title = state.dirty ? "* Config Workers" : "Config Workers";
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

function renderWorkspaces() {
  els.workspaceList.replaceChildren();
  if (state.workspaces.length === 0) {
    els.workspaceList.append(emptyNote("还没有工作区，点击右上角“新建”。"));
    return;
  }

  for (const name of state.workspaces) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "item" + (state.workspace?.name === name ? " active" : "");
    button.dataset.name = name;

    const label = document.createElement("span");
    label.className = "item-name";
    label.textContent = name;
    label.title = name;

    button.append(label);
    button.addEventListener("click", () => selectWorkspace(name));
    els.workspaceList.append(button);
  }
}

function renderApiKeys() {
  els.apiKeyList.replaceChildren();
  const workspace = state.workspace;
  els.newApiKeyButton.disabled = !workspace;

  if (!workspace) {
    els.apiKeyList.append(emptyNote("选择工作区后可管理 API Key。"));
    return;
  }
  if (workspace.apiKeys.length === 0) {
    els.apiKeyList.append(emptyNote("还没有 API Key，点击右上角“申请”。"));
    return;
  }

  for (const entry of workspace.apiKeys) {
    const row = document.createElement("div");
    row.className = "apikey-item";

    if (state.editingApiKey === entry.key) {
      const form = document.createElement("form");
      form.className = "apikey-edit";

      const input = document.createElement("input");
      input.type = "text";
      input.value = entry.label;
      input.placeholder = "名称（可选）";
      input.maxLength = 64;
      input.autocomplete = "off";

      const saveButton = document.createElement("button");
      saveButton.type = "submit";
      saveButton.className = "primary small-btn";
      saveButton.textContent = "保存";

      const cancelButton = document.createElement("button");
      cancelButton.type = "button";
      cancelButton.className = "ghost small-btn";
      cancelButton.textContent = "取消";
      cancelButton.addEventListener("click", () => {
        state.editingApiKey = null;
        renderApiKeys();
      });

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        saveButton.disabled = true;
        try {
          const updated = await api(
            `/api/admin/workspaces/${enc(state.workspace.name)}/apikeys/${enc(entry.key)}`,
            { method: "PATCH", body: JSON.stringify({ label: input.value.trim() }) },
          );
          entry.label = updated.label;
          state.editingApiKey = null;
          renderApiKeys();
        } catch (error) {
          if (error.status === 401) return handleUnauthorized();
          saveButton.disabled = false;
          alert(error.message);
        }
      });

      form.append(input, saveButton, cancelButton);
      row.append(form);
      els.apiKeyList.append(row);
      input.focus();
      continue;
    }

    const main = document.createElement("div");
    main.className = "apikey-main";

    const key = document.createElement("code");
    key.className = "apikey-key";
    key.textContent = entry.key;
    key.title = entry.key;
    main.append(key);

    if (entry.label) {
      const label = document.createElement("span");
      label.className = "muted small";
      label.textContent = entry.label;
      main.append(label);
    }

    const editButton = document.createElement("button");
    editButton.type = "button";
    editButton.className = "ghost small-btn";
    editButton.textContent = "改名";
    editButton.addEventListener("click", () => {
      state.editingApiKey = entry.key;
      renderApiKeys();
    });

    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "ghost small-btn";
    copyButton.textContent = "复制";
    copyButton.addEventListener("click", async () => {
      if (await copyText(entry.key)) flashButton(copyButton);
    });

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "danger small-btn";
    deleteButton.textContent = "删除";
    deleteButton.addEventListener("click", () => deleteApiKey(entry.key));

    row.append(main, editButton, copyButton, deleteButton);
    els.apiKeyList.append(row);
  }
}

function renderFiles() {
  els.fileList.replaceChildren();
  const workspace = state.workspace;
  els.filesTitle.textContent = workspace ? `文件 · ${workspace.name}` : "文件";
  els.newFileButton.disabled = !workspace;
  els.deleteWorkspaceButton.disabled = !workspace;

  if (!workspace) {
    els.fileList.append(emptyNote("选择工作区后可管理文件。"));
    return;
  }
  if (workspace.files.length === 0) {
    els.fileList.append(emptyNote("还没有文件，点击右上角“新建文件”。"));
    return;
  }

  const files = [...workspace.files].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const file of files) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "item" + (file.key === state.currentKey ? " active" : "");
    button.dataset.key = file.key;

    const top = document.createElement("div");
    top.className = "item-top";

    const name = document.createElement("span");
    name.className = "item-name";
    name.textContent = file.name || file.key;
    name.title = file.name ? `${file.name} (${file.key})` : file.key;

    const badges = document.createElement("span");
    badges.className = "badges";
    badges.append(
      createBadge(file.visibility === "public" ? "公开" : "私有", file.visibility === "public" ? "public" : ""),
      createBadge(formatName(file.format)),
    );

    top.append(name, badges);

    const meta = document.createElement("span");
    meta.className = "muted small";
    meta.textContent = file.name
      ? `${file.key} · ${formatTime(file.updatedAt)}`
      : formatTime(file.updatedAt);

    button.append(top, meta);
    button.addEventListener("click", () => openFile(file.key));
    els.fileList.append(button);
  }
}

async function loadWorkspaces() {
  const data = await api("/api/admin/workspaces");
  state.workspaces = Array.isArray(data.workspaces) ? data.workspaces : [];
  renderWorkspaces();
}

function closeEditor() {
  state.currentKey = null;
  state.saved = null;
  els.editor.hidden = true;
  els.emptyState.hidden = false;
  els.contentInput.value = "";
  els.fileName.value = "";
  hideMessage();
  updateDirty();
  renderFiles();
}

function handleUnauthorized(message = "管理令牌无效或已过期，请重新登录") {
  state.token = "";
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  state.workspaces = [];
  state.workspace = null;
  closeEditor();
  renderWorkspaces();
  renderApiKeys();
  showLogin(message);
}

function applyWorkspace(workspace) {
  state.workspace = workspace;
  state.editingApiKey = null;
  closeEditor();
  renderWorkspaces();
  renderApiKeys();
}

async function selectWorkspace(name, { skipConfirm = false } = {}) {
  if (!skipConfirm && state.dirty && !confirm("当前文件有未保存的修改，确定切换工作区吗？")) {
    return;
  }

  try {
    const workspace = await api(`/api/admin/workspaces/${enc(name)}`);
    applyWorkspace(workspace);
    if (workspace.files.length > 0) {
      await openFile(workspace.files[0].key, { skipConfirm: true });
    }
  } catch (error) {
    if (error.status === 401) return handleUnauthorized();
    alert(error.message);
  }
}

function updateFormatLabel() {
  const saved = state.saved;
  if (!saved) return;
  const source = saved.validation === "auto" ? "自动推断" : "指定类型";
  els.currentFormat.textContent = `当前格式：${formatName(saved.format)}（${source}）`;
}

function updateWrap() {
  const wrap = els.validationSelect.value === "text";
  els.contentInput.wrap = wrap ? "soft" : "off";
  els.contentInput.classList.toggle("wrap", wrap);
}

function updateFetchInfo() {
  if (!state.workspace || !state.currentKey) return;
  const base = `${location.origin}/api`;
  const path = `${enc(state.workspace.name)}/${enc(state.currentKey)}`;
  const isPublic = els.visibilitySelect.value === "public";
  els.fetchHint.hidden = isPublic;
  if (isPublic) {
    els.fetchLabel.textContent = "公开读取地址（无需 API Key）";
    els.fetchUrl.textContent = `${base}/public/${path}`;
  } else {
    els.fetchLabel.textContent = "私有读取地址（需在请求头携带 API Key）";
    els.fetchUrl.textContent = `${base}/w/${path}`;
  }
}

async function openFile(key, { skipConfirm = false } = {}) {
  if (!state.workspace) return;
  if (!skipConfirm && state.dirty && !confirm("当前文件有未保存的修改，确定切换吗？")) {
    return;
  }

  try {
    const data = await api(
      `/api/admin/workspaces/${enc(state.workspace.name)}/files/${enc(key)}`,
    );
    state.currentKey = data.key;
    state.saved = {
      content: data.content,
      name: data.name ?? "",
      validation: data.validation,
      visibility: data.visibility,
      format: data.format,
    };

    els.currentKey.textContent = data.key;
    els.fileName.value = data.name ?? "";
    els.validationSelect.value = data.validation;
    els.visibilitySelect.value = data.visibility;
    els.contentInput.value = data.content;
    els.updatedAt.textContent = data.updatedAt ? `更新于 ${formatTime(data.updatedAt)}` : "";
    els.emptyState.hidden = true;
    els.editor.hidden = false;
    hideMessage();
    updateFormatLabel();
    updateWrap();
    updateFetchInfo();
    updateDirty();
    renderFiles();
  } catch (error) {
    if (error.status === 401) return handleUnauthorized();
    alert(error.message);
  }
}

async function saveFile() {
  if (!state.workspace || !state.currentKey || state.saving) return;
  state.saving = true;
  els.saveButton.disabled = true;

  try {
    const data = await api(
      `/api/admin/workspaces/${enc(state.workspace.name)}/files/${enc(state.currentKey)}`,
      {
        method: "PUT",
        body: JSON.stringify({
          content: els.contentInput.value,
          name: els.fileName.value.trim(),
          validation: els.validationSelect.value,
          visibility: els.visibilitySelect.value,
        }),
      },
    );

    state.saved = {
      content: data.content,
      name: data.name ?? "",
      validation: data.validation,
      visibility: data.visibility,
      format: data.format,
    };
    els.fileName.value = data.name ?? "";
    state.workspace.files = [
      ...state.workspace.files.filter((file) => file.key !== data.key),
      {
        key: data.key,
        name: data.name ?? "",
        format: data.format,
        visibility: data.visibility,
        updatedAt: data.updatedAt,
      },
    ];

    els.updatedAt.textContent = data.updatedAt ? `更新于 ${formatTime(data.updatedAt)}` : "";
    updateFormatLabel();
    updateFetchInfo();
    updateDirty();
    renderFiles();
    showMessage("已保存", "success");
  } catch (error) {
    if (error.status === 401) return handleUnauthorized();
    showMessage(error.message, "error");
  } finally {
    state.saving = false;
    els.saveButton.disabled = false;
  }
}

async function deleteFile() {
  if (!state.workspace || !state.currentKey) return;
  const key = state.currentKey;
  if (!confirm(`确定删除文件 "${key}" 吗？此操作不可恢复。`)) return;

  try {
    await api(`/api/admin/workspaces/${enc(state.workspace.name)}/files/${enc(key)}`, {
      method: "DELETE",
    });
  } catch (error) {
    if (error.status === 401) return handleUnauthorized();
    alert(error.message);
    return;
  }

  state.workspace.files = state.workspace.files.filter((file) => file.key !== key);
  closeEditor();
}

async function deleteWorkspace() {
  const workspace = state.workspace;
  if (!workspace) return;
  if (
    !confirm(
      `确定删除工作区 "${workspace.name}" 吗？其下的所有文件和 API Key 都会一并删除，此操作不可恢复。`,
    )
  ) {
    return;
  }

  try {
    await api(`/api/admin/workspaces/${enc(workspace.name)}`, { method: "DELETE" });
  } catch (error) {
    if (error.status === 401) return handleUnauthorized();
    alert(error.message);
    return;
  }

  state.workspaces = state.workspaces.filter((name) => name !== workspace.name);
  state.workspace = null;
  closeEditor();
  renderWorkspaces();
  renderApiKeys();
}

async function deleteApiKey(key) {
  if (!state.workspace) return;
  if (!confirm("确定删除这个 API Key 吗？使用它的客户端将无法再读取私有文件。")) return;

  try {
    await api(`/api/admin/workspaces/${enc(state.workspace.name)}/apikeys/${enc(key)}`, {
      method: "DELETE",
    });
  } catch (error) {
    if (error.status === 401) return handleUnauthorized();
    alert(error.message);
    return;
  }

  state.workspace.apiKeys = state.workspace.apiKeys.filter((entry) => entry.key !== key);
  renderApiKeys();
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

function toggleForm(form, errorElement) {
  form.hidden = !form.hidden;
  errorElement.hidden = true;
  const input = form.querySelector("input");
  if (!form.hidden && input) input.focus();
}

function hideForm(form, errorElement) {
  form.reset();
  form.hidden = true;
  errorElement.hidden = true;
}

function showFormError(errorElement, message) {
  errorElement.textContent = message;
  errorElement.hidden = false;
}

function reportError(error, errorElement) {
  if (error.status === 401) {
    handleUnauthorized();
    return;
  }
  if (errorElement) {
    showFormError(errorElement, error.message);
  } else {
    alert(error.message);
  }
}

els.loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const token = els.loginToken.value.trim();
  if (!token) return;

  els.loginError.hidden = true;
  state.token = token;

  try {
    await loadWorkspaces();
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    els.loginToken.value = "";
    showApp();
    if (state.workspaces.length > 0) {
      await selectWorkspace(state.workspaces[0], { skipConfirm: true });
    }
  } catch (error) {
    state.token = "";
    els.loginError.textContent = error.message;
    els.loginError.hidden = false;
  }
});

els.logoutButton.addEventListener("click", () => {
  if (state.dirty && !confirm("当前文件有未保存的修改，确定退出吗？")) return;
  handleUnauthorized("");
});

els.newWorkspaceButton.addEventListener("click", () => {
  toggleForm(els.newWorkspaceForm, els.newWorkspaceError);
});
els.cancelNewWorkspace.addEventListener("click", () => {
  hideForm(els.newWorkspaceForm, els.newWorkspaceError);
});

els.newWorkspaceForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  els.newWorkspaceError.hidden = true;
  const name = els.newWorkspaceName.value.trim();
  if (!name) return;
  if (state.dirty && !confirm("当前文件有未保存的修改，确定新建并切换工作区吗？")) return;

  try {
    const workspace = await api("/api/admin/workspaces", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
    if (!state.workspaces.includes(workspace.name)) state.workspaces.push(workspace.name);
    hideForm(els.newWorkspaceForm, els.newWorkspaceError);
    applyWorkspace(workspace);
  } catch (error) {
    reportError(error, els.newWorkspaceError);
  }
});

els.newApiKeyButton.addEventListener("click", () => {
  if (!state.workspace) return;
  toggleForm(els.newApiKeyForm, els.newApiKeyError);
});
els.cancelNewApiKey.addEventListener("click", () => {
  hideForm(els.newApiKeyForm, els.newApiKeyError);
});

els.newApiKeyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.workspace) return;
  els.newApiKeyError.hidden = true;

  try {
    const entry = await api(`/api/admin/workspaces/${enc(state.workspace.name)}/apikeys`, {
      method: "POST",
      body: JSON.stringify({ label: els.newApiKeyLabel.value.trim() }),
    });
    state.workspace.apiKeys.push(entry);
    hideForm(els.newApiKeyForm, els.newApiKeyError);
    renderApiKeys();
  } catch (error) {
    reportError(error, els.newApiKeyError);
  }
});

els.newFileButton.addEventListener("click", () => {
  if (!state.workspace) return;
  toggleForm(els.newFileForm, els.newFileError);
});
els.cancelNewFile.addEventListener("click", () => {
  hideForm(els.newFileForm, els.newFileError);
});

els.newFileForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!state.workspace) return;
  els.newFileError.hidden = true;
  const key = els.newFileKey.value.trim();
  if (!key) return;
  if (state.dirty && !confirm("当前文件有未保存的修改，确定新建并切换吗？")) return;

  try {
    const file = await api(`/api/admin/workspaces/${enc(state.workspace.name)}/files`, {
      method: "POST",
      body: JSON.stringify({
        key,
        name: els.newFileName.value.trim(),
        visibility: els.newFileVisibility.value,
      }),
    });
    state.workspace.files.push({
      key: file.key,
      name: file.name ?? "",
      format: file.format,
      visibility: file.visibility,
      updatedAt: file.updatedAt,
    });
    hideForm(els.newFileForm, els.newFileError);
    await openFile(file.key, { skipConfirm: true });
  } catch (error) {
    reportError(error, els.newFileError);
  }
});

els.copyUrlButton.addEventListener("click", async () => {
  if (await copyText(els.fetchUrl.textContent || "")) flashButton(els.copyUrlButton);
});

els.saveButton.addEventListener("click", saveFile);
els.deleteButton.addEventListener("click", deleteFile);
els.deleteWorkspaceButton.addEventListener("click", deleteWorkspace);

els.validationSelect.addEventListener("change", () => {
  updateWrap();
  updateDirty();
});
els.visibilitySelect.addEventListener("change", () => {
  updateFetchInfo();
  updateDirty();
});
els.contentInput.addEventListener("input", updateDirty);
els.fileName.addEventListener("input", updateDirty);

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
    saveFile();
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
    await loadWorkspaces();
    showApp();
    if (state.workspaces.length > 0) {
      await selectWorkspace(state.workspaces[0], { skipConfirm: true });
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
