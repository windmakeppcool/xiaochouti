/* HTML 转 GIF 录制器 —— 纯前端把一段 HTML/CSS/JS 动画录制成 GIF
   参考 Chrome 网页捕获：iframe 渲染 → 光栅化 → 量化 → 编码 → 下载。 */

/* ── 依赖懒加载（本地优先，失败回退 CDN） ───────────────────── */

const HTML2CANVAS_SRC = [
  "assets/vendor/html2canvas.min.js",
  "https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js",
  "https://unpkg.com/html2canvas@1.4.1/dist/html2canvas.min.js",
];
const GIFENC_SRC = [
  "assets/vendor/gifenc.js",
  "https://cdn.jsdelivr.net/npm/gifenc@1.0.3/dist/gifenc.esm.js",
  "https://unpkg.com/gifenc@1.0.3/dist/gifenc.esm.js",
];

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("加载失败：" + src));
    document.head.appendChild(s);
  });
}

let libsPromise = null;
function loadLibs() {
  if (window.html2canvas && window.gifenc) return Promise.resolve();
  if (libsPromise) return libsPromise;
  libsPromise = (async () => {
    if (!window.html2canvas) {
      for (const src of HTML2CANVAS_SRC) {
        try { await loadScript(src); if (window.html2canvas) break; } catch (e) { /* next */ }
      }
    }
    if (!window.gifenc) {
      for (const src of GIFENC_SRC) {
        try { await loadScript(src); if (window.gifenc) break; } catch (e) { /* next */ }
      }
    }
    if (!window.html2canvas || !window.gifenc) throw new Error("录制依赖加载失败，请检查网络后重试");
  })();
  return libsPromise;
}

/* ── 小工具 ───────────────────────────────────────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const raf = () => new Promise((r) => requestAnimationFrame(r));
const nextPaint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmtBytes = (n) => {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(2) + " MB";
};

/* ── iframe 内的帧精确运行时 ──────────────────────────────────
   以源码字符串注入预览 iframe，接管 performance.now / Date.now /
   requestAnimationFrame / setTimeout / setInterval，暴露
   window.__frameStep(t) 逐帧推进虚拟时钟，实现无漂移录制。
   不能引用外部任何变量。 */
function harnessRuntime() {
  var vt = 0;
  var epoch = 1700000000000;
  var rafQueue = [];
  var rafSeq = 0;
  var timers = [];
  var timerSeq = 0;

  try {
    Object.defineProperty(performance, "now", { value: function () { return vt; }, configurable: true });
  } catch (e) {}
  try {
    Date.now = function () { return epoch + vt; };
  } catch (e) {}

  window.requestAnimationFrame = function (cb) {
    var id = ++rafSeq;
    rafQueue.push({ id: id, cb: cb });
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    for (var i = 0; i < rafQueue.length; i++) {
      if (rafQueue[i].id === id) { rafQueue.splice(i, 1); return; }
    }
  };
  window.setTimeout = function (fn, ms) {
    var id = ++timerSeq;
    timers.push({ id: id, fn: fn, args: Array.prototype.slice.call(arguments, 2), due: vt + (ms || 0), interval: 0 });
    return id;
  };
  window.setInterval = function (fn, ms) {
    var id = ++timerSeq;
    var iv = ms || 0;
    timers.push({ id: id, fn: fn, args: Array.prototype.slice.call(arguments, 2), due: vt + iv, interval: iv });
    return id;
  };
  window.clearTimeout = window.clearInterval = function (id) {
    for (var i = 0; i < timers.length; i++) {
      if (timers[i].id === id) { timers.splice(i, 1); return; }
    }
  };

  window.__frameStep = function (t) {
    vt = t;
    var guard = 0;
    while (guard++ < 20000) {
      var next = null;
      for (var i = 0; i < timers.length; i++) {
        var tm = timers[i];
        if (tm.due <= vt && (!next || tm.due < next.due)) next = tm;
      }
      if (!next) break;
      if (next.interval > 0) next.due = vt + next.interval;
      else timers.splice(timers.indexOf(next), 1);
      try { next.fn.apply(null, next.args); } catch (e) { console.error(e); }
    }
    var q = rafQueue;
    rafQueue = [];
    for (var j = 0; j < q.length; j++) {
      try { q[j].cb(vt); } catch (e) { console.error(e); }
    }
  };
}

/* ── 内置示例 ─────────────────────────────────────────────── */

