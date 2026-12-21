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
  let drag = null;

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

        <div class="str__slider">
          <div class="str__slabel"><span>短边（竖线）</span><b id="str-pv-out">100%</b></div>
          <input class="range" id="str-pv" type="range" min="0" max="100" value="100" />
        </div>
        <div class="str__slider">
          <div class="str__slabel"><span>长边（横线）</span><b id="str-ph-out">100%</b></div>
          <input class="range" id="str-ph" type="range" min="0" max="100" value="100" />
        </div>

        <div class="str__actions">
          <button class="btn btn--primary btn--sm" id="str-play" type="button">▶ 演示走线</button>
          <button class="btn btn--ghost btn--sm" id="str-reset" type="button">重置</button>
        </div>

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
        <span class="str__legend-hint">滚轮缩放 · 拖拽平移</span>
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
    pvInput.value = String(Math.round(state.pv * 100));
    phInput.value = String(Math.round(state.ph * 100));
    pvOut.textContent = pvInput.value + "%";
    phOut.textContent = phInput.value + "%";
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
  // 通过改变 SVG 的实际渲染尺寸来缩放（而非 CSS transform scale），
  // 让浏览器始终按矢量重新栅格化，保证放大后依然清晰无损。
  function applyTransform() {
    if (svgEl) {
      const vb = svgEl.viewBox?.baseVal;
      const ratio = vb && vb.height ? vb.width / vb.height : 2400 / 3200;
      const availW = Math.max(1, viewportEl.clientWidth - 24);
      const availH = Math.max(1, viewportEl.clientHeight - 24);
      const fitW = Math.min(availW, availH * ratio);
      const fitH = fitW / ratio;
      svgEl.style.width = fitW * state.z + "px";
      svgEl.style.height = fitH * state.z + "px";
    }
    canvasEl.style.transform = `translate(${state.tx}px, ${state.ty}px)`;
    zValBtn.textContent = Math.round(state.z * 100) + "%";
  }
  function resetZoom() {
    state.z = 1; state.tx = 0; state.ty = 0;
    applyTransform();
  }
  function zoomAt(z2, mx, my) {
    z2 = Math.max(0.6, Math.min(6, z2));
    const k = z2 / state.z;
    state.tx = mx - k * (mx - state.tx);
    state.ty = my - k * (my - state.ty);
    state.z = z2;
    applyTransform();
  }
  function centerZoom(factor) {
    const k = factor;
    state.tx *= k;
    state.ty *= k;
    state.z = Math.max(0.6, Math.min(6, state.z * factor));
    applyTransform();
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
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAt(state.z * factor, mx, my);
  }, { passive: false });

  viewportEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, tx: state.tx, ty: state.ty };
    viewportEl.classList.add("is-panning");
    viewportEl.setPointerCapture(e.pointerId);
  });
  viewportEl.addEventListener("pointermove", (e) => {
    if (!drag) return;
    state.tx = drag.tx + (e.clientX - drag.x);
    state.ty = drag.ty + (e.clientY - drag.y);
    applyTransform();
  });
  const endDrag = (e) => {
    if (!drag) return;
    drag = null;
    viewportEl.classList.remove("is-panning");
    try { viewportEl.releasePointerCapture(e.pointerId); } catch { /* noop */ }
  };
  viewportEl.addEventListener("pointerup", endDrag);
  viewportEl.addEventListener("pointercancel", endDrag);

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
  renderCats();
  renderVariants();
  syncProgressUI();
  applyTransform();
  select(state.id);

  return () => {
    stopPlay();
    window.removeEventListener("resize", applyTransform);
  };
}
