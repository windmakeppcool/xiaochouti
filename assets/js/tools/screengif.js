/* 网页 GIF 录屏 — 只提供「当前标签页」与「选定区域」两个入口，只输出 GIF。
   getDisplayMedia 标签页视频流 → 隐藏 <video> 解码 → Canvas 裁切缩放抓帧 →
   screengif-encoder 流式编码（gifenc 全局调色板 + 帧间差分 + 可选抖动），停止即出 GIF。 */

import { createGifStreamSession } from "./screengif-encoder.js";
import { normalizeSelection, computeSourceRect, computeOutSize, fitOutputToMemoryBudget } from "./screengif-core.js";
import { formatGifFilename } from "./htmlgif-core.js";

const GIFENC_SRC = [
  "assets/vendor/gifenc.js",
  "https://cdn.jsdelivr.net/npm/gifenc@1.0.3/dist/gifenc.esm.js",
  "https://unpkg.com/gifenc@1.0.3/dist/gifenc.esm.js",
];

let gifencLoadPromise = null;
function loadGifenc() {
  if (window.gifenc) return Promise.resolve();
  if (gifencLoadPromise) return gifencLoadPromise;
  gifencLoadPromise = (async () => {
    for (const src of GIFENC_SRC) {
      try {
        await new Promise((resolve, reject) => {
          const s = document.createElement("script");
          s.src = src;
          s.onload = resolve;
          s.onerror = () => reject(new Error("加载失败"));
          document.head.appendChild(s);
        });
        if (window.gifenc) return;
      } catch { /* next */ }
    }
    gifencLoadPromise = null;
    throw new Error("GIF 编码组件加载失败，请检查网络后重试");
  })();
  return gifencLoadPromise;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmtBytes = (n) => {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(2) + " MB";
};

const SETTINGS_KEY = "screengif.settings.v1";
const DEFAULT_SETTINGS = {
  duration: 15, fps: 15, maxOutW: 800, countdown: 3,
  colors: 256, dither: false, diffOpt: true, loop: true, hideLiveBar: true,
  filename: "screengif-{datetime}",
};

export function mount(root) {
  root.innerHTML = `
  <div class="sg">
    <div class="sg__entries">
      <button type="button" class="sg__entry" id="sgRecordTab">
        <div class="sg__entrytop">
          <span class="sg__entryicon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.5h.01"/></svg>
          </span>
          <span class="sg__entrytitle">当前标签页</span>
        </div>
        <span class="sg__entrydesc">录制整个当前标签页的网页画面。在弹出的共享窗口中确认「标签页 → 当前标签页」即可开始。</span>
        <span class="sg__entrycta">录制当前标签页 →</span>
      </button>
      <button type="button" class="sg__entry" id="sgRecordRegion">
        <div class="sg__entrytop">
          <span class="sg__entryicon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3v13a2 2 0 0 0 2 2h13M3 6h13a2 2 0 0 1 2 2v13"/><rect x="7" y="7" width="10" height="10" rx="1" stroke-dasharray="2 2"/></svg>
          </span>
          <span class="sg__entrytitle">选定区域</span>
        </div>
        <span class="sg__entrydesc">确认共享后在当前页面上按住鼠标拖拽框选一块区域（建议共享时选「当前标签页」），只录制这一块。</span>
        <span class="sg__entrycta">框选区域并录制 →</span>
      </button>
    </div>

    <section class="panel panel--flush sg__panel">
      <div class="panel__head sg__head">
        <span class="panel__title">GIF 录制参数</span>
        <span class="sg__status" id="sgStatus" data-state="idle"><i></i><span id="sgStatusText">就绪</span></span>
      </div>
      <div class="sg__controls">
        <label class="field">录制时长
          <select class="select" id="sgDur">
            <option value="5">5 秒</option>
            <option value="10">10 秒</option>
            <option value="15" selected>15 秒</option>
            <option value="30">30 秒</option>
            <option value="60">60 秒</option>
          </select>
        </label>
        <label class="field">帧率 (fps)
          <select class="select" id="sgFps">
            <option value="10">10</option>
            <option value="15" selected>15</option>
            <option value="20">20</option>
            <option value="24">24</option>
            <option value="30">30</option>
          </select>
        </label>
        <label class="field">最大输出宽度
          <select class="select" id="sgMaxW">
            <option value="480">480 px</option>
            <option value="640">640 px</option>
            <option value="800" selected>800 px</option>
            <option value="0">原始尺寸（不缩小）</option>
          </select>
        </label>
        <label class="field">开始倒计时
          <select class="select" id="sgCountdown">
            <option value="0">不倒计时</option>
            <option value="3" selected>3 秒</option>
          </select>
        </label>
        <label class="field">颜色数
          <select class="select" id="sgColors">
            <option value="64">64 色</option>
            <option value="128">128 色</option>
            <option value="256" selected>256 色</option>
          </select>
        </label>
        <label class="field">文件名模板
          <input class="input input--mono" type="text" id="sgFilename" value="screengif-{datetime}" maxlength="80" />
        </label>
        <div class="sg__switches">
          <label class="switch"><input type="checkbox" id="sgDiffOpt" checked /><span class="switch__track"></span>压缩优化</label>
          <label class="switch"><input type="checkbox" id="sgDither" /><span class="switch__track"></span>抖动去色带</label>
          <label class="switch"><input type="checkbox" id="sgLoop" checked /><span class="switch__track"></span>循环播放</label>
          <label class="switch" title="隐藏页面内的录制控制条，避免控件被录进当前标签页画面；录制中可通过标签页标题、悬浮小窗、Esc 或浏览器「停止共享」控制"><input type="checkbox" id="sgHideLiveBar" checked /><span class="switch__track"></span>录当前页时隐藏页内状态条（画面更干净）</label>
        </div>
      </div>
      <div class="sg__msg" id="sgMsg" data-kind="normal">
        <div>提示：纯网页受浏览器安全限制，开始后会弹出系统「分享」窗口，请选择 <b>「标签页 → 当前标签页」</b> 并点击分享。到设定时长会自动生成 GIF，也可随时按 <b>Esc</b>、点击悬浮小窗的停止按钮或浏览器「停止共享」提前完成。</div>
        <ul class="sg__guidepoints">
          <li>「选定区域」是在<b>当前工具页面视口</b>上拉框，因此共享时请选择「当前标签页」，框选坐标与画面才会精确一一对应。</li>
          <li>请通过 <b>https 或 localhost</b> 访问本站（http 非安全域名浏览器会禁用屏幕捕获 API）。全程本地处理，不上传任何画面。</li>
        </ul>
      </div>
    </section>

    <section class="sg__livepanel" id="sgLivePanel" hidden>
      <div class="sg__liveinfo">
        <span class="sg__recpulse"></span>
        <b id="sgLiveTitle">正在录制 GIF</b>
        <span class="sg__livestats" id="sgLiveStats">0.0s · 0 帧</span>
      </div>
      <div class="sg__livebtns">
        <button class="btn btn--primary btn--sm" id="sgStopBtn" type="button">⏹ 停止并生成</button>
        <button class="btn btn--ghost btn--sm" id="sgCancelBtn" type="button">取消</button>
      </div>
    </section>

    <section class="panel sg__resultpanel" id="sgResult" hidden>
      <div class="sg__resultmain">
        <div class="sg__previewbox"><img id="sgResultImg" alt="录屏 GIF 预览" /></div>
        <div class="sg__resultside">
          <div class="sg__resulttitle">录制结果</div>
          <div class="sg__resultmeta" id="sgResultMeta"></div>
          <div class="sg__resultactions">
            <a class="btn btn--primary" id="sgDownload" download>⬇ 下载 GIF</a>
            <button class="btn btn--ghost" id="sgRerunLast" type="button">再来一次</button>
          </div>
        </div>
      </div>
    </section>

    <section class="panel sg__historypanel" id="sgHistoryWrap" hidden>
      <div class="panel__head sg__head">
        <span class="panel__title">本次会话录制记录</span>
        <span class="panel__hint" id="sgHistoryCount">0 条</span>
      </div>
      <div class="sg__history" id="sgHistory"></div>
    </section>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const els = {
    btnTab: $("#sgRecordTab"),
    btnRegion: $("#sgRecordRegion"),
    status: $("#sgStatus"),
    statusText: $("#sgStatusText"),
    msg: $("#sgMsg"),
    livePanel: $("#sgLivePanel"),
    liveTitle: $("#sgLiveTitle"),
    liveStats: $("#sgLiveStats"),
    stopBtn: $("#sgStopBtn"),
    cancelBtn: $("#sgCancelBtn"),
    result: $("#sgResult"),
    resultImg: $("#sgResultImg"),
    resultMeta: $("#sgResultMeta"),
    download: $("#sgDownload"),
    rerun: $("#sgRerunLast"),
    historyWrap: $("#sgHistoryWrap"),
    history: $("#sgHistory"),
    historyCount: $("#sgHistoryCount"),
    dur: $("#sgDur"),
    fps: $("#sgFps"),
    maxW: $("#sgMaxW"),
    countdown: $("#sgCountdown"),
    colors: $("#sgColors"),
    dither: $("#sgDither"),
    diffOpt: $("#sgDiffOpt"),
    loop: $("#sgLoop"),
    hideLiveBar: $("#sgHideLiveBar"),
    filename: $("#sgFilename"),
  };

  const DEFAULT_MSG_HTML = els.msg.innerHTML;
  const canDisplay = !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);

  let state = { ...DEFAULT_SETTINGS };
  let active = null; // 当前进行中的流程对象
  let disposed = false;
  let lastMode = "tab";
  const history = []; // { id, blob, url, name, metaText, metaShort, label, timeStr }
  let currentItemId = null;
  let seqId = 0;

  function readSettings() {
    state.duration = clamp(parseInt(els.dur.value, 10) || 15, 2, 120);
    state.fps = clamp(parseInt(els.fps.value, 10) || 15, 5, 30);
    state.maxOutW = parseInt(els.maxW.value, 10) || 0;
    state.countdown = parseInt(els.countdown.value, 10) || 0;
    state.colors = parseInt(els.colors.value, 10) || 256;
    state.dither = els.dither.checked;
    state.diffOpt = els.diffOpt.checked;
    state.loop = els.loop.checked;
    state.hideLiveBar = els.hideLiveBar.checked;
    state.filename = els.filename.value || DEFAULT_SETTINGS.filename;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(state)); } catch { /* noop */ }
  }

  function restoreSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
      if (saved && typeof saved === "object") state = { ...DEFAULT_SETTINGS, ...saved };
    } catch { /* noop */ }
    els.dur.value = String(state.duration);
    els.fps.value = String(state.fps);
    els.maxW.value = String(state.maxOutW);
    els.countdown.value = String(state.countdown);
    els.colors.value = String(state.colors);
    els.dither.checked = !!state.dither;
    els.diffOpt.checked = !!state.diffOpt;
    els.loop.checked = !!state.loop;
    els.hideLiveBar.checked = !!state.hideLiveBar;
    els.filename.value = state.filename || DEFAULT_SETTINGS.filename;
  }

  function setStatus(st, text) {
    els.status.dataset.state = st;
    els.statusText.textContent = text;
  }

  function setMsg(textOrHtml, kind = "normal", isHtml = false) {
    els.msg.dataset.kind = kind;
    if (isHtml) els.msg.innerHTML = textOrHtml;
    else els.msg.textContent = textOrHtml;
  }

  function resetMsgToGuide() {
    setMsg(DEFAULT_MSG_HTML, "normal", true);
  }

  function syncButtons() {
    const busy = !!active;
    els.btnTab.disabled = busy;
    els.btnRegion.disabled = busy;
    const hideBar = !active || state.hideLiveBar;
    els.livePanel.hidden = !busy || hideBar || active.phase === "encoding";
    els.rerun.disabled = busy;
  }

  /* ── 清理副作用（幂等，任何路径退出都安全） ───────────── */

  function removeEl(el) {
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function teardownCaptureSideEffects(s) {
    if (s.timerId) { clearTimeout(s.timerId); s.timerId = null; }
    if (s.uiTimerId) { clearInterval(s.uiTimerId); s.uiTimerId = null; }
    removeEl(s.overlayEl);
    s.overlayEl = null;
    removeEl(s.countdownEl);
    s.countdownEl = null;
    if (s.cancelSelection) { s.cancelSelection = null; }
    if (s.pipWin) {
      try { if (!s.pipWin.closed) s.pipWin.close(); } catch { /* noop */ }
      s.pipWin = null;
    }
    if (s.stream) {
      try { s.stream.getTracks().forEach((t) => { if (t.readyState !== "ended") t.stop(); }); } catch { /* noop */ }
      s.stream = null;
    }
    if (s.video) {
      try { s.video.pause(); } catch { /* noop */ }
      s.video.srcObject = null;
    }
    if (s.titleOriginal != null) {
      try { document.title = s.titleOriginal; } catch { /* noop */ }
    }
  }

  function settleFlowReset(s, statusState, statusText, msgText, msgKind = "info") {
    s.settled = true;
    teardownCaptureSideEffects(s);
    if (s.session) {
      try { s.session.cancel(); } catch { /* noop */ }
      s.session = null;
    }
    if (active === s) active = null;
    setStatus(statusState, statusText);
    if (msgText != null) setMsg(msgText, msgKind);
    else resetMsgToGuide();
    syncButtons();
  }

  /* ── 选区遮罩 ─────────────────────────────────────────── */

  function runRegionSelection(s) {
    return new Promise((resolve) => {
      let done = false;
      let startPt = null;

      const overlay = document.createElement("div");
      overlay.id = "sgRegionOverlay";
      s.overlayEl = overlay;

      const box = document.createElement("div");
      box.id = "sgRegionBox";
      const label = document.createElement("div");
      label.id = "sgRegionSizeLabel";
      box.appendChild(label);

      const toolbar = document.createElement("div");
      toolbar.id = "sgRegionToolbar";
      toolbar.addEventListener("pointerdown", (e) => e.stopPropagation());
      toolbar.addEventListener("mousedown", (e) => e.stopPropagation());

      const tip = document.createElement("span");
      tip.textContent = "按住页面拖拽框选录制区域（最小 16×16）";
      const btnFull = document.createElement("button");
      btnFull.type = "button";
      btnFull.id = "sgRegionFullBtn";
      btnFull.textContent = "框选整个视口";
      const btnCancel = document.createElement("button");
      btnCancel.type = "button";
      btnCancel.id = "sgRegionCancelBtn";
      btnCancel.textContent = "取消 (Esc)";
      toolbar.append(tip, btnFull, btnCancel);
      overlay.append(box, toolbar);

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onCancelPointer, true);
        overlay.removeEventListener("contextmenu", onContextMenu);
        removeEl(overlay);
        if (s.overlayEl === overlay) s.overlayEl = null;
      };

      const finish = (val) => {
        if (done) return;
        done = true;
        s.cancelSelection = null;
        cleanup();
        resolve(val);
      };
      s.cancelSelection = () => finish(null);

      function updateBox(x, y) {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const sel = normalizeSelection(startPt.x, startPt.y, x, y, vw, vh, 1);
        if (!sel) { box.style.display = "none"; return; }
        box.style.display = "block";
        box.style.left = sel.x + "px";
        box.style.top = sel.y + "px";
        box.style.width = sel.w + "px";
        box.style.height = sel.h + "px";
        label.textContent = `${sel.w} × ${sel.h}`;
        // 标签默认放框上方，太靠顶部时放到框内
        label.style.top = sel.y < 34 ? "4px" : "-30px";
        label.style.left = sel.y < 34 ? "4px" : "0";
      }

      const onDown = (e) => {
        if (e.button !== 0) return;
        if (e.target.closest("#sgRegionToolbar")) return;
        e.preventDefault();
        startPt = { x: e.clientX, y: e.clientY };
        tip.textContent = "松开确定选区，正在拖拽…";
        try { overlay.setPointerCapture(e.pointerId); } catch { /* noop */ }
        updateBox(e.clientX, e.clientY);
      };
      const onMove = (e) => {
        if (!startPt) return;
        updateBox(e.clientX, e.clientY);
      };
      const onUp = (e) => {
        if (!startPt) return;
        const startX = startPt.x;
        const startY = startPt.y;
        const endX = e.clientX;
        const endY = e.clientY;
        startPt = null;
        try { overlay.releasePointerCapture(e.pointerId); } catch { /* noop */ }
        const sel = normalizeSelection(startX, startY, endX, endY, window.innerWidth, window.innerHeight, 16);
        if (sel) {
          finish(sel);
        } else {
          box.style.display = "none";
          tip.textContent = "选区太小（至少 16×16），请重新按住拖拽";
        }
      };
      const onCancelPointer = () => { startPt = null; box.style.display = "none"; };
      const onContextMenu = (e) => { e.preventDefault(); finish(null); };

      btnFull.addEventListener("click", (e) => {
        e.stopPropagation();
        finish({ x: 0, y: 0, w: window.innerWidth, h: window.innerHeight });
      });
      btnCancel.addEventListener("click", (e) => {
        e.stopPropagation();
        finish(null);
      });

      overlay.addEventListener("contextmenu", onContextMenu);
      overlay.addEventListener("pointerdown", onDown);
      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onCancelPointer, true);

      document.body.appendChild(overlay);
    });
  }

  /* ── 倒计时遮罩 ───────────────────────────────────────── */

  async function runCountdown(s, seconds) {
    if (!seconds) return true;
    const el = document.createElement("div");
    el.id = "sgCountdownOverlay";
    const span = document.createElement("span");
    el.appendChild(span);
    s.countdownEl = el;
    document.body.appendChild(el);

    const end = performance.now() + seconds * 1000;
    let lastText = "";
    while (performance.now() < end) {
      if (active !== s || s.settled || s.cancelled) { removeEl(el); if (s.countdownEl === el) s.countdownEl = null; return false; }
      const sec = Math.max(1, Math.ceil((end - performance.now()) / 1000));
      if (String(sec) !== lastText) { lastText = String(sec); span.textContent = lastText; document.title = `倒计时 ${sec}… · 网页 GIF 录屏`; }
      await sleep(50);
    }
    removeEl(el);
    if (s.countdownEl === el) s.countdownEl = null;
    return active === s && !s.settled && !s.cancelled;
  }

  /* ── Document Picture-in-Picture 控制小窗 ─────────────── */

  async function openPipWindow(s, callbacks) {
    if (!window.documentPictureInPicture || typeof window.documentPictureInPicture.requestWindow !== "function") return;
    let pip = null;
    try {
      pip = await window.documentPictureInPicture.requestWindow({ width: 300, height: 180 });
    } catch {
      return; // 用户拒绝或不支持时不影响录制
    }
    if (active !== s || s.settled || s.cancelled) {
      try { pip.close(); } catch { /* noop */ }
      return;
    }
    try {
      const doc = pip.document;
      doc.title = "正在录制 GIF";
      const style = doc.createElement("style");
      style.textContent = `
        body{margin:0;padding:14px 16px;background:#17181d;color:#f5f5f5;font-family:system-ui,sans-serif;box-sizing:border-box;}
        .t{font-size:20px;font-weight:800;margin:0 0 4px;color:#ff5a3c;}
        .m{font-size:12px;color:#a5aab5;margin:0 0 12px;}
        .row{display:flex;gap:8px;}
        button{flex:1;padding:8px 10px;border-radius:8px;border:0;font-size:13px;font-weight:700;cursor:pointer;}
        .stop{background:#ff4d2e;color:#fff;}
        .cancel{background:#2b2e37;color:#eee;}
      `;
      doc.head.appendChild(style);
      const timer = doc.createElement("p"); timer.className = "t"; timer.textContent = "● 0.0s";
      const meta = doc.createElement("p"); meta.className = "m"; meta.textContent = `共 ${state.duration}s · 0 帧`;
      const row = doc.createElement("div"); row.className = "row";
      const bStop = doc.createElement("button"); bStop.type = "button"; bStop.className = "stop"; bStop.textContent = "⏹ 停止并生成";
      const bCancel = doc.createElement("button"); bCancel.type = "button"; bCancel.className = "cancel"; bCancel.textContent = "取消";
      bStop.addEventListener("click", callbacks.onStop);
      bCancel.addEventListener("click", callbacks.onCancel);
      row.append(bStop, bCancel);
      doc.body.append(timer, meta, row);
      pip.addEventListener("pagehide", () => {
        if (s.pipWin === pip) { s.pipWin = null; s.pipTimerEl = null; s.pipMetaEl = null; }
      });
      s.pipWin = pip;
      s.pipTimerEl = timer;
      s.pipMetaEl = meta;
    } catch { /* noop */ }
  }

  /* ── 结束与编码（幂等总出口） ─────────────────────────── */

  async function finishFlow(s, kind, reasonText) {
    if (!s || s.settled) return;
    s.settled = true;

    // 立即停掉抓帧、计时、遮罩、流和 title
    teardownCaptureSideEffects(s);

    if (kind === "cancel" || s.cancelled) {
      if (s.session) { try { s.session.cancel(); } catch { /* noop */ } s.session = null; }
      if (active === s) active = null;
      setStatus("idle", "已取消");
      setMsg(reasonText || "已取消录制，未生成文件。", "info");
      syncButtons();
      return;
    }

    const session = s.session;
    if (!session || s.frameCount === 0) {
      if (session) try { session.cancel(); } catch { /* noop */ }
      if (active === s) active = null;
      setStatus("idle", "未生成");
      setMsg("录制时间过短或共享已提前结束，未抓取到有效画面帧，请重试。", "info");
      syncButtons();
      return;
    }

    s.phase = "encoding";
    const guard = { phase: "encoding", cancelled: false, session, settled: false };
    active = guard;
    setStatus("encoding", "编码中");
    els.livePanel.hidden = true;
    setMsg("正在封装 GIF 动图（流式编码已完成大部分，马上就好）…", "info");
    syncButtons();

    try {
      const res = await session.finish();
      if (disposed || guard.cancelled || s.cancelled) {
        setStatus("idle", "已取消");
        setMsg("已取消，未生成文件。", "info");
        return;
      }
      const blob = new Blob([res.bytes], { type: "image/gif" });
      const name = formatGifFilename(s.settings.filename);
      const seconds = (res.totalMs / 1000).toFixed(2);
      const item = {
        id: ++seqId,
        blob,
        url: URL.createObjectURL(blob),
        name,
        label: s.mode === "region" ? "选定区域" : "当前标签页",
        metaText: `${s.outW} × ${s.outH} px · ${res.frames} 帧 · ${seconds}s · ${fmtBytes(blob.size)} · ${s.usedWorkerText}`,
        metaShort: `${s.outW}×${s.outH} · ${seconds}s · ${fmtBytes(blob.size)}`,
        timeStr: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
      };
      pushHistoryItem(item);
      selectHistoryItem(item.id);
      s.settled = true;
      setStatus("done", "完成");
      setMsg(`已完成录制：${item.metaText}${s.extraNote ? "（" + s.extraNote + "）" : ""}`, "info");
      return;
    } catch (err) {
      if (!disposed) {
        if (guard.cancelled || s.cancelled || (err && err.name === "AbortError")) {
          setStatus("idle", "已取消");
          setMsg("已取消，未生成文件。", "info");
        } else {
          console.error(err);
          setStatus("error", "出错");
          setMsg("生成 GIF 失败：" + ((err && err.message) || err), "error");
        }
      }
    } finally {
      s.session = null;
      if (active === guard) active = null;
      syncButtons();
    }
  }

  /* ── 历史记录 ─────────────────────────────────────────── */

  function pushHistoryItem(item) {
    history.unshift(item);
    while (history.length > 12) {
      const old = history.pop();
      if (old && old.url) URL.revokeObjectURL(old.url);
    }
    renderHistory();
  }

  function selectHistoryItem(id) {
    const item = history.find((h) => h.id === id);
    if (!item) return;
    currentItemId = id;
    els.result.hidden = false;
    els.resultImg.src = item.url;
    els.resultMeta.textContent = `${item.metaText}（${item.label}）`;
    els.download.href = item.url;
    els.download.setAttribute("download", item.name);
    renderHistory();
  }

  function renderHistory() {
    els.historyWrap.hidden = history.length === 0;
    els.historyCount.textContent = `${history.length} 条（最多保留最近 12 条）`;
    els.history.innerHTML = "";
    history.forEach((item) => {
      const card = document.createElement("div");
      card.className = "sg__hcard" + (item.id === currentItemId ? " is-active" : "");
      card.setAttribute("role", "button");
      card.tabIndex = 0;

      const th = document.createElement("div");
      th.className = "sg__hthumb";
      const img = document.createElement("img");
      img.src = item.url;
      img.alt = item.name;
      th.appendChild(img);

      const meta = document.createElement("div");
      meta.className = "sg__hmeta";
      meta.textContent = `${item.label} · ${item.metaShort}`;

      const actions = document.createElement("div");
      actions.className = "sg__hactions";
      const dl = document.createElement("a");
      dl.href = item.url;
      dl.setAttribute("download", item.name);
      dl.textContent = "下载";
      dl.addEventListener("click", (e) => e.stopPropagation());
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "删除";
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteHistoryItem(item.id);
      });
      actions.append(dl, del);

      card.addEventListener("click", () => selectHistoryItem(item.id));
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectHistoryItem(item.id); }
      });
      card.append(th, meta, actions);
      els.history.appendChild(card);
    });
  }

  function deleteHistoryItem(id) {
    const idx = history.findIndex((h) => h.id === id);
    if (idx < 0) return;
    const [removed] = history.splice(idx, 1);
    if (removed && removed.url) URL.revokeObjectURL(removed.url);
    if (currentItemId === id) {
      currentItemId = null;
      if (history.length) selectHistoryItem(history[0].id);
      else {
        els.result.hidden = true;
        renderHistory();
      }
    } else {
      renderHistory();
    }
  }

  /* ── 主流程 ───────────────────────────────────────────── */

  async function startRecording(mode) {
    if (active || disposed) return;
    readSettings();
    lastMode = mode;
    const s = {
      mode,
      phase: "preparing",
      settings: { ...state },
      cancelled: false,
      settled: false,
      stream: null,
      video: null,
      session: null,
      timerId: null,
      uiTimerId: null,
      overlayEl: null,
      countdownEl: null,
      cancelSelection: null,
      pipWin: null,
      pipTimerEl: null,
      pipMetaEl: null,
      titleOriginal: document.title,
      frameCount: 0,
      outW: 0,
      outH: 0,
      extraNote: "",
      usedWorkerText: "",
    };
    active = s;
    syncButtons();
    setStatus("preparing", "等待共享授权");
    setMsg(mode === "region"
      ? "请在浏览器弹出的共享窗口中选择「标签页 → 当前标签页」并点击「分享」，随后回到页面拖拽框选区域。"
      : "请在浏览器弹出的共享窗口中选择「标签页 → 当前标签页」并点击「分享」开始录制。", "info");

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        throw new Error("当前环境不支持屏幕捕获 API（请用桌面 Chrome/Edge，并通过 https 或 localhost 访问）");
      }

      const constraints = { video: { frameRate: { ideal: s.settings.fps, max: 60 } }, audio: false };
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ ...constraints, preferCurrentTab: true });
      } catch (err) {
        if (err && err.name === "TypeError") {
          stream = await navigator.mediaDevices.getDisplayMedia(constraints); // 不支持 preferCurrentTab 参数回退
        } else throw err;
      }

      if (active !== s || s.cancelled || s.settled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      s.stream = stream;
      const videoTrack = stream.getVideoTracks()[0];
      if (!videoTrack) throw new Error("未获取到视频画面轨道");
      videoTrack.addEventListener("ended", () => {
        if (active !== s || s.settled || s.cancelled) return;
        if (s.phase === "recording") finishFlow(s, "encode", "browser-stop");
        else if (s.phase === "countdown" || s.phase === "selecting" || s.phase === "preparing") {
          if (s.cancelSelection) s.cancelSelection();
          settleFlowReset(s, "idle", "共享已结束", "共享画面在录制前已结束，未生成文件。", "info");
        }
      });

      // 隐藏 video 解码共享流
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.srcObject = stream;
      s.video = video;
      try { await video.play(); } catch { /* muted autoplay 通常不会失败 */ }

      const waitVideo = performance.now() + 3000;
      while (performance.now() < waitVideo && (video.videoWidth === 0 || video.readyState < 2)) {
        if (active !== s || s.settled || s.cancelled) return;
        await sleep(50);
      }
      if (video.videoWidth === 0) throw new Error("未能解码共享画面尺寸，请重试");

      /* 选定区域：先拉框 */
      let sel = null;
      if (mode === "region") {
        s.phase = "selecting";
        setStatus("selecting", "拖拽框选");
        setMsg("请在页面上按住鼠标左键拖拽框选录制区域（右键或 Esc 取消，点工具条可框选整个视口）。", "info");
        sel = await runRegionSelection(s);
        if (active !== s || s.settled || s.cancelled) return;
        if (!sel) {
          settleFlowReset(s, "idle", "已取消", "已取消区域选择，未开始录制。", "info");
          return;
        }
        if (videoTrack.readyState === "ended") {
          settleFlowReset(s, "idle", "共享已结束", "框选时共享画面已结束，请重新点击录制。", "info");
          return;
        }
      }

      const selW = sel ? sel.w : window.innerWidth;
      const selH = sel ? sel.h : window.innerHeight;
      const viewW = window.innerWidth;
      const viewH = window.innerHeight;

      /* 倒计时（在移除所有遮罩后开始正式抓帧） */
      s.phase = "countdown";
      setStatus("countdown", "倒计时");
      const cdOk = await runCountdown(s, s.settings.countdown);
      if (!cdOk || active !== s || s.settled) return;

      // 确保所有遮罩已从 DOM 移除，并等两帧浏览器合成保证画面干净
      removeEl(s.overlayEl); s.overlayEl = null;
      removeEl(s.countdownEl); s.countdownEl = null;
      document.title = s.titleOriginal;
      await sleep(120); // 不用 rAF，避免用户切到后台标签页后 rAF 不触发卡死
      if (active !== s || s.settled || s.cancelled) return;

      /* 计算裁切源矩形与输出尺寸 */
      const srcRect = computeSourceRect(sel, viewW, viewH, video.videoWidth, video.videoHeight);
      let { outW, outH } = computeOutSize(srcRect.sw, srcRect.sh, s.settings.maxOutW);
      const estFrames = Math.ceil(s.settings.duration * s.settings.fps) + 4;
      const fit = fitOutputToMemoryBudget(outW, outH, estFrames, 360 * 1024 * 1024);
      if (fit.scaled) {
        outW = fit.outW;
        outH = fit.outH;
        s.extraNote = `内存保护：输出尺寸自动调整为 ${outW}×${outH}`;
      }
      s.outW = outW;
      s.outH = outH;

      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      const gifencUrl = new URL("assets/vendor/gifenc.js", document.baseURI).href;
      const session = await createGifStreamSession({
        outW,
        outH,
        colors: s.settings.colors,
        dither: s.settings.dither,
        diff: s.settings.diffOpt,
        loop: s.settings.loop,
        fps: s.settings.fps,
        gifencUrl,
      }, { loadGifenc });
      if (active !== s || s.settled || s.cancelled) {
        session.cancel();
        return;
      }
      s.session = session;
      s.usedWorkerText = session.usedWorker ? "Worker 流式编码" : "主线程编码";

      /* 开始抓帧（页面除 document.title / 可选 PiP 外保持干净） */
      s.phase = "recording";
      setStatus("recording", "录制中");
      if (!s.settings.hideLiveBar) {
        els.liveTitle.textContent = s.mode === "region" ? "正在录制选定区域 GIF" : "正在录制当前标签页 GIF";
        els.liveStats.textContent = `0.0s / ${s.settings.duration}s · 0 帧`;
      }
      syncButtons();

      const t0 = performance.now();
      const interval = 1000 / s.settings.fps;
      let nextAt = t0;

      const updateTimersUI = () => {
        if (active !== s || s.phase !== "recording") return;
        const sec = (performance.now() - t0) / 1000;
        document.title = `● 录制中 ${sec.toFixed(1)}s · 网页 GIF 录屏`;
        if (s.pipTimerEl && s.pipWin && !s.pipWin.closed) s.pipTimerEl.textContent = `● 录制中 ${sec.toFixed(1)}s`;
        if (s.pipMetaEl && s.pipWin && !s.pipWin.closed) s.pipMetaEl.textContent = `上限 ${s.settings.duration}s · 已抓 ${s.frameCount} 帧`;
        if (!s.settings.hideLiveBar) els.liveStats.textContent = `${sec.toFixed(1)}s / ${s.settings.duration}s · ${s.frameCount} 帧`;
      };

      openPipWindow(s, {
        onStop: () => { if (!s.finalizing) { s.finalizing = true; finishFlow(s, "encode", "pip-stop"); } },
        onCancel: () => { s.cancelled = true; finishFlow(s, "cancel", "已取消录制，未生成文件。"); },
      });

      s.uiTimerId = setInterval(updateTimersUI, 200);

      const tick = () => {
        if (active !== s || s.settled || s.cancelled || s.finalizing || s.phase !== "recording") return;
        const now = performance.now();
        if (now - t0 >= s.settings.duration * 1000) {
          s.finalizing = true;
          finishFlow(s, "encode", "time-limit");
          return;
        }
        if (now >= nextAt - 4) {
          if (video.readyState >= 2) {
            try {
              ctx.drawImage(video, srcRect.sx, srcRect.sy, srcRect.sw, srcRect.sh, 0, 0, outW, outH);
              const px = ctx.getImageData(0, 0, outW, outH).data;
              session.pushFrame(px, now - t0);
              s.frameCount++;
            } catch (e) {
              console.warn("抓帧跳过一帧：", e);
            }
          }
          nextAt += interval;
          if (nextAt < now - interval) nextAt = now + interval; // 掉帧严重时重新对齐，不追帧爆发
        }
        s.timerId = setTimeout(tick, Math.max(4, Math.min(16, nextAt - performance.now())));
      };
      tick();
    } catch (err) {
      if (active === s && !s.settled) {
        if (err && (err.name === "NotAllowedError" || err.name === "AbortError")) {
          settleFlowReset(s, "idle", "已取消", "已取消共享或拒绝了权限，未开始录制。", "info");
        } else {
          console.error(err);
          settleFlowReset(s, "error", "无法开始", (err && err.message) || String(err), "error");
        }
      }
    }
  }

  function userStop() {
    if (!active || active.phase === "encoding") return;
    if (active.phase === "recording") {
      if (active.finalizing) return;
      active.finalizing = true;
      finishFlow(active, "encode", "button-stop");
    } else {
      // preparing / selecting / countdown 阶段点停止视为取消本次
      cancelFlow();
    }
  }

  function cancelFlow() {
    if (!active) return;
    if (active.phase === "encoding") {
      active.cancelled = true;
      if (active.session) { try { active.session.cancel(); } catch { /* noop */ } }
      return; // finishFlow 的 catch/finally 会清理 active 并恢复界面
    }
    const s = active;
    s.cancelled = true;
    if (s.cancelSelection) { const fn = s.cancelSelection; s.cancelSelection = null; fn(); }
    finishFlow(s, "cancel", "已取消录制，未生成文件。");
  }

  /* ── 事件绑定 ─────────────────────────────────────────── */

  els.btnTab.addEventListener("click", () => startRecording("tab"));
  els.btnRegion.addEventListener("click", () => startRecording("region"));
  els.stopBtn.addEventListener("click", userStop);
  els.cancelBtn.addEventListener("click", cancelFlow);
  els.rerun.addEventListener("click", () => startRecording(lastMode));

  Object.values({
    dur: els.dur, fps: els.fps, maxW: els.maxW, countdown: els.countdown, colors: els.colors,
    dither: els.dither, diffOpt: els.diffOpt, loop: els.loop, hideLiveBar: els.hideLiveBar, filename: els.filename,
  }).forEach((el) => {
    el.addEventListener("change", readSettings);
    el.addEventListener("input", readSettings);
  });

  const onKeydown = (e) => {
    if (e.key !== "Escape" || !active) return;
    // 输入框里按 Esc 不拦截
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    e.preventDefault();
    if (active.phase === "selecting") {
      if (active.cancelSelection) active.cancelSelection();
    } else if (active.phase === "recording") {
      userStop(); // 录制中 Esc 与浏览器「停止共享」一致：结束并生成
    } else if (active.phase === "countdown" || active.phase === "preparing") {
      cancelFlow();
    }
  };
  window.addEventListener("keydown", onKeydown);

  restoreSettings();
  readSettings();
  if (!canDisplay) {
    setMsg("当前浏览器环境不支持屏幕/标签页捕获（getDisplayMedia 不可用）。请使用桌面版 Chrome 或 Edge，并通过 https 或 localhost 打开本页。", "error");
  }

  /* ── 清理 ─────────────────────────────────────────────── */

  return function cleanup() {
    disposed = true;
    window.removeEventListener("keydown", onKeydown);
    if (active) {
      const s = active;
      s.cancelled = true;
      s.settled = true;
      if (s.cancelSelection) { try { s.cancelSelection(); } catch { /* noop */ } }
      if (s.session) { try { s.session.cancel(); } catch { /* noop */ } s.session = null; }
      teardownCaptureSideEffects(s);
      active = null;
    }
    // 兜底清理可能留在 body 上的节点与 title
    removeEl(document.getElementById("sgRegionOverlay"));
    removeEl(document.getElementById("sgCountdownOverlay"));
    for (const item of history) if (item.url) URL.revokeObjectURL(item.url);
    history.length = 0;
  };
}