const EXAMPLES = {
  morph: {
    html: `<div class="scene">
  <div class="glow"></div>
  <div class="blob"></div>
  <div class="orbit"><span class="dot"></span></div>
  <div class="orbit orbit--b"><span class="dot dot--b"></span></div>
</div>`,
    css: `body { background: #0b0d10; }
.scene { position: absolute; inset: 0; display: grid; place-items: center; }
.glow {
  position: absolute; width: 340px; height: 340px; border-radius: 50%;
  background: radial-gradient(circle, rgba(88,176,255,.35), rgba(88,176,255,0) 65%);
  animation: glow 4s ease-in-out infinite;
}
.blob {
  position: relative; width: 150px; height: 150px;
  background: radial-gradient(circle at 32% 28%, #d7fb50, #58b0ff 55%, #a24cff 100%);
  box-shadow: 0 0 60px rgba(120,180,255,.4);
  border-radius: 42% 58% 63% 37% / 43% 38% 62% 57%;
  animation: morph 4s ease-in-out infinite;
}
.orbit { position: absolute; width: 230px; height: 230px; animation: spin 3s linear infinite; }
.orbit--b { width: 300px; height: 300px; animation-duration: 5s; animation-direction: reverse; }
.dot {
  position: absolute; top: -6px; left: 50%; width: 12px; height: 12px; margin-left: -6px;
  border-radius: 50%; background: #d7fb50; box-shadow: 0 0 14px #d7fb50;
}
.dot--b { background: #6ee7ff; box-shadow: 0 0 14px #6ee7ff; }
@keyframes morph {
  0%, 100% { transform: rotate(0deg) scale(1); border-radius: 42% 58% 63% 37% / 43% 38% 62% 57%; }
  50% { transform: rotate(180deg) scale(1.12); border-radius: 62% 38% 34% 66% / 58% 62% 38% 42%; }
}
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes glow { 0%, 100% { transform: scale(.9); opacity: .7; } 50% { transform: scale(1.15); opacity: 1; } }`,
    js: "",
  },
  bounce: {
    html: "",
    css: `body { background: #0b0d10; }
canvas { display: block; }`,
    js: `var c = document.createElement('canvas');
c.width = window.innerWidth; c.height = window.innerHeight;
document.body.appendChild(c);
var g = c.getContext('2d');
var W = c.width, H = c.height;
var colors = ['#d7fb50', '#6ee7ff', '#a24cff', '#ff5a8a', '#ffd166', '#5ef1c0'];
var balls = [];
for (var i = 0; i < 8; i++) {
  var r = 14 + i * 2.5;
  balls.push({
    x: r + Math.random() * (W - 2 * r),
    y: r + Math.random() * (H - 2 * r),
    vx: (Math.random() * 2 + 1.4) * (Math.random() < .5 ? -1 : 1),
    vy: (Math.random() * 2 + 1.4) * (Math.random() < .5 ? -1 : 1),
    r: r, c: colors[i % colors.length]
  });
}
function draw() {
  g.fillStyle = 'rgba(11,13,16,0.28)';
  g.fillRect(0, 0, W, H);
  for (var i = 0; i < balls.length; i++) {
    var b = balls[i];
    b.x += b.vx; b.y += b.vy;
    if (b.x < b.r) { b.x = b.r; b.vx *= -1; }
    if (b.x > W - b.r) { b.x = W - b.r; b.vx *= -1; }
    if (b.y < b.r) { b.y = b.r; b.vy *= -1; }
    if (b.y > H - b.r) { b.y = H - b.r; b.vy *= -1; }
    g.beginPath(); g.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    g.fillStyle = b.c; g.fill();
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);`,
  },
  pulse: {
    html: `<div class="wrap">
  <div class="ring"></div>
  <div class="ring r2"></div>
  <div class="ring r3"></div>
  <div class="dot"></div>
</div>`,
    css: `body { background: #0b0d10; }
.wrap { position: absolute; inset: 0; display: grid; place-items: center; }
.ring {
  position: absolute; width: 120px; height: 120px; border-radius: 50%;
  border: 2px solid rgba(215,251,80,.9);
  animation: ripple 2.4s ease-out infinite;
}
.r2 { animation-delay: .8s; }
.r3 { animation-delay: 1.6s; }
.dot {
  width: 70px; height: 70px; border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #eaffa0, #d7fb50 60%, #8bb32a);
  box-shadow: 0 0 40px rgba(215,251,80,.6);
  animation: beat 1.2s ease-in-out infinite;
}
@keyframes ripple { 0% { transform: scale(.4); opacity: .9; } 100% { transform: scale(2.6); opacity: 0; } }
@keyframes beat { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.12); } }`,
    js: "",
  },
  progress: {
    html: `<div class="card">
  <div class="bar"><i></i></div>
  <div class="label"><span>上传中</span><span class="pct">0%</span></div>
</div>`,
    css: `body { background: #0b0d10; }
.card {
  position: absolute; top: 50%; left: 50%; transform: translate(-50%,-50%);
  width: 320px; padding: 22px; border-radius: 16px;
  background: #14171b; border: 1px solid #23272d;
  box-shadow: 0 30px 60px -30px #000;
}
.bar { height: 8px; border-radius: 999px; background: #23272d; overflow: hidden; }
.bar i {
  display: block; height: 100%; width: 0;
  border-radius: 999px;
  background: linear-gradient(90deg, #6ee7ff, #d7fb50);
  animation: fill 3s ease-in-out infinite;
}
.label { display: flex; justify-content: space-between; margin-top: 12px; color: #8b929c; font: 600 13px system-ui; }
.label .pct { color: #d7fb50; animation: count 3s steps(1) infinite; }
@keyframes fill { 0% { width: 2%; } 50% { width: 100%; } 100% { width: 2%; } }`,
    js: `var pct = document.querySelector('.pct');
var t0 = performance.now();
function tick() {
  var p = Math.min(100, Math.round(((performance.now() - t0) % 3000) / 30));
  if (pct) pct.textContent = p + '%';
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);`,
  },
  blank: {
    html: `<div class="title">Hello GIF</div>`,
    css: `body { background: #0b0d10; }
.title {
  position: absolute; inset: 0; display: grid; place-items: center;
  color: #f5f3ec; font: 800 44px system-ui; letter-spacing: -.02em;
  animation: beat 1.4s ease-in-out infinite;
}
@keyframes beat { 0%, 100% { transform: scale(1); opacity: .9; } 50% { transform: scale(1.08); opacity: 1; } }`,
    js: "",
  },
};

