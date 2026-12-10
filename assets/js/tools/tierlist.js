/* 从夯到拉榜单 —— 拖拽式层级榜单制作器（参考 conghangdaola.com / TierVibe） */

const KEY = "drawer.tierlist.v1";

const PALETTES = {
  3: ["#ff4d4d", "#ffc53d", "#9aa0a6"],
  4: ["#ff4d4d", "#ffa940", "#8fd14f", "#9aa0a6"],
  5: ["#ff4d4d", "#ff8a3d", "#ffc53d", "#8fd14f", "#9aa0a6"],
  6: ["#ff4d4d", "#ff7a45", "#ffa940", "#ffc53d", "#8fd14f", "#9aa0a6"],
  7: ["#ff4d4d", "#ff6b45", "#ff8a3d", "#ffa940", "#ffc53d", "#8fd14f", "#9aa0a6"],
  8: ["#ff4d4d", "#ff6b45", "#ff8a3d", "#ffa940", "#ffc53d", "#c9d94f", "#8fd14f", "#9aa0a6"],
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
      if (s && Array.isArray(s.tiers)) return s;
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
  function tileHTML(it) {
    const inner = it.type === "image"
      ? `<img src="${esc(it.src)}" alt="" draggable="false" />`
      : `<span class="tile__text">${esc(it.text)}</span>`;
    return `<div class="tile" draggable="true" data-id="${it.id}" title="拖动排序 · 双击复制">
      ${inner}<button class="tile__del" data-del="${it.id}" type="button" title="删除">×</button>
    </div>`;
  }

  function tierHTML(t) {
    return `<div class="tier" data-tier-id="${t.id}">
      <div class="tier__label" contenteditable="true" spellcheck="false" style="background:${t.color}" data-tier-id="${t.id}">${esc(t.name)}</div>
      <div class="tier__items" data-tier-id="${t.id}">${t.items.map(tileHTML).join("")}</div>
    </div>`;
  }

  function render() {
    boardEl.innerHTML = state.tiers.map(tierHTML).join("");
    poolEl.innerHTML = state.pool.map(tileHTML).join("");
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
    const targetList = targetTierId
      ? (state.tiers.find((t) => t.id === targetTierId) || state.pool).items
      : state.pool;
    let idx = index == null ? targetList.length : index;
    if (targetList === loc.list && loc.i < idx) idx--;
    idx = Math.max(0, Math.min(idx, targetList.length));
    targetList.splice(idx, 0, item);
  }

  function addToPool(item) {
    state.pool.push(item);
    render();
    persist();
  }

  function dropIndex(container, e) {
    const tiles = [...container.querySelectorAll(".tile")].filter((t) => t.dataset.id !== dragId);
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

  // 删除 / 复制
  root.addEventListener("click", (e) => {
    const del = e.target.closest(".tile__del");
    if (del) {
      const loc = locate(del.dataset.del);
      if (loc) { loc.list.splice(loc.i, 1); render(); persist(); }
    }
  });
  root.addEventListener("dblclick", (e) => {
    const tile = e.target.closest(".tile");
    if (!tile) return;
    const loc = locate(tile.dataset.id);
    if (!loc) return;
    loc.list.splice(loc.i + 1, 0, { ...findItem(tile.dataset.id), id: uid() });
    render(); persist();
  });

  // 拖拽
  root.addEventListener("dragstart", (e) => {
    const tile = e.target.closest(".tile");
    if (!tile) return;
    dragId = tile.dataset.id;
    tile.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", dragId);
  });
  root.addEventListener("dragend", (e) => {
    const tile = e.target.closest(".tile");
    if (tile) tile.classList.remove("dragging");
    boardEl.querySelectorAll(".tier").forEach((el) => el.classList.remove("is-over"));
    dragId = null;
  });
  root.addEventListener("dragover", (e) => {
    const zone = e.target.closest(".tier__items");
    if (!zone) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const tier = zone.closest(".tier");
    boardEl.querySelectorAll(".tier").forEach((el) => el.classList.toggle("is-over", el === tier));
  });
  root.addEventListener("dragleave", (e) => {
    const zone = e.target.closest(".tier__items");
    if (zone && !zone.contains(e.relatedTarget)) {
      zone.closest(".tier")?.classList.remove("is-over");
    }
  });
  root.addEventListener("drop", (e) => {
    const zone = e.target.closest(".tier__items");
    if (!zone) return;
    e.preventDefault();
    const id = dragId || e.dataTransfer.getData("text/plain");
    if (!id) return;
    const tierId = zone.dataset.tierId || null;
    const index = dropIndex(zone, e);
    moveItem(id, tierId, index);
    render(); persist();
    boardEl.querySelectorAll(".tier").forEach((el) => el.classList.remove("is-over"));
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
    const old = state.tiers;
    const next = [];
    for (let i = 0; i < n; i++) {
      next.push({ id: uid(), name: names[i], color: colors[i], items: old[i] ? old[i].items : [] });
    }
    // 被裁掉的层级内容退回素材区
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

  function cover(ctx, img, x, y, w, h) {
    const s = Math.max(w / img.width, h / img.height);
    const iw = img.width * s, ih = img.height * s;
    ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  }

  async function exportPNG() {
    const btn = $("#tl-export");
    btn.disabled = true;
    setStatus("正在生成图片…");
    try {
      const titles = [...new Set(state.tiers.flatMap((t) => t.items).filter((i) => i.type === "image").map((i) => i.src))];
      const loaded = {};
      await Promise.all(titles.map(async (src) => { loaded[src] = await loadImage(src); }));

      const scale = 2;
      const S = (v) => v * scale;
      const labelW = 128, tile = 96, gap = 12, padX = 16, padY = 14, tierGap = 12, outer = 30;
      const headerH = state.title || state.author ? 76 : 0;
      const itemsMax = Math.max(1, ...state.tiers.map((t) => t.items.length));
      const colsCap = Math.max(3, Math.min(10, Math.floor((1120 - labelW - 2 * padX + gap) / (tile + gap))));
      const cols = Math.min(itemsMax, colsCap);
      const boardInnerW = cols * tile + (cols - 1) * gap;
      const tierW = labelW + boardInnerW + 2 * padX;
      const canvasW = outer * 2 + tierW;

      const tierHeights = state.tiers.map((t) => {
        const rows = Math.max(1, Math.ceil(t.items.length / cols));
        return padY * 2 + rows * tile + (rows - 1) * gap;
      });
      const canvasH = outer * 2 + headerH + tierHeights.reduce((a, b) => a + b, 0) + tierGap * Math.max(0, state.tiers.length - 1);

      const cvs = document.createElement("canvas");
      cvs.width = Math.round(S(canvasW));
      cvs.height = Math.round(S(canvasH));
      const ctx = cvs.getContext("2d");
      ctx.scale(scale, scale);

      const fs = (weight, size) => `${weight} ${size}px "PingFang SC","Microsoft YaHei",system-ui,-apple-system,sans-serif`;

      // 背景
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvasW, canvasH);

      // 页眉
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

      let y = outer + headerH;
      for (let ti = 0; ti < state.tiers.length; ti++) {
        const t = state.tiers[ti];
        const h = tierHeights[ti];

        // 层级底色
        ctx.fillStyle = "#f5f4f0";
        rr(ctx, outer, y, tierW, h, 12);
        ctx.fill();

        // 左侧色块（左圆角）
        ctx.fillStyle = t.color;
        ctx.beginPath();
        ctx.moveTo(outer + 12, y);
        ctx.lineTo(outer + labelW, y);
        ctx.lineTo(outer + labelW, y + h);
        ctx.lineTo(outer + 12, y + h);
        ctx.arcTo(outer, y + h, outer, y, 12);
        ctx.lineTo(outer, y + 12);
        ctx.arcTo(outer, y, outer + 12, y, 12);
        ctx.closePath();
        ctx.fill();

        // 层级名（白色，自动换行）
        ctx.fillStyle = "#ffffff";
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
        const startY = y + h / 2 - ((lines.length - 1) * lh) / 2;
        lines.forEach((ln, k) => ctx.fillText(ln, outer + labelW / 2, startY + k * lh));

        // 物件
        const itemsX = outer + labelW + padX;
        for (let k = 0; k < t.items.length; k++) {
          const it = t.items[k];
          const col = k % cols, row = Math.floor(k / cols);
          const ix = itemsX + col * (tile + gap);
          const iy = y + padY + row * (tile + gap);

          ctx.fillStyle = "#ffffff";
          rr(ctx, ix, iy, tile, tile, 10);
          ctx.fill();
          ctx.strokeStyle = "rgba(22,21,15,.12)";
          ctx.lineWidth = 1;
          ctx.stroke();

          if (it.type === "image") {
            const img = loaded[it.src];
            if (img) {
              ctx.save();
              rr(ctx, ix, iy, tile, tile, 10);
              ctx.clip();
              cover(ctx, img, ix, iy, tile, tile);
              ctx.restore();
            } else {
              ctx.fillStyle = "#c9c6bd";
              ctx.font = fs(700, 22);
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText("IMG", ix + tile / 2, iy + tile / 2);
            }
          } else {
            const len = [...it.text].length;
            const tSize = len <= 2 ? 40 : len <= 4 ? 30 : len <= 8 ? 20 : 15;
            ctx.fillStyle = "#16150f";
            ctx.font = fs(700, tSize);
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(it.text, ix + tile / 2, iy + tile / 2 + 1);
          }
        }

        y += h + tierGap;
      }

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

  render();

  return () => { clearTimeout(statusTimer); };
}
