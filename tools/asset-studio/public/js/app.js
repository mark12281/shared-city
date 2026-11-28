const els = {
  conn: document.getElementById("conn-line"),
  token: document.getElementById("token-line"),
  ckpt: document.getElementById("ckpt"),
  steps: document.getElementById("steps"),
  resolution: document.getElementById("resolution"),
  octree: document.getElementById("octree"),
  imageCkpt: document.getElementById("image-ckpt"),
  imageSteps: document.getElementById("image-steps"),
  outputDir: document.getElementById("output-dir"),
  files: document.getElementById("files"),
  drop: document.getElementById("drop"),
  previews: document.getElementById("previews"),
  queue: document.getElementById("queue"),
  empty: document.getElementById("queue-empty"),
  log: document.getElementById("log"),
  start: document.getElementById("btn-start"),
  cancel: document.getElementById("btn-cancel"),
  catalogList: document.getElementById("catalog-list"),
  catalogSummary: document.getElementById("catalog-summary"),
  force: document.getElementById("force-regen"),
};

const STATUS_LABEL = {
  queued: "等待中",
  running: "生成中",
  done: "已完成",
  failed: "失败",
  cancelled: "已打断",
};

const KIND_LABEL = {
  upload: "自定义图生 3D",
  image: "只出图",
  image_then_3d: "先出图再出 3D",
};

const TEMPLATE_LABEL = {
  "stall-snack": "小吃摊",
  "stall-grocery": "杂货摊",
  "stall-books": "书摊",
  "stall-handmade": "手作摊",
};

const SLOT_LABEL = {
  sign: "招牌",
  description: "说明牌",
  banner: "横幅",
  "item-1": "展品图一",
  "item-2": "展品图二",
  "item-3": "展品图三",
  "item-4": "展品图四",
};

let catalogData = null;

function fillConfig(cfg) {
  if (!cfg) return;
  els.ckpt.value = cfg.ckptName || "";
  els.steps.value = cfg.steps ?? 20;
  els.resolution.value = cfg.resolution ?? 3072;
  els.octree.value = cfg.octreeResolution ?? 256;
  if (els.imageCkpt) els.imageCkpt.value = cfg.imageCkptName || "";
  if (els.imageSteps) els.imageSteps.value = cfg.imageSteps ?? 6;
  els.outputDir.textContent = cfg.outputDir || "（未设置）";
  if (cfg.tokenReady) {
    els.token.textContent = "已从本机口令文件读取，不会显示在页面里。";
  } else {
    els.token.textContent = "还没有读到口令。请确认 " + (cfg.tokenFile || "token 文件") + " 存在。";
  }
}

async function api(path, opts) {
  const res = await fetch(path, opts);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch {
    throw new Error(text.slice(0, 200) || res.statusText);
  }
  if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
  return data;
}

function renderHealth(h) {
  if (!h) return;
  if (h.relayError) {
    els.conn.className = "status-line err";
    els.conn.textContent = "连不上中转站：" + h.relayError;
    return;
  }
  if (h.workerOnline) {
    els.conn.className = "status-line ok";
    els.conn.textContent = "中转站在线，Worker gpu-48g 空闲可接任务。";
    const busy = h.relay?.workers?.busy || [];
    if (busy.includes("gpu-48g")) {
      els.conn.className = "status-line warn";
      els.conn.textContent = "中转站在线，gpu-48g 正在忙（可能在跑别的任务）。";
    }
  } else {
    els.conn.className = "status-line err";
    els.conn.textContent = "中转站在线，但 gpu-48g 不在线。请先在 GPU 电脑上启动 Worker。";
  }
}

function statusText(item) {
  if (item.status === "running") {
    if (item.stage === "image") return "正在出图";
    if (item.stage === "mesh") return "正在生成 3D";
  }
  return STATUS_LABEL[item.status] || item.status;
}

