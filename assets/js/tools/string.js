/* 羽毛球穿线法 · 走线图查看器
   走线图数据来源：https://gguosong.gitlab.io/string/ （仅供学习参考）
   本地内置全部走线图，离线可用；缓慢拖动进度即可逐段观看走线。 */

import { PATTERNS, CATEGORY_ORDER } from "../../data/string/patterns.js";

const SVG_BASE = new URL("../../data/string/", import.meta.url);

export function mount(root) {
  const state = {
    cat: PATTERNS[0].cat,
    id: PATTERNS[0].id,
    pv: 1,
    ph: 1,
    showV: true,
    showH: true,
    showLabel: true,
    showArrow: true,
    z: 1,
    tx: 0,
    ty: 0,
    raf: 0,
  };
  const cache = new Map(); // id -> svg text
  let refs = null; // { v, vr, h, lab, arr, Lv, Lvr, Lh }
  let svgEl = null;
  let baseVb = null; // 原始 viewBox 尺寸，缩放只改 viewBox，不改变 SVG 元素尺寸
  let drag = null;
  let pinch = null;
  const pointers = new Map();

  root.innerHTML = `
  <div class="str">
    <div class="str__side">
      <div class="panel str__browse">
        <div class="panel__head">
          <span class="panel__title">选择穿线法</span>
          <span class="panel__hint">共 ${PATTERNS.length} 种走线图</span>
        </div>
        <div class="chips str__cats" id="str-cats"></div>
        <div class="str__variants" id="str-variants"></div>
      </div>

      <div class="panel str__ctrl">
        <div class="panel__head">
          <span class="panel__title">走线进度</span>
          <span class="panel__hint">拖动查看走线顺序</span>
        </div>

        <div class="str__sliders">
          <div class="str__slider">
            <div class="str__slabel"><span>短边（竖线）</span><b id="str-pv-out">100%</b></div>
            <input class="range" id="str-pv" type="range" min="0" max="100" value="100" />
          </div>
          <div class="str__slider">
            <div class="str__slabel"><span>长边（横线）</span><b id="str-ph-out">100%</b></div>
            <input class="range" id="str-ph" type="range" min="0" max="100" value="100" />
          </div>
        </div>

        <div class="str__actions">
          <button class="btn btn--primary btn--sm" id="str-play" type="button">▶ 演示走线</button>
          <button class="btn btn--ghost btn--sm" id="str-reset" type="button">重置</button>
        </div>
      </div>

      <div class="panel str__toggles-panel">
        <div class="panel__head"><span class="panel__title">显示图层</span></div>
        <div class="str__toggles">
          <label class="switch"><input type="checkbox" id="tg-v" checked /><span class="switch__track"></span><span>显示短边</span></label>
          <label class="switch"><input type="checkbox" id="tg-h" checked /><span class="switch__track"></span><span>显示长边</span></label>
          <label class="switch"><input type="checkbox" id="tg-label" checked /><span class="switch__track"></span><span>显示孔标</span></label>
          <label class="switch"><input type="checkbox" id="tg-arrow" checked /><span class="switch__track"></span><span>显示线向</span></label>
        </div>
      </div>

      <div class="panel str__note">
        <div class="panel__head"><span class="panel__title">打结备注</span></div>
        <ul class="str__note-list" id="str-note"></ul>
      </div>

      <p class="str__credit">
        走线图整理自「穿线猪、穿线技术吧、中羽论坛、Bilibili」等教学，原站
        <a href="https://gguosong.gitlab.io/string/" target="_blank" rel="noopener noreferrer">gguosong.gitlab.io/string</a>，仅供学习参考。
      </p>
    </div>

    <div class="panel str__stage">
      <div class="str__toolbar">
        <div class="str__name" id="str-name">—</div>
        <div class="str__zoom">
          <button class="icon-btn icon-btn--sm" id="z-out" type="button" aria-label="缩小">−</button>
          <button class="icon-btn icon-btn--sm str__zval" id="z-val" type="button" title="点击还原">100%</button>
          <button class="icon-btn icon-btn--sm" id="z-in" type="button" aria-label="放大">＋</button>
          <button class="icon-btn icon-btn--sm" id="z-fit" type="button" title="适应窗口">⤢</button>
        </div>
      </div>

      <div class="str__viewport" id="str-viewport">
        <div class="str__canvas" id="str-canvas"></div>
      </div>

      <div class="str__legend">
        <span class="str__legend-item"><i class="str__dot" style="background:#0D9DEE"></i>短边（竖线）</span>
        <span class="str__legend-item"><i class="str__dot" style="background:#FF0000"></i>长边（横线）</span>
        <span class="str__legend-item"><i class="str__dot" style="background:linear-gradient(90deg,#C71585,#0899EB)"></i>渐变色孔＝双线孔位</span>
        <span class="str__legend-hint">
          <span class="str__hint-desktop">滚轮缩放 · 拖拽平移</span>
          <span class="str__hint-touch">双指缩放 · 单指拖动</span>
        </span>
      </div>
    </div>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const catsEl = $("#str-cats");
  const variantsEl = $("#str-variants");
  const noteEl = $("#str-note");
  const nameEl = $("#str-name");
  const canvasEl = $("#str-canvas");
  const viewportEl = $("#str-viewport");
  const pvInput = $("#str-pv");
  const phInput = $("#str-ph");
  const pvOut = $("#str-pv-out");
  const phOut = $("#str-ph-out");
  const zValBtn = $("#z-val");

  const stageEl = $(".str__stage");
  const sideEl = $(".str__side");
  const ctrlEl = $(".str__ctrl");
  const togglesPanel = $(".str__toggles-panel");
  const legendEl = $(".str__legend");
  const viewInner = root.closest(".view-inner");
  viewInner?.classList.add("view-inner--string");

  // 手机端把进度面板移进画布面板内部，紧贴走线图下方，拖动时无需上下滚动。
  const mqCompact = window.matchMedia("(max-width: 900px)");
  function layoutCtrl() {
    if (mqCompact.matches) {
      if (ctrlEl.parentElement !== stageEl) stageEl.insertBefore(ctrlEl, legendEl);
      ctrlEl.classList.add("str__ctrl--inline");
    } else {
      if (ctrlEl.parentElement !== sideEl) sideEl.insertBefore(ctrlEl, togglesPanel);
      ctrlEl.classList.remove("str__ctrl--inline");
    }
    applyTransform();
  }

  const byCat = (cat) => PATTERNS.filter((p) => p.cat === cat);

  /* ---------- 分类 & 型号 ---------- */
  function renderCats() {
    catsEl.innerHTML = CATEGORY_ORDER.map((c) => {
      const name = PATTERNS.find((p) => p.cat === c)?.catName || c;
      return `<button class="chip ${c === state.cat ? "is-active" : ""}" data-cat="${c}" type="button">${name}</button>`;
    }).join("");
  }

  function renderVariants() {
    variantsEl.innerHTML = byCat(state.cat)
      .map((p) => `<button class="str__vbtn ${p.id === state.id ? "is-active" : ""}" data-id="${p.id}" type="button">${p.label}</button>`)
      .join("");
  }

  catsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cat]");
    if (!btn) return;
    const cat = btn.dataset.cat;
    if (cat === state.cat) return;
    state.cat = cat;
    renderCats();
    const first = byCat(cat)[0];
    renderVariants();
    select(first.id);
  });

  variantsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-id]");
    if (!btn || btn.dataset.id === state.id) return;
    select(btn.dataset.id);
  });

  /* ---------- 进度 & 图层 ---------- */
  function syncProgressUI() {
    const pv = String(Math.round(state.pv * 100));
    const ph = String(Math.round(state.ph * 100));
    pvInput.value = pv;
    phInput.value = ph;
    pvInput.style.setProperty("--p", pv + "%");
    phInput.style.setProperty("--p", ph + "%");
    pvOut.textContent = pv + "%";
    phOut.textContent = ph + "%";
  }

  function applyProgress() {
    if (!refs) return;
    if (refs.v) refs.v.style.strokeDashoffset = refs.Lv * (1 - state.pv);
    if (refs.vr) refs.vr.style.strokeDashoffset = refs.Lvr * (1 - state.pv);
    if (refs.h) refs.h.style.strokeDashoffset = refs.Lh * (1 - state.ph);
  }

  function applyToggles() {
    if (!refs) return;
    const set = (el, on) => { if (el) el.style.display = on ? "" : "none"; };
    set(refs.v, state.showV);
    set(refs.vr, state.showV);
    set(refs.h, state.showH);
    set(refs.lab, state.showLabel);
    set(refs.arr, state.showArrow);
  }

  pvInput.addEventListener("input", () => {
    state.pv = Number(pvInput.value) / 100;
    stopPlay();
    syncProgressUI();
    applyProgress();
  });
  phInput.addEventListener("input", () => {
    state.ph = Number(phInput.value) / 100;
    stopPlay();
    syncProgressUI();
    applyProgress();
  });

  $("#tg-v").addEventListener("change", (e) => { state.showV = e.target.checked; applyToggles(); });
  $("#tg-h").addEventListener("change", (e) => { state.showH = e.target.checked; applyToggles(); });
  $("#tg-label").addEventListener("change", (e) => { state.showLabel = e.target.checked; applyToggles(); });
  $("#tg-arrow").addEventListener("change", (e) => { state.showArrow = e.target.checked; applyToggles(); });

  $("#str-reset").addEventListener("click", () => {
    stopPlay();
    state.pv = 1; state.ph = 1;
    syncProgressUI();
    applyProgress();
    resetZoom();
  });

  /* ---------- 演示动画 ---------- */
  function stopPlay() {
    if (state.raf) { cancelAnimationFrame(state.raf); state.raf = 0; }
    const btn = $("#str-play");
    if (btn) btn.textContent = "▶ 演示走线";
  }

  function play() {
    stopPlay();
    state.pv = 0;
    state.ph = 0;
    syncProgressUI();
    applyProgress();
    $("#str-play").textContent = "…走线中";
    const t0 = performance.now();
    const dur = 2600;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      state.pv = e;
      state.ph = e;
      syncProgressUI();
      applyProgress();
      if (k < 1) {
        state.raf = requestAnimationFrame(step);
      } else {
        state.raf = 0;
        $("#str-play").textContent = "▶ 演示走线";
      }
    };
    state.raf = requestAnimationFrame(step);
  }
  $("#str-play").addEventListener("click", play);

  /* ---------- 缩放 / 平移 ---------- */
  // 走线图是纯矢量 SVG。缩放/平移只修改 viewBox，SVG 元素始终占满视口并按
  // 设备像素重新栅格化，不使用 CSS transform / scale，放大缩小都不会模糊。
  const MIN_ZOOM = 0.5;
  const MAX_ZOOM = 8;
  const clampZoom = (z) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));

  function applyTransform() {
    if (svgEl && baseVb) {
      const availW = Math.max(1, viewportEl.clientWidth - 24);
      const availH = Math.max(1, viewportEl.clientHeight - 24);
      const fitScale = Math.min(availW / baseVb.w, availH / baseVb.h);
      const scale = fitScale * state.z;
      const viewW = availW / scale;
      const viewH = availH / scale;
      const cx = baseVb.w / 2 - state.tx / scale;
      const cy = baseVb.h / 2 - state.ty / scale;
      svgEl.setAttribute(
        "viewBox",
        `${cx - viewW / 2} ${cy - viewH / 2} ${viewW} ${viewH}`
      );
    }
    zValBtn.textContent = Math.round(state.z * 100) + "%";
  }
  function resetZoom() {
    state.z = 1; state.tx = 0; state.ty = 0;
    applyTransform();
  }
  function zoomAt(z2, mx, my) {
    z2 = clampZoom(z2);
    const k = z2 / state.z;
    state.tx = mx - k * (mx - state.tx);
    state.ty = my - k * (my - state.ty);
    state.z = z2;
    applyTransform();
  }
  function centerZoom(factor) {
    zoomAt(state.z * factor, 0, 0);
  }

  $("#z-in").addEventListener("click", () => centerZoom(1.25));
  $("#z-out").addEventListener("click", () => centerZoom(1 / 1.25));
  $("#z-fit").addEventListener("click", resetZoom);
  zValBtn.addEventListener("click", resetZoom);

  viewportEl.addEventListener("wheel", (e) => {
    e.preventDefault();
    const rect = viewportEl.getBoundingClientRect();
    const mx = e.clientX - rect.left - rect.width / 2;
    const my = e.clientY - rect.top - rect.height / 2;
    const raw = e.ctrlKey
      ? Math.exp(-e.deltaY * 0.003)
      : (e.deltaY < 0 ? 1.12 : 1 / 1.12);
    const factor = Math.max(0.75, Math.min(1.33, raw));
    zoomAt(state.z * factor, mx, my);
  }, { passive: false });

  function viewportCenter() {
    const rect = viewportEl.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  function pinchMetrics() {
    const [a, b] = [...pointers.values()];
    const c = viewportCenter();
    return {
      mx: (a.x + b.x) / 2 - c.x,
      my: (a.y + b.y) / 2 - c.y,
      dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    };
  }

  viewportEl.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { viewportEl.setPointerCapture(e.pointerId); } catch { /* noop */ }

    if (pointers.size === 1) {
      drag = { x: e.clientX, y: e.clientY, tx: state.tx, ty: state.ty };
      pinch = null;
      viewportEl.classList.add("is-panning");
    } else if (pointers.size === 2) {
      // 双指：记录起始中点、距离与当前视图，后续按增量同时缩放 + 平移
      drag = null;
      pinch = { ...pinchMetrics(), z: state.z, tx: state.tx, ty: state.ty };
      viewportEl.classList.remove("is-panning");
    }
  });
  viewportEl.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pinch && pointers.size >= 2) {
      const m = pinchMetrics();
      const z2 = clampZoom(pinch.z * (m.dist / pinch.dist));
      const k = z2 / pinch.z;
      state.z = z2;
      state.tx = m.mx - k * (pinch.mx - pinch.tx);
      state.ty = m.my - k * (pinch.my - pinch.ty);
      applyTransform();
      return;
    }
    if (!drag) return;
    state.tx = drag.tx + (e.clientX - drag.x);
    state.ty = drag.ty + (e.clientY - drag.y);
    applyTransform();
  });
  const endPointer = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    try { viewportEl.releasePointerCapture(e.pointerId); } catch { /* noop */ }

    if (pointers.size === 1) {
      // 松开一根手指后，剩余手指继续平移
      const p = [...pointers.values()][0];
      pinch = null;
      drag = { x: p.x, y: p.y, tx: state.tx, ty: state.ty };
      viewportEl.classList.add("is-panning");
    } else if (pointers.size === 0) {
      drag = null;
      pinch = null;
      viewportEl.classList.remove("is-panning");
    }
  };
  viewportEl.addEventListener("pointerup", endPointer);
  viewportEl.addEventListener("pointercancel", endPointer);
  viewportEl.addEventListener("gesturestart", (e) => e.preventDefault());

  /* ---------- 加载走线图 ---------- */
  function renderNote(p) {
    noteEl.innerHTML = p.note
      .split("\n")
      .map((l) => `<li>${l.replace(/^\d+\.\s*/, "")}</li>`)
      .join("");
  }

  async function select(id) {
    const p = PATTERNS.find((x) => x.id === id);
    if (!p) return;
    state.id = id;
    renderVariants();
    nameEl.textContent = `${p.catName} · ${p.label}`;
    renderNote(p);
    stopPlay();
    resetZoom();
    canvasEl.innerHTML = `<div class="str__loading">加载走线图…</div>`;
    refs = null;
    svgEl = null;
    baseVb = null;

    let text = cache.get(id);
    try {
      if (!text) {
        const res = await fetch(new URL(id + ".svg", SVG_BASE));
        if (!res.ok) throw new Error("HTTP " + res.status);
        text = await res.text();
        cache.set(id, text);
      }
      if (state.id !== id) return; // 期间切换了其它型号
      canvasEl.innerHTML = text;
      const svg = canvasEl.querySelector("svg");
      if (!svg) throw new Error("走线图解析失败");
      svg.removeAttribute("width");
      svg.removeAttribute("height");
      const v = svg.querySelector("#vLeftLine");
      const vr = svg.querySelector("#vRightLine");
      const h = svg.querySelector("#hLine");
      const lab = svg.querySelector("#LableLayer");
      const arr = svg.querySelector("#ArrowLayer");
      const dash = (el) => {
        if (!el) return 0;
        const L = el.getTotalLength();
        el.style.strokeDasharray = L;
        return L;
      };
      refs = { v, vr, h, lab, arr, Lv: dash(v), Lvr: dash(vr), Lh: dash(h) };
      const vb = svg.viewBox?.baseVal;
      baseVb = {
        w: vb && vb.width ? vb.width : 2400,
        h: vb && vb.height ? vb.height : 3200,
      };
      svgEl = svg;
      applyTransform();
      applyToggles();
      applyProgress();
    } catch (err) {
      if (state.id !== id) return;
      canvasEl.innerHTML = `<div class="str__loading str__loading--err">走线图加载失败：${err.message}</div>`;
    }
  }

  /* ---------- 初始化 ---------- */
  window.addEventListener("resize", applyTransform);
  if (mqCompact.addEventListener) mqCompact.addEventListener("change", layoutCtrl);
  else mqCompact.addListener?.(layoutCtrl);
  const ro = new ResizeObserver(() => applyTransform());
  ro.observe(viewportEl);
  layoutCtrl();
  renderCats();
  renderVariants();
  syncProgressUI();
  applyTransform();
  select(state.id);

  return () => {
    stopPlay();
    window.removeEventListener("resize", applyTransform);
    if (mqCompact.removeEventListener) mqCompact.removeEventListener("change", layoutCtrl);
    else mqCompact.removeListener?.(layoutCtrl);
    ro.disconnect();
    viewInner?.classList.remove("view-inner--string");
  };
}