/* ── 尺寸预设 ─────────────────────────────────────────────── */

const PRESETS = [
  { w: 600, h: 400, label: "600 × 400" },
  { w: 480, h: 480, label: "480 × 480" },
  { w: 400, h: 640, label: "400 × 640" },
  { w: 800, h: 450, label: "800 × 450" },
  { w: 512, h: 512, label: "512 × 512" },
];

/* ── 模块入口 ─────────────────────────────────────────────── */

export function mount(root) {
  root.innerHTML = `
  <div class="gif">
    <div class="gif__grid">
      <!-- 源码 -->
      <section class="panel panel--flush gif__panel">
        <div class="panel__head gif__head">
          <div class="gif__tabs" id="gifTabs" role="tablist">
            <button class="gif__tab is-active" data-tab="html" role="tab" type="button">HTML</button>
            <button class="gif__tab" data-tab="css" role="tab" type="button">CSS</button>
            <button class="gif__tab" data-tab="js" role="tab" type="button">JS</button>
          </div>
          <span class="gif__status" id="gifStatus" data-state="idle">
            <span class="gif__dot"></span><span id="gifStatusText">就绪</span>
          </span>
        </div>
        <div class="gif__editor">
          <div class="gif__gutter" id="gifGutter"></div>
          <textarea class="gif__area is-active" id="gifHtml" spellcheck="false" wrap="off"></textarea>
          <textarea class="gif__area" id="gifCss" spellcheck="false" wrap="off"></textarea>
          <textarea class="gif__area" id="gifJs" spellcheck="false" wrap="off"></textarea>
        </div>
      </section>

      <!-- 舞台 -->
      <section class="panel panel--flush gif__panel gif__panel--stage">
        <div class="panel__head gif__head">
          <span class="panel__title">预览舞台</span>
          <div class="gif__readout">
            <span id="gifSize">600 × 400</span>
            <span class="gif__sep">·</span>
            <span id="gifZoom">100%</span>
          </div>
        </div>
        <div class="gif__viewport" id="gifViewport">
          <div class="gif__canvas" id="gifCanvas"><iframe id="gifFrame" title="预览" sandbox="allow-scripts allow-same-origin"></iframe></div>
        </div>
        <div class="gif__stripwrap">
          <div class="gif__striphead">
            <span class="panel__hint">帧序列</span>
            <span class="panel__hint"><b id="gifFrameCount">0</b> 帧</span>
          </div>
          <div class="gif__strip" id="gifStrip"><div class="gif__stripempty">录制时逐帧显示在这里</div></div>
        </div>
      </section>

      <!-- 设置 & 录制 -->
      <section class="panel panel--flush gif__panel gif__panel--ctrl">
        <div class="panel__head gif__head">
          <span class="panel__title">录制设置</span>
          <select class="select gif__examples" id="gifExamples" aria-label="示例">
            <option value="morph">示例 · 流体</option>
            <option value="bounce">示例 · 弹球</option>
            <option value="pulse">示例 · 脉冲</option>
            <option value="progress">示例 · 进度条</option>
            <option value="blank">示例 · 空白</option>
          </select>
        </div>
        <div class="gif__controls">
          <div class="field">
            <span class="field__label">画面尺寸</span>
            <div class="chiprow" id="gifPresets">
              ${PRESETS.map(
                (p) =>
                  `<button class="chip" type="button" data-w="${p.w}" data-h="${p.h}">${p.label}</button>`
              ).join("")}
            </div>
          </div>

          <div class="row" style="gap:10px">
            <div class="col grow">
              <label class="field__label" for="gifW">宽 (px)</label>
              <input class="input input--mono" type="number" id="gifW" min="16" max="2000" value="600" />
            </div>
            <div class="col grow">
              <label class="field__label" for="gifH">高 (px)</label>
              <input class="input input--mono" type="number" id="gifH" min="16" max="2000" value="400" />
            </div>
          </div>

          <div class="row" style="gap:10px">
            <div class="col grow">
              <label class="field__label" for="gifDur">时长 (s)</label>
              <input class="input input--mono" type="number" id="gifDur" min="0.2" max="30" step="0.1" value="3" />
            </div>
            <div class="col grow">
              <label class="field__label" for="gifFps">帧率 (fps)</label>
              <input class="input input--mono" type="number" id="gifFps" min="2" max="50" value="20" />
            </div>
          </div>

          <div class="field">
            <span class="field__label">录制模式</span>
            <div class="gif__seg" id="gifMode">
              <button class="gif__segbtn is-active" data-mode="exact" type="button">帧精确</button>
              <button class="gif__segbtn" data-mode="live" type="button">实时</button>
            </div>
            <p class="small muted" id="gifModeHint">冻结 CSS 与 JS 时钟，逐帧推进——无漂移，适合动效。</p>
          </div>

          <div class="row" style="gap:10px">
            <div class="col grow">
              <label class="field__label" for="gifScale">清晰度</label>
              <select class="select" id="gifScale">
                <option value="1" selected>1×</option>
                <option value="2">2×（更清晰）</option>
              </select>
            </div>
            <div class="col grow">
              <label class="field__label" for="gifColors">颜色数</label>
              <select class="select" id="gifColors">
                <option value="64">64 色</option>
                <option value="128">128 色</option>
                <option value="256" selected>256 色</option>
              </select>
            </div>
          </div>

          <div class="row" style="gap:10px; align-items:center">
            <div class="col">
              <label class="field__label" for="gifBg">背景色</label>
              <input class="color-input" id="gifBg" type="color" value="#0b0d10" />
            </div>
            <div class="col grow" style="gap:12px">
              <label class="switch"><input type="checkbox" id="gifTransparent" /><span class="switch__track"></span>透明背景</label>
              <label class="switch"><input type="checkbox" id="gifLoop" checked /><span class="switch__track"></span>循环播放</label>
            </div>
          </div>

          <button class="gif__rec" id="gifRecord" type="button">
            <span class="gif__recdot"></span>
            <span class="gif__reclabel">开始录制 GIF</span>
            <span class="gif__recmeta" id="gifRecMeta">3s · 20fps · 60 帧</span>
          </button>

          <div class="gif__progress" id="gifProgress"><div class="gif__progressbar" id="gifProgressBar"></div></div>
          <p class="gif__proglabel" id="gifProgressLabel" role="status"></p>

          <div class="gif__result" id="gifResult" hidden>
            <div class="gif__resulthead">
              <span>录制结果</span>
              <span id="gifResultSize" class="muted"></span>
            </div>
            <div class="gif__preview"><img id="gifResultImg" alt="录制的 GIF 预览" /></div>
            <div class="gif__resultactions">
              <a class="btn btn--primary btn--sm" id="gifDownload" download>⬇ 下载 GIF</a>
              <button class="btn btn--ghost btn--sm" id="gifRerun" type="button">重新预览</button>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const els = {
    frame: $("#gifFrame"),
    canvas: $("#gifCanvas"),
    viewport: $("#gifViewport"),
    size: $("#gifSize"),
    zoom: $("#gifZoom"),
    tabs: $("#gifTabs"),
    gutter: $("#gifGutter"),
    editors: { html: $("#gifHtml"), css: $("#gifCss"), js: $("#gifJs") },
    status: $("#gifStatus"),
    statusText: $("#gifStatusText"),
    examples: $("#gifExamples"),
    strip: $("#gifStrip"),
    frameCount: $("#gifFrameCount"),
    progress: $("#gifProgress"),
    progressBar: $("#gifProgressBar"),
    progressLabel: $("#gifProgressLabel"),
    recordBtn: $("#gifRecord"),
    recMeta: $("#gifRecMeta"),
    presets: $("#gifPresets"),
    mode: $("#gifMode"),
    modeHint: $("#gifModeHint"),
    result: $("#gifResult"),
    resultImg: $("#gifResultImg"),
    resultSize: $("#gifResultSize"),
    download: $("#gifDownload"),
    rerun: $("#gifRerun"),
  };

  const state = {
    w: 600,
    h: 400,
    duration: 3,
    fps: 20,
    scale: 1,
    colors: 256,
    bg: "#0b0d10",
    transparent: false,
    loop: true,
    mode: "exact",
  };

  let recording = false;
  let resultUrl = null;
  let activeTab = "html";
  let renderTimer = 0;

  /* ── 文档构建 / 预览 ──────────────────────────────────── */

  /* WebGL 画布默认每帧合成后清空绘制缓冲，html2canvas 抓帧只能拿到空白。
     在用户代码之前强制 preserveDrawingBuffer，让 three.js / WebGL 内容也能被捕获。 */
  const GL_SHIM = `<script>(function () {
    var patch = function (proto) {
      if (!proto || !proto.getContext) return;
      var orig = proto.getContext;
      proto.getContext = function (type, attrs) {
        if (typeof type === "string" && /webgl/i.test(type)) {
          attrs = Object.assign({}, attrs || {}, { preserveDrawingBuffer: true });
        }
        return orig.call(this, type, attrs);
      };
    };
    patch(window.HTMLCanvasElement && HTMLCanvasElement.prototype);
    patch(window.OffscreenCanvas && OffscreenCanvas.prototype);
  })();<\/script>`;

  function buildDoc(exact) {
    const js = els.editors.js.value.replace(/<\/script>/gi, "<\\/script>");
    const harness = exact ? "(" + harnessRuntime.toString() + ")();" : "";
    const bgRule = state.transparent ? "background:transparent;" : "background:" + state.bg + ";";
    return `<!doctype html><html><head><meta charset="utf-8">${GL_SHIM}<style>
html,body{margin:0;padding:0;width:${state.w}px;height:${state.h}px;overflow:hidden;${bgRule}}
*,*::before,*::after{box-sizing:border-box;}
${els.editors.css.value}
</style></head><body>
${els.editors.html.value}
<script>
window.__errors=[];
window.addEventListener('error',function(e){window.__errors.push(String(e&&e.message||e));});
${harness}
try{
${js}
}catch(e){window.__errors.push(String(e&&e.message||e));}
<\/script></body></html>`;
  }

  function renderPreview(exact = false) {
    const doc = buildDoc(exact);
    return new Promise((resolve) => {
      const onload = () => {
        els.frame.removeEventListener("load", onload);
        resolve();
      };
      els.frame.addEventListener("load", onload);
      els.frame.srcdoc = doc;
    });
  }

  const settle = async () => { await nextPaint(); await sleep(70); };

  /* ── 舞台布局 ─────────────────────────────────────────── */

  function syncStageSize() {
    els.canvas.style.width = state.w + "px";
    els.canvas.style.height = state.h + "px";
    els.size.textContent = state.w + " × " + state.h;
    els.canvas.classList.toggle("checker", state.transparent);
    fitStage();
    updateRecMeta();
    markPreset();
  }

  function fitStage() {
    const r = els.viewport.getBoundingClientRect();
    const availW = r.width - 40;
    const availH = r.height - 40;
    if (availW <= 0 || availH <= 0) return;
    const s = Math.min(1, availW / state.w, availH / state.h);
    els.canvas.style.transform = `translate(-50%, -50%) scale(${s})`;
    els.zoom.textContent = Math.round(s * 100) + "%";
  }

  /* ── 状态 / 进度 ──────────────────────────────────────── */

  const setStatus = (s, text) => { els.status.dataset.state = s; els.statusText.textContent = text; };

  function setProgress(frac, label) {
    els.progress.classList.add("is-on");
    els.progressBar.style.width = clamp(frac, 0, 1) * 100 + "%";
    if (label != null) els.progressLabel.textContent = label;
  }
  function resetProgress() {
    els.progress.classList.remove("is-on");
    els.progressBar.style.width = "0%";
    els.progressLabel.textContent = "";
  }
  function updateRecMeta() {
    const total = Math.max(1, Math.round(state.duration * state.fps));
    els.recMeta.textContent = `${state.duration}s · ${state.fps}fps · ${total} 帧`;
  }

  /* ── 帧序列 ───────────────────────────────────────────── */

  function clearStrip() {
    els.strip.innerHTML = '<div class="gif__stripempty">录制时逐帧显示在这里</div>';
    els.frameCount.textContent = "0";
  }
  function pushThumb(src) {
    const empty = els.strip.querySelector(".gif__stripempty");
    if (empty) empty.remove();
    const s = Math.min(1, 46 / src.height);
    const t = document.createElement("canvas");
    t.width = Math.max(1, Math.round(src.width * s));
    t.height = Math.max(1, Math.round(src.height * s));
    t.getContext("2d").drawImage(src, 0, 0, t.width, t.height);
    t.className = "gif__thumb";
    els.strip.appendChild(t);
    els.strip.scrollLeft = els.strip.scrollWidth;
    els.frameCount.textContent = String(els.strip.querySelectorAll(".gif__thumb").length);
  }

  /* ── 抓帧 ─────────────────────────────────────────────── */

  function grab() {
    return window.html2canvas(els.frame.contentDocument.documentElement, {
      width: state.w,
      height: state.h,
      scale: state.scale,
      backgroundColor: state.transparent ? null : state.bg,
      logging: false,
      useCORS: true,
      windowWidth: state.w,
      windowHeight: state.h,
      scrollX: 0,
      scrollY: 0,
    });
  }

  async function captureExact(total, fps) {
    const doc = els.frame.contentDocument;
    const win = els.frame.contentWindow;
    const step = 1000 / fps;
    const frames = [];
    for (let i = 0; i < total; i++) {
      const t = i * step;
      if (doc.getAnimations) {
        for (const a of doc.getAnimations()) {
          try { a.pause(); a.currentTime = t; } catch (e) { /* noop */ }
        }
      }
      if (win.__frameStep) win.__frameStep(t);
      await nextPaint();
      const c = await grab();
      frames.push(c);
      pushThumb(c);
      setProgress(((i + 1) / total) * 0.55, `抓取帧 ${i + 1} / ${total}`);
      await raf();
    }
    return frames;
  }

  async function captureLive(total, fps) {
    const interval = 1000 / fps;
    const frames = [];
    const t0 = performance.now();
    for (let i = 0; i < total; i++) {
      const c = await grab();
      frames.push(c);
      pushThumb(c);
      setProgress(((i + 1) / total) * 0.55, `抓取帧 ${i + 1} / ${total}`);
      const wait = t0 + (i + 1) * interval - performance.now();
      if (wait > 0) await sleep(wait);
    }
    return frames;
  }

  /* ── 编码 ─────────────────────────────────────────────── */

  function buildSample(datas) {
    const maxSamples = 60000;
    let totalPx = 0;
    for (const d of datas) totalPx += d.length / 4;
    const stepPx = Math.max(1, Math.floor(totalPx / maxSamples));
    const out = new Uint8Array(Math.min(totalPx, maxSamples) * 4);
    let o = 0;
    for (const d of datas) {
      const px = d.length / 4;
      for (let i = 0; i < px && o < out.length - 3; i += stepPx) {
        const k = i * 4;
        out[o++] = d[k];
        out[o++] = d[k + 1];
        out[o++] = d[k + 2];
        out[o++] = d[k + 3];
      }
    }
    return out.subarray(0, o);
  }

  async function encodeFrames(frames) {
    const { GIFEncoder, quantize, applyPalette } = window.gifenc;
    const W = frames[0].width;
    const H = frames[0].height;
    const fmt = state.transparent ? "rgba4444" : "rgb565";

    const datas = [];
    for (let i = 0; i < frames.length; i++) {
      datas.push(frames[i].getContext("2d").getImageData(0, 0, W, H).data);
      setProgress(0.55 + 0.12 * ((i + 1) / frames.length), "分析颜色");
      if (i % 4 === 0) await raf();
    }

    const palette = quantize(buildSample(datas), state.colors, { format: fmt, oneBitAlpha: state.transparent });

    let transparentIndex = 0;
    if (state.transparent) {
      for (let i = 0; i < palette.length; i++) {
        if (palette[i].length > 3 && palette[i][3] === 0) { transparentIndex = i; break; }
      }
    }

    const gif = GIFEncoder();
    const delay = Math.max(20, Math.round(1000 / state.fps));
    for (let i = 0; i < datas.length; i++) {
      const index = applyPalette(datas[i], palette, fmt);
      gif.writeFrame(index, W, H, {
        palette: i === 0 ? palette : undefined,
        delay,
        repeat: state.loop ? 0 : -1,
        transparent: state.transparent,
        transparentIndex,
        dispose: state.transparent ? 2 : -1,
      });
      setProgress(0.67 + 0.33 * ((i + 1) / datas.length), "编码帧");
      if (i % 4 === 0) await raf();
    }
    gif.finish();
    return new Blob([gif.bytes()], { type: "image/gif" });
  }

  /* ── 结果 ─────────────────────────────────────────────── */

  function showResult(blob, frameTotal) {
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = URL.createObjectURL(blob);
    els.resultImg.src = resultUrl;
    els.resultSize.textContent = `${frameTotal} 帧 · ${fmtBytes(blob.size)}`;
    els.download.href = resultUrl;
    els.download.setAttribute("download", `frame-${Date.now()}.gif`);
    els.result.hidden = false;
  }

  /* ── 录制流程 ─────────────────────────────────────────── */

  async function record() {
    if (recording) return;
    recording = true;
    const exact = state.mode === "exact";
    els.recordBtn.classList.add("is-recording");
    els.recordBtn.disabled = true;
    els.recordBtn.querySelector(".gif__reclabel").textContent = "录制中…";
    clearStrip();
    resetProgress();
    els.result.hidden = true;

    try {
      setStatus("rendering", "准备中");
      await loadLibs();
      await renderPreview(exact);
      await settle();

      let total = Math.max(1, Math.round(state.duration * state.fps));
      if (total > 400) total = 400;

      setStatus("capturing", "抓帧中");
      const frames = exact ? await captureExact(total, state.fps) : await captureLive(total, state.fps);

      setStatus("encoding", "编码中");
      const blob = await encodeFrames(frames);

      setProgress(1, `完成 · ${frames.length} 帧 · ${fmtBytes(blob.size)}`);
      showResult(blob, frames.length);
      setStatus("done", "完成");
    } catch (err) {
      console.error(err);
      setStatus("idle", "出错");
      els.progressLabel.textContent = "出错：" + ((err && err.message) || err);
    } finally {
      recording = false;
      els.recordBtn.classList.remove("is-recording");
      els.recordBtn.disabled = false;
      els.recordBtn.querySelector(".gif__reclabel").textContent = "开始录制 GIF";
      if (exact) renderPreview(false); // 恢复实时动画预览
    }
  }

  /* ── 编辑器 ───────────────────────────────────────────── */

  const activeArea = () => els.editors[activeTab];

  function updateGutter() {
    const area = activeArea();
    const lines = area.value.split("\n").length;
    let html = "";
    for (let i = 1; i <= lines; i++) html += "<span>" + i + "</span>";
    els.gutter.innerHTML = html;
    els.gutter.style.transform = `translateY(${-area.scrollTop}px)`;
  }

  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(async () => {
      setStatus("rendering", "渲染中");
      await renderPreview();
      setStatus("idle", "就绪");
    }, 260);
  }

  function onTabsClick(e) {
    const tab = e.target.closest(".gif__tab");
    if (!tab) return;
    activeTab = tab.dataset.tab;
    els.tabs.querySelectorAll(".gif__tab").forEach((t) => t.classList.toggle("is-active", t === tab));
    Object.entries(els.editors).forEach(([k, el]) => el.classList.toggle("is-active", k === activeTab));
    updateGutter();
  }

  function onAreaInput(area) {
    if (area === activeArea()) updateGutter();
    try {
      localStorage.setItem("htmlgif.code", JSON.stringify({
        html: els.editors.html.value,
        css: els.editors.css.value,
        js: els.editors.js.value,
      }));
    } catch (e) { /* noop */ }
    scheduleRender();
  }

  function onAreaScroll(area) {
    if (area === activeArea()) els.gutter.style.transform = `translateY(${-area.scrollTop}px)`;
  }

  function onAreaKeydown(e, area) {
    if (e.key !== "Tab") return;
    e.preventDefault();
    const start = area.selectionStart;
    const end = area.selectionEnd;
    area.value = area.value.slice(0, start) + "  " + area.value.slice(end);
    area.selectionStart = area.selectionEnd = start + 2;
    area.dispatchEvent(new Event("input"));
  }

  /* ── 设置读取 / 绑定 ──────────────────────────────────── */

  function readSettings() {
    state.w = clamp(parseInt($("#gifW").value, 10) || 600, 16, 2000);
    state.h = clamp(parseInt($("#gifH").value, 10) || 400, 16, 2000);
    state.duration = clamp(parseFloat($("#gifDur").value) || 3, 0.2, 30);
    state.fps = clamp(parseInt($("#gifFps").value, 10) || 20, 2, 50);
    state.scale = parseInt($("#gifScale").value, 10) || 1;
    state.colors = parseInt($("#gifColors").value, 10) || 256;
    state.bg = $("#gifBg").value;
    state.transparent = $("#gifTransparent").checked;
    state.loop = $("#gifLoop").checked;
  }

  function markPreset() {
    els.presets.querySelectorAll(".chip").forEach((c) => {
      c.classList.toggle("is-active", +c.dataset.w === state.w && +c.dataset.h === state.h);
    });
  }

  function loadExample(key) {
    const ex = EXAMPLES[key];
    if (!ex) return;
    els.editors.html.value = ex.html;
    els.editors.css.value = ex.css;
    els.editors.js.value = ex.js;
    try {
      localStorage.setItem("htmlgif.code", JSON.stringify({ html: ex.html, css: ex.css, js: ex.js }));
    } catch (e) { /* noop */ }
    updateGutter();
    scheduleRender();
  }

  /* ── 事件绑定 ─────────────────────────────────────────── */

  els.tabs.addEventListener("click", onTabsClick);

  Object.values(els.editors).forEach((area) => {
    area.addEventListener("input", () => onAreaInput(area));
    area.addEventListener("scroll", () => onAreaScroll(area));
    area.addEventListener("keydown", (e) => onAreaKeydown(e, area));
  });

  const bindNum = (sel) => $(sel).addEventListener("input", () => { readSettings(); updateRecMeta(); });

  $("#gifW").addEventListener("input", () => { readSettings(); syncStageSize(); scheduleRender(); });
  $("#gifH").addEventListener("input", () => { readSettings(); syncStageSize(); scheduleRender(); });
  bindNum("#gifDur");
  bindNum("#gifFps");
  $("#gifScale").addEventListener("change", readSettings);
  $("#gifColors").addEventListener("change", readSettings);
  $("#gifBg").addEventListener("input", () => { readSettings(); syncStageSize(); scheduleRender(); });
  $("#gifTransparent").addEventListener("change", () => { readSettings(); syncStageSize(); scheduleRender(); });
  $("#gifLoop").addEventListener("change", readSettings);

  const onPresetsClick = (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    $("#gifW").value = chip.dataset.w;
    $("#gifH").value = chip.dataset.h;
    readSettings();
    syncStageSize();
    scheduleRender();
  };
  els.presets.addEventListener("click", onPresetsClick);

  const onModeClick = (e) => {
    const seg = e.target.closest(".gif__segbtn");
    if (!seg) return;
    state.mode = seg.dataset.mode;
    els.mode.querySelectorAll(".gif__segbtn").forEach((s) => s.classList.toggle("is-active", s === seg));
    els.modeHint.textContent =
      state.mode === "exact"
        ? "冻结 CSS 与 JS 时钟，逐帧推进——无漂移，适合动效。"
        : "按真实时间抓帧——适合无法虚拟化时钟的内容。";
    scheduleRender();
  };
  els.mode.addEventListener("click", onModeClick);

  els.recordBtn.addEventListener("click", record);
  els.rerun.addEventListener("click", async () => {
    setStatus("rendering", "渲染中");
    await renderPreview();
    setStatus("idle", "就绪");
  });
  els.examples.addEventListener("change", () => loadExample(els.examples.value));

  const onKeydown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      record();
    }
  };
  document.addEventListener("keydown", onKeydown);

  const ro = new ResizeObserver(fitStage);
  ro.observe(els.viewport);

  /* ── 初始化 ───────────────────────────────────────────── */

  let restored = false;
  try {
    const saved = JSON.parse(localStorage.getItem("htmlgif.code") || "null");
    if (saved && saved.html != null) {
      els.editors.html.value = saved.html;
      els.editors.css.value = saved.css || "";
      els.editors.js.value = saved.js || "";
      restored = true;
    }
  } catch (e) { /* noop */ }

  if (!restored) {
    els.editors.html.value = EXAMPLES.morph.html;
    els.editors.css.value = EXAMPLES.morph.css;
    els.editors.js.value = EXAMPLES.morph.js;
  }

  updateGutter();
  syncStageSize();
  updateRecMeta();
  renderPreview();
  loadLibs().catch(() => { /* 依赖在录制时会再次尝试 */ });

  /* ── 清理 ─────────────────────────────────────────────── */

  return function cleanup() {
    clearTimeout(renderTimer);
    document.removeEventListener("keydown", onKeydown);
    ro.disconnect();
    if (resultUrl) { URL.revokeObjectURL(resultUrl); resultUrl = null; }
    recording = false;
  };
}