function renderState(state) {
  fillConfig(state.config);
  const items = state.items || [];
  els.empty.hidden = items.length > 0;
  els.queue.innerHTML = "";
  for (const item of items.slice().reverse()) {
    const li = document.createElement("li");
    if (item.imageFile) {
      const img = document.createElement("img");
      img.src = "/api/inbox/" + item.id + "?t=" + (item.updatedAt || "");
      img.alt = item.name;
      li.appendChild(img);
    } else {
      const ph = document.createElement("div");
      ph.className = "ph";
      ph.textContent = "等待出图";
      li.appendChild(ph);
    }
    const meta = document.createElement("div");
    meta.className = "meta";
    const title = document.createElement("strong");
    title.textContent = item.name;
    const badge = document.createElement("span");
    badge.className = "badge " + item.status;
    badge.textContent = statusText(item);
    const kind = document.createElement("span");
    kind.className = "badge " + (item.kind === "image" ? "image" : item.status);
    kind.textContent = KIND_LABEL[item.kind] || item.kind || "";
    const p = document.createElement("p");
    const bits = [];
    if (item.templateId) bits.push((TEMPLATE_LABEL[item.templateId] || item.templateId) + " · " + (SLOT_LABEL[item.slot] || item.slot || ""));
    if (item.relayJobId) bits.push("任务 " + item.relayJobId.slice(0, 8));
    const last = (item.outputs || []).slice(-1)[0];
    if (last) bits.push(last.path);
    if (item.error) bits.push(item.error);
    p.textContent = bits.join(" · ");
    meta.append(title, badge, kind, p);
    const actions = document.createElement("div");
    actions.className = "item-actions";
    for (const out of item.outputs || []) {
      const a = document.createElement("a");
      a.href = out.url;
      a.textContent = "下载 " + out.name;
      a.download = out.name;
      actions.appendChild(a);
    }
    li.append(meta, actions);
    els.queue.appendChild(li);
  }
  const logs = (state.logs || []).map((x) => {
    const d = new Date((x.t || 0) * 1000);
    const ts = d.toLocaleTimeString("zh-CN", { hour12: false });
    return ts + "  " + x.m;
  });
  els.log.textContent = logs.length ? logs.join("\n") : "等待操作";
  els.log.scrollTop = els.log.scrollHeight;
  els.start.disabled = state.running || !items.some((x) => x.status === "queued");
  els.cancel.disabled = !state.running;
}

function existingLabel(ex) {
  if (!ex) return "未生成";
  if (ex.image && ex.mesh) return "图片和 3D 已有";
  if (ex.image) return "已有图片，缺 3D";
  if (ex.mesh) return "已有 3D";
  return "未生成";
}

function renderCatalog(payload) {
  if (!payload || !payload.catalog) return;
  catalogData = payload;
  const items = payload.catalog.items || [];
  const existing = payload.existing || {};
  const doneBoth = items.filter((x) => existing[x.id]?.image && (x.kind === "image" || existing[x.id]?.mesh)).length;
  const needMesh = items.filter((x) => x.kind !== "image" && existing[x.id]?.image && !existing[x.id]?.mesh).length;
  els.catalogSummary.textContent = `${payload.catalog.name || "官方清单"}：共 ${items.length} 项，已完成 ${doneBoth} 项` + (needMesh ? `，另有 ${needMesh} 项只需补 3D` : "") + "。";
  const previous = {};
  els.catalogList.querySelectorAll("[data-id]").forEach((row) => {
    const id = row.getAttribute("data-id");
    previous[id] = {
      checked: row.querySelector("input[type=checkbox].pick-item")?.checked,
      prompt: row.querySelector("textarea")?.value,
    };
  });
  els.catalogList.innerHTML = "";
  for (const item of items) {
    const prev = previous[item.id];
    const wrap = document.createElement("article");
    wrap.className = "catalog-item";
    wrap.setAttribute("data-id", item.id);
    const header = document.createElement("header");
    const label = document.createElement("label");
    label.className = "pick";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "pick-item";
    box.checked = prev ? prev.checked : true;
    const text = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = item.name;
    const who = document.createElement("p");
    who.className = "who";
    who.textContent = [
      TEMPLATE_LABEL[item.templateId] || item.templateId || "",
      SLOT_LABEL[item.slot] || item.slot || "",
      KIND_LABEL[item.kind] || item.kind,
      existingLabel(existing[item.id]),
    ].filter(Boolean).join(" · ");
    text.append(name, who);
    label.append(box, text);
    header.appendChild(label);
    const ta = document.createElement("textarea");
    ta.value = prev && prev.prompt != null ? prev.prompt : (item.prompt || "");
    wrap.append(header, ta);
    els.catalogList.appendChild(wrap);
  }
}

function collectOverrides() {
  const overrides = {};
  const ids = [];
  els.catalogList.querySelectorAll("[data-id]").forEach((row) => {
    const id = row.getAttribute("data-id");
    const checked = row.querySelector("input[type=checkbox].pick-item")?.checked;
    const prompt = row.querySelector("textarea")?.value || "";
    if (checked) ids.push(id);
    overrides[id] = { prompt };
  });
  return { ids, overrides };
}

