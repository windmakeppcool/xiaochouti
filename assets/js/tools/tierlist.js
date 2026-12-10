/* 从夯到拉榜单 —— 拖拽式层级榜单制作器（参考 conghangdaola.com / TierVibe） */

const KEY = "drawer.tierlist.v1";

/* 配色严格对齐 conghangdaola.com 默认档位：
   夯 #FF0000 · 顶级 #FFC000 · 人上人 #FFFF00 · NPC #FFF2CC · 拉 #FFFFFF
   其余档位数沿用同一「红→金→黄→米→白」色系 */
const PALETTES = {
  3: ["#FF0000", "#FFC000", "#FFFFFF"],
  4: ["#FF0000", "#FFC000", "#FFF2CC", "#FFFFFF"],
  5: ["#FF0000", "#FFC000", "#FFFF00", "#FFF2CC", "#FFFFFF"],
  6: ["#FF0000", "#FF8000", "#FFC000", "#FFFF00", "#FFF2CC", "#FFFFFF"],
  7: ["#FF0000", "#FF6000", "#FFA000", "#FFC000", "#FFFF00", "#FFF2CC", "#FFFFFF"],
  8: ["#FF0000", "#FF5000", "#FF8000", "#FFB000", "#FFE000", "#FFFF00", "#FFF2CC", "#FFFFFF"],
};
const NAMES_ZH = {
  3: ["夯", "还行", "拉"],
  4: ["夯", "顶级", "NPC", "拉"],
  5: ["夯", "顶级", "人上人", "NPC", "拉"],
  6: ["夯", "顶级", "人上人", "普通", "NPC", "拉"],
  7: ["夯", "很夯", "顶级", "人上人", "普通", "NPC", "拉"],
  8: ["夯", "很夯", "顶级", "人上人", "普通", "NPC", "拉", "很拉"],
};
const NAMES_EN = { 6: ["S", "A", "B", "C", "D", "F"] };

const uid = () => Math.random().toString(36).slice(2, 9);
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* 依据底色亮度，自动选用深/浅文字，保证层级名清晰可读 */
function labelInk(hex) {
  const c = String(hex).replace("#", "");
  const n = c.length === 3 ? c.split("").map((x) => x + x).join("") : c;
  const r = parseInt(n.slice(0, 2), 16) || 0;
  const g = parseInt(n.slice(2, 4), 16) || 0;
  const b = parseInt(n.slice(4, 6), 16) || 0;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#1a1a17" : "#ffffff";
}

function defaultState() {
  return {
    title: "我的从夯到拉榜单",
    author: "@MyName",
    tiers: NAMES_ZH[5].map((name, i) => ({ id: uid(), name, color: PALETTES[5][i], items: [] })),
    pool: ["🔥", "😎", "🍜", "🚀", "🐱", "🎮", "📚", "💡"].map((t) => ({ id: uid(), type: "text", text: t })),
  };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      if (s && Array.isArray(s.tiers)) {
        // 兼容旧数据：改用新版配色
        const n = s.tiers.length;
        if (PALETTES[n]) s.tiers.forEach((t, i) => (t.color = PALETTES[n][i]));
        return s;
      }
    }
  } catch { /* ignore */ }
  return defaultState();
}

