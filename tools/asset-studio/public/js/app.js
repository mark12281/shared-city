const els = {
  conn: document.getElementById("conn-line"),
  token: document.getElementById("token-line"),
  ckpt: document.getElementById("ckpt"),
  steps: document.getElementById("steps"),
  resolution: document.getElementById("resolution"),
  octree: document.getElementById("octree"),
  outputDir: document.getElementById("output-dir"),
  files: document.getElementById("files"),
  drop: document.getElementById("drop"),
  previews: document.getElementById("previews"),
  queue: document.getElementById("queue"),
  empty: document.getElementById("queue-empty"),
  log: document.getElementById("log"),
  start: document.getElementById("btn-start"),
  cancel: document.getElementById("btn-cancel"),
};

const STATUS_LABEL = {
  queued: "等待中",
  running: "生成中",
  done: "已完成",
  failed: "失败",
  cancelled: "已打断",
};

function fillConfig(cfg) {
  if (!cfg) return;
  els.ckpt.value = cfg.ckptName || "";
  els.steps.value = cfg.steps ?? 20;
  els.resolution.value = cfg.resolution ?? 3072;
  els.octree.value = cfg.octreeResolution ?? 256;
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

function renderState(state) {
  fillConfig(state.config);
  const items = state.items || [];
  els.empty.hidden = items.length > 0;
  els.queue.innerHTML = "";
  for (const item of items.slice().reverse()) {
    const li = document.createElement("li");
    const img = document.createElement("img");
    img.src = "/api/inbox/" + item.id;
    img.alt = item.name;
    const meta = document.createElement("div");
    meta.className = "meta";
    const title = document.createElement("strong");
    title.textContent = item.name;
    const badge = document.createElement("span");
    badge.className = "badge " + item.status;
    badge.textContent = STATUS_LABEL[item.status] || item.status;
    const p = document.createElement("p");
    const bits = [];
    if (item.relayJobId) bits.push("任务 " + item.relayJobId.slice(0, 8));
    if (item.outputs && item.outputs[0]) bits.push(item.outputs[0].path);
    if (item.error) bits.push(item.error);
    p.textContent = bits.join(" · ");
    meta.append(title, badge, p);
    const actions = document.createElement("div");
    actions.className = "item-actions";
    for (const out of item.outputs || []) {
      const a = document.createElement("a");
      a.href = out.url;
      a.textContent = "下载 " + out.name;
      a.download = out.name;
      actions.appendChild(a);
    }
    li.append(img, meta, actions);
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

function formFields() {
  const fd = new FormData();
  fd.set("ckptName", els.ckpt.value.trim());
  fd.set("steps", els.steps.value);
  fd.set("resolution", els.resolution.value);
  fd.set("octreeResolution", els.octree.value);
  return fd;
}

async function addToQueue(autoStart) {
  if (!pendingFiles.length) {
    alert("请先选择参考图");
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

refresh();
setInterval(refresh, 3000);