async function saveSettingsFromForm() {
  const body = {
    ckptName: els.ckpt.value.trim(),
    steps: els.steps.value,
    resolution: els.resolution.value,
    octreeResolution: els.octree.value,
  };
  if (els.imageCkpt) body.imageCkptName = els.imageCkpt.value.trim();
  if (els.imageSteps) body.imageSteps = els.imageSteps.value;
  await api("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function startCatalog(mode) {
  const { ids, overrides } = collectOverrides();
  if (!ids.length) {
    alert("请先勾选要生成的条目");
    return;
  }
  await saveSettingsFromForm();
  const state = await api("/api/catalog/start", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ids,
      mode,
      overrides,
      force: !!(els.force && els.force.checked),
      autoStart: true,
    }),
  });
  renderState(state);
  loadCatalog().catch(() => {});
}

async function savePrompts() {
  const { overrides } = collectOverrides();
  const data = await api("/api/catalog/prompts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ overrides }),
  });
  renderCatalog(data);
  alert("提示词已保存在本机，下次打开仍会用这些修改。");
}

async function loadCatalog() {
  const data = await api("/api/catalog");
  renderCatalog(data);
}

function formFields() {
  const fd = new FormData();
  fd.set("ckptName", els.ckpt.value.trim());
  fd.set("steps", els.steps.value);
  fd.set("resolution", els.resolution.value);
  fd.set("octreeResolution", els.octree.value);
  return fd;
}

let pendingFiles = [];

function showPending(files) {
  pendingFiles = Array.from(files || []);
  els.previews.innerHTML = "";
  for (const f of pendingFiles) {
    const img = document.createElement("img");
    img.src = URL.createObjectURL(f);
    img.alt = f.name;
    els.previews.appendChild(img);
  }
}

async function addToQueue(autoStart) {
  if (!pendingFiles.length) {
    alert("请先选择参考图。官方素材请用上面的清单按钮，不必选图。");
    return;
  }
  const fd = formFields();
  fd.set("autoStart", autoStart ? "1" : "0");
  for (const f of pendingFiles) fd.append("files", f, f.name);
  const state = await api("/api/queue/add", { method: "POST", body: fd });
  pendingFiles = [];
  els.previews.innerHTML = "";
  els.files.value = "";
  renderState(state);
}

async function refresh() {
  try {
    const [health, state] = await Promise.all([api("/api/health"), api("/api/state")]);
    renderHealth(health);
    renderState(state);
  } catch (e) {
    els.conn.className = "status-line err";
    els.conn.textContent = "工坊服务还没起来，或刷新失败：" + e.message;
  }
}

els.files.addEventListener("change", () => showPending(els.files.files));
["dragenter", "dragover"].forEach((ev) => {
  els.drop.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.add("drag"); });
});
["dragleave", "drop"].forEach((ev) => {
  els.drop.addEventListener(ev, (e) => { e.preventDefault(); els.drop.classList.remove("drag"); });
});
els.drop.addEventListener("drop", (e) => {
  showPending(e.dataTransfer.files);
});
document.getElementById("btn-add").addEventListener("click", () => addToQueue(true).catch((e) => alert(e.message)));
document.getElementById("btn-add-only").addEventListener("click", () => addToQueue(false).catch((e) => alert(e.message)));
document.getElementById("btn-start").addEventListener("click", async () => {
  try { renderState(await api("/api/queue/start", { method: "POST" })); }
  catch (e) { alert(e.message); }
});
document.getElementById("btn-cancel").addEventListener("click", async () => {
  try { renderState(await api("/api/queue/cancel", { method: "POST" })); }
  catch (e) { alert(e.message); }
});
document.getElementById("btn-clear").addEventListener("click", async () => {
  try { renderState(await api("/api/queue/clear-finished", { method: "POST" })); }
  catch (e) { alert(e.message); }
});
document.getElementById("btn-health").addEventListener("click", refresh);
document.getElementById("btn-catalog-all").addEventListener("click", () => startCatalog("image_then_3d").catch((e) => alert(e.message)));
document.getElementById("btn-catalog-images").addEventListener("click", () => startCatalog("image").catch((e) => alert(e.message)));
document.getElementById("btn-save-prompts").addEventListener("click", () => savePrompts().catch((e) => alert(e.message)));

refresh();
loadCatalog().catch((e) => {
  els.catalogSummary.textContent = "清单加载失败：" + e.message;
});
setInterval(refresh, 3000);