export function mount(root) {
  let state = load();
  let dragId = null;

  root.innerHTML = `
  <div class="panel stack" style="margin-bottom:18px">
    <div class="row row--between">
      <div class="row grow" style="gap:10px">
        <div class="col grow" style="min-width:180px">
          <label class="field__label" for="tl-title">榜单标题</label>
          <input class="input" id="tl-title" placeholder="我的榜单" />
        </div>
        <div class="col grow" style="min-width:140px">
          <label class="field__label" for="tl-author">署名</label>
          <input class="input" id="tl-author" placeholder="@你的名字" />
        </div>
      </div>
    </div>
    <div class="tier-toolbar">
      <button class="btn btn--ghost btn--sm" id="tl-preset" type="button">⚙︎ 预设层级</button>
      <button class="btn btn--ghost btn--sm" id="tl-addimg" type="button">＋ 上传图片</button>
      <button class="btn btn--ghost btn--sm" id="tl-addurl" type="button">🔗 图片链接</button>
      <button class="btn btn--ghost btn--sm" id="tl-addtext" type="button">＋ 文字 / Emoji</button>
      <span class="grow"></span>
      <button class="btn btn--danger btn--sm" id="tl-clear" type="button">清空内容</button>
      <button class="btn btn--primary btn--sm" id="tl-export" type="button">⬇ 导出图片</button>
    </div>
    <div id="tl-preset-panel" class="row hidden" style="border-top:1px solid var(--line);padding-top:14px;gap:14px">
      <div class="col">
        <label class="field__label" for="tl-count">档位数</label>
        <select class="select" id="tl-count" style="min-width:110px">
          ${[3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}" ${n === 5 ? "selected" : ""}>${n} 档</option>`).join("")}
        </select>
      </div>
      <div class="col">
        <span class="field__label">风格</span>
        <div class="chips">
          <button class="chip is-active" data-style="zh" type="button">中文档位</button>
          <button class="chip" data-style="en" type="button">S–F</button>
        </div>
      </div>
      <div class="col">
        <span class="field__label">&nbsp;</span>
        <button class="btn btn--primary btn--sm" id="tl-apply" type="button">应用</button>
      </div>
      <p class="small muted" style="flex:1 1 100%">调整档位后，多出的层级内容会退回到下方素材区，不会丢失。</p>
    </div>
    <p class="small muted" id="tl-status" role="status"></p>
  </div>

  <input type="file" id="tl-file" accept="image/*" multiple class="hidden" />

  <p class="small muted" style="margin:0 2px 8px">拖动物件到层级里排序；把物件拖到两档之间的<span class="muted">分界线</span>上，或点击物件左上角 <b>⇅</b>，即可让它横跨相邻两档。</p>

  <div class="tier-board" id="tl-board"></div>

  <div class="panel stack" style="margin-top:18px">
    <div class="panel__head">
      <span class="panel__title">素材区</span>
      <span class="panel__hint">把图片 / 文字拖到上方层级里，也可以直接从素材区拖动物件</span>
    </div>
    <div class="tier" style="grid-template-columns:1fr">
      <div class="tier__items pool" id="tl-pool"></div>
    </div>
  </div>
  `;

  const $ = (s) => root.querySelector(s);
  const boardEl = $("#tl-board");
  const poolEl = $("#tl-pool");
  const fileEl = $("#tl-file");
  const statusEl = $("#tl-status");
  const titleEl = $("#tl-title");
  const authorEl = $("#tl-author");
  const presetPanel = $("#tl-preset-panel");

  titleEl.value = state.title;
  authorEl.value = state.author;

  let statusTimer = null;
  function setStatus(msg, ok = true) {
    statusEl.textContent = msg;
    statusEl.style.color = ok ? "var(--muted)" : "var(--danger)";
    clearTimeout(statusTimer);
    if (msg) statusTimer = setTimeout(() => (statusEl.textContent = ""), 3200);
  }

  function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      setStatus("内容较多，未能保存到本地（图片过多）", false);
    }
  }

  /* ---------- render ---------- */
  function tileInner(it) {
    return it.type === "image"
      ? `<img src="${esc(it.src)}" alt="" draggable="false" />`
      : `<span class="tile__text">${esc(it.text)}</span>`;
  }

  function tileHTML(it, withSpan) {
    const cross = it.span === 2;
    const img = it.type === "image" ? " tile--img" : "";
    const spanBtn = withSpan
      ? `<button class="tile__span" data-span="${it.id}" type="button" title="${cross ? "取消跨档" : "跨两档放置"}">⇅</button>`
      : "";
    return `<div class="tile${img}${cross ? " tile--cross" : ""}" draggable="true" data-id="${it.id}" title="拖动排序 · 双击复制">
      ${tileInner(it)}${spanBtn}<button class="tile__del" data-del="${it.id}" type="button" title="删除">×</button>
    </div>`;
  }

  function tierHTML(t, idx) {
    const inherited = idx > 0 ? state.tiers[idx - 1].items.filter((i) => i.span === 2) : [];
    const parts = inherited.map(() => "");
    // 上一档跨下来的物件，在本档开头预留一个不可见的占位
    inherited.forEach((it, k) => (parts[k] = `<div class="tile tile--spacer" data-down="${it.id}"></div>`));
    t.items.forEach((it) => {
      parts.push(it.span === 2
        ? `<div class="tile tile--spacer" data-up="${it.id}"></div>`
        : tileHTML(it, true));
    });
    return `<div class="tier" data-tier-id="${t.id}" data-idx="${idx}">
      <div class="tier__label" contenteditable="true" spellcheck="false" style="background:${t.color};color:${labelInk(t.color)}" data-tier-id="${t.id}">${esc(t.name)}</div>
      <div class="tier__items" data-tier-id="${t.id}">${parts.join("")}</div>
    </div>`;
  }

  function render() {
    boardEl.innerHTML = state.tiers.map(tierHTML).join("") + `<div class="tier__overlay" id="tl-overlay"></div>`;
    poolEl.innerHTML = state.pool.map((it) => tileHTML(it, false)).join("");
    scheduleOverlay();
  }

  // 图片尺寸就绪后再定位一次，避免跨档占位宽度不准
  function scheduleOverlay() {
    requestAnimationFrame(() => {
      layoutOverlay();
      boardEl.querySelectorAll(".tile--img img").forEach((im) => {
        if (!im.complete) im.addEventListener("load", layoutOverlay, { once: true });
      });
    });
  }

  /* ---------- 跨档图层定位 ---------- */
  function layoutOverlay() {
    const overlay = boardEl.querySelector("#tl-overlay");
    if (!overlay) return;
    overlay.innerHTML = "";
    const tierEls = [...boardEl.querySelectorAll(":scope > .tier")];

    // 1) 先放入跨档物件并同步占位宽度，让版式先稳定（占位变宽可能引起换行重排）
    const linked = [];
    state.tiers.forEach((t, J) => {
      t.items.forEach((it) => {
        if (it.span !== 2 || !tierEls[J]) return;
        const upEl = boardEl.querySelector(`[data-up="${it.id}"]`);
        if (!upEl) return;
        const wrap = document.createElement("div");
        wrap.innerHTML = tileHTML(it, true);
        const el = wrap.firstElementChild;
        el.style.visibility = "hidden";
        overlay.appendChild(el);
        linked.push({ el, upEl, id: it.id, J, it });
      });
    });
    linked.forEach(({ el, upEl, id }) => {
      const w = el.offsetWidth;
      upEl.style.width = `${w}px`;
      const downEl = boardEl.querySelector(`[data-down="${id}"]`);
      if (downEl) downEl.style.width = `${w}px`;
    });

    // 2) 版式稳定后再测量定位，避免分界线与物件位置不一致
    const ovRect = overlay.getBoundingClientRect();
    const topOf = (el) => el.getBoundingClientRect().top - ovRect.top;
    linked.forEach(({ el, upEl, J, it }) => {
      const cur = tierEls[J], next = tierEls[J + 1];
      el.style.left = `${upEl.getBoundingClientRect().left - ovRect.left}px`;
      if (it.type === "image") {
        // 图片跨档：外框贴合图片高度，垂直居中于分界线，不随跨档纵向拉高
        el.style.top = `${next ? topOf(next) : topOf(cur) + cur.offsetHeight}px`;
        el.style.translate = "0 -50%";
      } else {
        el.style.top = `${topOf(cur)}px`;
        el.style.height = `${cur.offsetHeight + (next ? next.offsetHeight : 0)}px`;
      }
      el.style.visibility = "";
    });

    // 3) 分界线
    for (let i = 0; i < tierEls.length - 1; i++) {
      const b = document.createElement("div");
      b.className = "tier__boundary";
      b.dataset.boundary = String(i);
      b.style.top = `${topOf(tierEls[i + 1])}px`;
      overlay.appendChild(b);
    }
  }

  /* ---------- item ops ---------- */
  function locate(id) {
    for (const t of state.tiers) {
      const i = t.items.findIndex((x) => x.id === id);
      if (i > -1) return { list: t.items, i };
    }
    const i = state.pool.findIndex((x) => x.id === id);
    if (i > -1) return { list: state.pool, i };
    return null;
  }

  function findItem(id) {
    const loc = locate(id);
    return loc ? loc.list[loc.i] : null;
  }

  function moveItem(id, targetTierId, index) {
    const loc = locate(id);
    if (!loc) return;
    const [item] = loc.list.splice(loc.i, 1);
    item.span = undefined; // 放回普通档位即取消跨档
    const targetList = targetTierId
      ? (state.tiers.find((t) => t.id === targetTierId) || state.pool).items
      : state.pool;
    let idx = index == null ? targetList.length : index;
    if (targetList === loc.list && loc.i < idx) idx--;
    idx = Math.max(0, Math.min(idx, targetList.length));
    targetList.splice(idx, 0, item);
  }

  /* 让物件跨占第 idx 档与第 idx+1 档 */
  function makeCross(id, idx) {
    const n = state.tiers.length;
    if (idx < 0 || idx >= n - 1) { setStatus("最底层无法再向下跨档", false); return; }
    const hasCross = (t) => !!t && t.items.some((x) => x.span === 2 && x.id !== id);
    if (hasCross(state.tiers[idx - 1]) || hasCross(state.tiers[idx + 1])) {
      setStatus("相邻档位已有跨档物件，暂不支持连续跨档", false);
      return;
    }
    const loc = locate(id);
    if (!loc) return;
    const [item] = loc.list.splice(loc.i, 1);
    item.span = 2;
    state.tiers[idx].items.unshift(item);
    render(); persist();
    setStatus(`已跨档：${state.tiers[idx].name} ↔ ${state.tiers[idx + 1].name}`);
  }

  function addToPool(item) {
    state.pool.push(item);
    render();
    persist();
  }

  function dropIndex(container, e) {
    const tiles = [...container.querySelectorAll(".tile")].filter((t) => t.dataset.id && t.dataset.id !== dragId);
    if (!tiles.length) return 0;
    let best = 0, bestD = Infinity, after = false;
    tiles.forEach((t, k) => {
      const r = t.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const d = (e.clientX - cx) ** 2 + (e.clientY - cy) ** 2;
      if (d < bestD) { bestD = d; best = k; after = e.clientX > cx; }
    });
    return after ? best + 1 : best;
  }

  /* ---------- events ---------- */
  titleEl.addEventListener("input", () => { state.title = titleEl.value; persist(); });
  authorEl.addEventListener("input", () => { state.author = authorEl.value; persist(); });

  // 层级名称编辑
  boardEl.addEventListener("input", (e) => {
    const label = e.target.closest(".tier__label");
    if (!label) return;
    const t = state.tiers.find((x) => x.id === label.dataset.tierId);
    if (!t) return;
    let txt = label.textContent.replace(/\n/g, "");
    if (txt !== label.textContent) label.textContent = txt;
    t.name = txt;
    persist();
  });
  boardEl.addEventListener("keydown", (e) => {
    if (e.target.closest(".tier__label") && e.key === "Enter") { e.preventDefault(); e.target.blur(); }
  });

  // 删除 / 跨档 / 复制
  root.addEventListener("click", (e) => {
    const sp = e.target.closest(".tile__span");
    if (sp) {
      const id = sp.dataset.span;
      const item = findItem(id);
      if (!item) return;
      if (item.span === 2) { item.span = undefined; render(); persist(); }
      else {
        const idx = state.tiers.findIndex((t) => t.items.some((x) => x.id === id));
        if (idx === -1) { setStatus("请先把物件拖入层级再跨档", false); return; }
        makeCross(id, idx);
      }
      return;
    }
    const del = e.target.closest(".tile__del");
    if (del) {
      const loc = locate(del.dataset.del);
      if (loc) { loc.list.splice(loc.i, 1); render(); persist(); }
    }
  });
  root.addEventListener("dblclick", (e) => {
    const tile = e.target.closest(".tile");
    if (!tile || !tile.dataset.id) return;
    const loc = locate(tile.dataset.id);
    if (!loc) return;
    loc.list.splice(loc.i + 1, 0, { ...findItem(tile.dataset.id), id: uid() });
    render(); persist();
  });

  // 拖拽
  root.addEventListener("dragstart", (e) => {
    const tile = e.target.closest(".tile");
    if (!tile || !tile.dataset.id) return;
    dragId = tile.dataset.id;
    tile.classList.add("dragging");
    boardEl.classList.add("is-dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragId);
  });
  root.addEventListener("dragend", (e) => {
    const tile = e.target.closest(".tile");
    if (tile) tile.classList.remove("dragging");
    dragId = null;
    boardEl.classList.remove("is-dragging");
    boardEl.querySelectorAll(".tier").forEach((el) => el.classList.remove("is-over"));
    boardEl.querySelectorAll(".tier__boundary").forEach((el) => el.classList.remove("is-active"));
  });
  root.addEventListener("dragover", (e) => {
    const b = e.target.closest(".tier__boundary");
    if (b) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      boardEl.querySelectorAll(".tier__boundary").forEach((el) => el.classList.toggle("is-active", el === b));
      boardEl.querySelectorAll(".tier").forEach((el) => el.classList.remove("is-over"));
      return;
    }
    const zone = e.target.closest(".tier__items");
    if (!zone) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    boardEl.querySelectorAll(".tier__boundary").forEach((el) => el.classList.remove("is-active"));
    const tier = zone.closest(".tier");
    boardEl.querySelectorAll(".tier").forEach((el) => el.classList.toggle("is-over", el === tier));
  });
  root.addEventListener("dragleave", (e) => {
    const b = e.target.closest(".tier__boundary");
    if (b) b.classList.remove("is-active");
    const zone = e.target.closest(".tier__items");
    if (zone && !zone.contains(e.relatedTarget)) zone.closest(".tier")?.classList.remove("is-over");
  });
  root.addEventListener("drop", (e) => {
    const b = e.target.closest(".tier__boundary");
    const zone = e.target.closest(".tier__items");
    if (!b && !zone) return;
    e.preventDefault();
    const id = dragId || e.dataTransfer.getData("text/plain");
    if (!id) return;
    if (b) {
      makeCross(id, Number(b.dataset.boundary));
    } else {
      moveItem(id, zone.dataset.tierId || null, dropIndex(zone, e));
      render(); persist();
    }
    boardEl.classList.remove("is-dragging");
    boardEl.querySelectorAll(".tier").forEach((el) => el.classList.remove("is-over"));
    boardEl.querySelectorAll(".tier__boundary").forEach((el) => el.classList.remove("is-active"));
  });

  // 添加图片
  $("#tl-addimg").addEventListener("click", () => fileEl.click());
  fileEl.addEventListener("change", () => {
    const files = [...fileEl.files];
    if (!files.length) return;
    let left = files.length;
    files.forEach((f) => {
      const rd = new FileReader();
      rd.onload = () => {
        addToPool({ id: uid(), type: "image", src: rd.result });
        if (--left === 0) setStatus(`已添加 ${files.length} 张图片`);
      };
      rd.onerror = () => { if (--left === 0) setStatus("图片读取失败", false); };
      rd.readAsDataURL(f);
    });
    fileEl.value = "";
  });

  $("#tl-addurl").addEventListener("click", () => {
    const url = prompt("输入图片地址（https://…）");
    if (url && url.trim()) addToPool({ id: uid(), type: "image", src: url.trim() });
  });
  $("#tl-addtext").addEventListener("click", () => {
    const txt = prompt("输入文字或 Emoji（例如：🔥）");
    if (txt && txt.trim()) addToPool({ id: uid(), type: "text", text: txt.trim() });
  });

  // 预设
  $("#tl-preset").addEventListener("click", () => presetPanel.classList.toggle("hidden"));
  let presetStyle = "zh";
  presetPanel.querySelectorAll("[data-style]").forEach((btn) => {
    btn.addEventListener("click", () => {
      presetStyle = btn.dataset.style;
      presetPanel.querySelectorAll("[data-style]").forEach((b) => b.classList.toggle("is-active", b === btn));
    });
  });
  $("#tl-apply").addEventListener("click", () => {
    const n = Number($("#tl-count").value);
    applyPreset(n, presetStyle);
    presetPanel.classList.add("hidden");
  });

  function applyPreset(n, style) {
    const names = style === "en" && n === 6 ? NAMES_EN[6] : NAMES_ZH[n];
    const colors = PALETTES[n];
    // 换档时清除跨档标记，避免指向不存在的分界
    state.tiers.forEach((t) => t.items.forEach((it) => (it.span = undefined)));
    const old = state.tiers;
    const next = [];
    for (let i = 0; i < n; i++) {
      next.push({ id: uid(), name: names[i], color: colors[i], items: old[i] ? old[i].items : [] });
    }
    for (let i = n; i < old.length; i++) state.pool.push(...old[i].items);
    state.tiers = next;
    render(); persist();
    setStatus(`已切换为 ${n} 档`);
  }

  // 清空
  $("#tl-clear").addEventListener("click", () => {
    if (!confirm("确定清空所有层级与素材内容吗？")) return;
    state.tiers.forEach((t) => (t.items = []));
    state.pool = [];
    render(); persist();
  });

  // 导出
  $("#tl-export").addEventListener("click", exportPNG);

  function loadImage(src) {
    return new Promise((res) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      let done = false;
      const fin = (v) => { if (!done) { done = true; res(v); } };
      img.onload = () => fin(img);
      img.onerror = () => fin(null);
      setTimeout(() => fin(null), 4000);
      img.src = src;
    });
  }

  function rr(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function contain(ctx, img, x, y, w, h) {
    const s = Math.min(w / img.width, h / img.height);
    const iw = img.width * s, ih = img.height * s;
    ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  }

  function drawItem(ctx, it, x, y, w, h, loaded, fs) {
    ctx.fillStyle = "#ffffff";
    rr(ctx, x, y, w, h, 10);
    ctx.fill();
    ctx.strokeStyle = "rgba(22,21,15,.12)";
    ctx.lineWidth = 1;
    ctx.stroke();
    if (it.type === "image") {
      const img = loaded[it.src];
      if (img) {
        ctx.save();
        rr(ctx, x, y, w, h, 10);
        ctx.clip();
        contain(ctx, img, x, y, w, h);
        ctx.restore();
      } else {
        ctx.fillStyle = "#c9c6bd";
        ctx.font = fs(700, 22);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("IMG", x + w / 2, y + h / 2);
      }
    } else {
      const len = [...it.text].length;
      const size = len <= 2 ? 40 : len <= 4 ? 30 : len <= 8 ? 20 : 15;
      ctx.fillStyle = "#16150f";
      ctx.font = fs(700, size);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(it.text, x + w / 2, y + h / 2 + 1);
    }
  }

  async function exportPNG() {
    const btn = $("#tl-export");
    btn.disabled = true;
    setStatus("正在生成图片…");
    try {
      const srcs = [...new Set(state.tiers.flatMap((t) => t.items).filter((i) => i.type === "image").map((i) => i.src))];
      const loaded = {};
      await Promise.all(srcs.map(async (s) => { loaded[s] = await loadImage(s); }));

      const scale = 2;
      const S = (v) => v * scale;
      const labelW = 128, tileSize = 96, gap = 12, padX = 16, padY = 14, outer = 30, maxTileW = 240;
      const headerH = state.title || state.author ? 76 : 0;

      // 单个物件的显示宽度：图片按原图比例，文字为正方形，均不拉伸
      const itemW = (it) => {
        if (it.type !== "image") return tileSize;
        const img = loaded[it.src];
        const ratio = img && img.height ? img.width / img.height : 1;
        return Math.max(tileSize, Math.min(maxTileW, tileSize * ratio));
      };
      const crossesOf = (t) => t.items.filter((x) => x.span === 2);
      const normalsOf = (t) => t.items.filter((x) => x.span !== 2);
      // 该档左侧被跨档物件占用的宽度（本档向下跨 或 上一档跨下来，二者互斥）
      const leftW = (i) => {
        const own = crossesOf(state.tiers[i]);
        const inh = i > 0 ? crossesOf(state.tiers[i - 1]) : [];
        const list = own.length ? own : inh;
        return list.reduce((a, it) => a + itemW(it) + gap, 0);
      };

      // 榜单内层宽度：取各档单行所需宽度的最大值，并设上限
      const boardMaxW = 1120 - labelW - 2 * padX;
      const boardInnerW = Math.max(tileSize, Math.min(boardMaxW, Math.max(tileSize,
        ...state.tiers.map((t, i) => leftW(i) + normalsOf(t).reduce((a, it) => a + itemW(it) + gap, 0)))));

      // 每档按可用宽度换行排布
      const tierRows = state.tiers.map((t, i) => {
        const avail = Math.max(tileSize, boardInnerW - leftW(i));
        const rows = [];
        let cur = [], curW = 0;
        normalsOf(t).forEach((it) => {
          const w = Math.min(itemW(it), avail);
          if (cur.length && curW + w > avail) { rows.push(cur); cur = []; curW = 0; }
          cur.push({ it, w });
          curW += w + gap;
        });
        if (cur.length || !rows.length) rows.push(cur);
        return rows;
      });
      const tierHeights = tierRows.map((rows) => padY * 2 + rows.length * tileSize + (rows.length - 1) * gap);
      const boardH = tierHeights.reduce((a, b) => a + b, 0);
      const tierW = labelW + boardInnerW + 2 * padX;
      const canvasW = outer * 2 + tierW;
      const canvasH = outer * 2 + headerH + boardH;

      const cvs = document.createElement("canvas");
      cvs.width = Math.round(S(canvasW));
      cvs.height = Math.round(S(canvasH));
      const ctx = cvs.getContext("2d");
      ctx.scale(scale, scale);
      const fs = (weight, size) => `${weight} ${size}px "PingFang SC","Microsoft YaHei",system-ui,-apple-system,sans-serif`;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvasW, canvasH);

      if (headerH) {
        ctx.fillStyle = "#16150f";
        ctx.font = fs(800, 30);
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        ctx.fillText(state.title || "我的榜单", outer, outer + 34);
        if (state.author) {
          ctx.fillStyle = "#7b7a72";
          ctx.font = fs(600, 15);
          ctx.textAlign = "right";
          ctx.fillText(state.author, canvasW - outer, outer + 32);
        }
      }

      const boardTop = outer + headerH;
      const tierTops = [];
      let acc = boardTop;
      state.tiers.forEach((t, ti) => { tierTops[ti] = acc; acc += tierHeights[ti]; });

      // 整块榜单（圆角裁剪），层级之间无缝
      ctx.save();
      rr(ctx, outer, boardTop, tierW, boardH, 12);
      ctx.clip();
      state.tiers.forEach((t, ti) => {
        const ty = tierTops[ti], th = tierHeights[ti];
        ctx.fillStyle = "#f5f4f0";
        ctx.fillRect(outer, ty, tierW, th);
        ctx.fillStyle = t.color;
        ctx.fillRect(outer, ty, labelW, th);
        if (ti > 0) { ctx.fillStyle = "rgba(22,21,15,.10)"; ctx.fillRect(outer, ty, tierW, 1); }
      });
      ctx.restore();

      const itemsX = outer + labelW + padX;
      state.tiers.forEach((t, ti) => {
        const ty = tierTops[ti], th = tierHeights[ti];

        // 层级名（自动换行，依据底色自动选深浅）
        ctx.fillStyle = labelInk(t.color);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const nameSize = t.name.length > 3 ? 18 : 24;
        ctx.font = fs(800, nameSize);
        const maxW = labelW - 20;
        const chars = [...t.name];
        const lines = [];
        let line = "";
        for (const ch of chars) {
          if (ctx.measureText(line + ch).width > maxW && line) { lines.push(line); line = ch; }
          else line += ch;
        }
        if (line) lines.push(line);
        const lh = nameSize + 4;
        const startY = ty + th / 2 - ((lines.length - 1) * lh) / 2;
        lines.forEach((ln, k) => ctx.fillText(ln, outer + labelW / 2, startY + k * lh));

        // 本档自身的跨档物件：占最左侧
        let cx = itemsX;
        crossesOf(t).forEach((it) => {
          const w = itemW(it);
          if (it.type === "image") {
            // 图片跨档：盒子保持单档高度，居中于分界线，不纵向拉伸
            drawItem(ctx, it, cx, ty + th - tileSize / 2, w, tileSize, loaded, fs);
          } else {
            drawItem(ctx, it, cx, ty, w, th + (tierHeights[ti + 1] || 0), loaded, fs);
          }
          cx += w + gap;
        });

        // 普通物件：从预留宽度之后开始换行排列
        let iy = ty + padY;
        tierRows[ti].forEach((row) => {
          let ix = itemsX + leftW(ti);
          row.forEach(({ it, w }) => {
            drawItem(ctx, it, ix, iy, w, tileSize, loaded, fs);
            ix += w + gap;
          });
          iy += tileSize + gap;
        });
      });

      cvs.toBlob((blob) => {
        btn.disabled = false;
        if (!blob) { setStatus("导出失败：图片可能跨域受限，可改用上传本地图片", false); return; }
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${(state.title || "榜单").replace(/[\\/:*?"<>|]/g, "_")}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        setStatus("已导出图片");
      }, "image/png");
    } catch (err) {
      btn.disabled = false;
      setStatus("导出出错：" + err.message, false);
      console.error(err);
    }
  }

  const onResize = () => layoutOverlay();
  window.addEventListener("resize", onResize);

  render();

  return () => { clearTimeout(statusTimer); window.removeEventListener("resize", onResize); };
}
