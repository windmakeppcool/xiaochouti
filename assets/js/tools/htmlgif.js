/* HTML 转 GIF 录制器 —— 纯前端把一段 HTML/CSS/JS 动画录制成 GIF
   参考 Chrome Capture 的录制设置与流程：倒计时、随时停止/取消、光标与点击指示、
   最大输出分辨率、播放倍速、抖动与帧间压缩、帧序列取舍、抓帧一次免重录重编码。 */

import {
  computeSlotDurations,
  buildKeptDurations,
  quantizeDelaysCs,
  computeOutSize,
  effectiveCaptureScale,
  applyBayerDither,
  buildFrameIndices,
  getEncodeFlags,
  removeEveryOtherIndex,
  formatGifFilename,
  shouldStopLiveCapture,
} from "./htmlgif-core.js";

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
  libsPromise.catch(() => { libsPromise = null; });
  return libsPromise;
}

/* ── 小工具 ───────────────────────────────────────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const raf = () => new Promise((r) => requestAnimationFrame(r));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmtBytes = (n) => {
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(2) + " MB";
};
const abortError = () => {
  const e = new Error("已取消");
  e.name = "AbortError";
  return e;
};

async function sleepCancelable(ms, run) {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    if (!run || run.cancelled || run.stopRequested) return false;
    await sleep(Math.min(40, Math.max(4, end - performance.now())));
  }
  return !!(run && !run.cancelled && !run.stopRequested);
}

/* ── iframe 内的运行时（以源码字符串注入，不能引用外部变量） ─────
   harnessRuntime：帧精确虚拟时钟，接管 performance.now / Date.now /
   requestAnimationFrame / setTimeout / setInterval，暴露 __frameStep(t)。
   overlayRuntime：固定种子随机数 + 光标圆点与点击波纹覆盖层（精确/实时共用）。 */

function harnessRuntime() {
  var vt = 0;
  var epoch = 1700000000000;
  var rafQueue = [];
  var rafSeq = 0;
  var timers = [];
  var timerSeq = 0;
  var realNow = performance.now.bind(performance);

  window.__realNow = realNow;
  window.__overlayNow = function () { return vt; };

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
    if (window.__updateOverlay) window.__updateOverlay();
  };
}

function overlayRuntime() {
  /* 固定种子 mulberry32，让预览与录制、重录之间的随机布局保持一致 */
  var seed = 0x6d2b79f5;
  Math.random = function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  var opts = window.__overlayOpts || {};
  if (!opts.cursor && !opts.clickFx) {
    window.__updateOverlay = function () {};
    return;
  }

  function nowMs() {
    return window.__overlayNow ? window.__overlayNow() : performance.now();
  }

  var root = document.createElement("div");
  root.setAttribute("data-htmlgif-overlay", "1");
  root.style.cssText = "position:absolute;left:0;top:0;width:" + (window.innerWidth || 600) + "px;height:" + (window.innerHeight || 400) + "px;pointer-events:none;z-index:2147483647;";
  var host = document.body || document.documentElement;
  if (host === document.body) host.style.position = host.style.position || "relative";
  host.appendChild(root);

  /* 注意：html2canvas 对 transform / CSS opacity / box-shadow 的叠加渲染有裁剪缺陷，
     这里全部使用纯 left/top/width/height 定位 + rgba 颜色，确保被抓帧工具完整绘制。 */
  var cursorEl = document.createElement("div");
  cursorEl.style.cssText = "position:absolute;left:0;top:0;border-radius:50%;box-sizing:border-box;display:none;pointer-events:none;border:2px solid #ffffff;";
  root.appendChild(cursorEl);

  function rgba(hex, a) {
    var h = String(hex || "#ffd166").replace("#", "");
    if (h.length === 3) h = h.charAt(0) + h.charAt(0) + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2);
    var n = parseInt(h, 16) || 0;
    return "rgba(" + ((n >> 16) & 255) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + Math.max(0, Math.min(1, a)).toFixed(3) + ")";
  }

  var POOL = 12;
  var ripples = [];
  for (var i = 0; i < POOL; i++) {
    var d = document.createElement("div");
    d.style.cssText = "position:absolute;left:0;top:0;width:64px;height:64px;border-radius:50%;box-sizing:border-box;display:none;pointer-events:none;background:transparent;border:3px solid " + rgba(opts.clickColor, 0.9) + ";";
    root.appendChild(d);
    ripples.push(d);
  }

  var mx = Math.round(window.innerWidth / 2);
  var my = Math.round(window.innerHeight / 2);
  var seen = false;
  var clicks = [];

  function update() {
    var t = nowMs();
    if (opts.cursor && seen) {
      var sz = opts.cursorSize || 30;
      cursorEl.style.display = "block";
      cursorEl.style.width = sz + "px";
      cursorEl.style.height = sz + "px";
      cursorEl.style.left = (mx - sz / 2).toFixed(1) + "px";
      cursorEl.style.top = (my - sz / 2).toFixed(1) + "px";
      cursorEl.style.backgroundColor = opts.cursorColor || "#ff4d2e";
    } else {
      cursorEl.style.display = "none";
    }

    var keptClicks = [];
    for (var c = 0; c < clicks.length; c++) {
      if (t - clicks[c].t <= 650) keptClicks.push(clicks[c]);
    }
    clicks = keptClicks;

    var recent = clicks.slice(-POOL);
    for (var k = 0; k < POOL; k++) {
      var el = ripples[k];
      if (!opts.clickFx || k >= recent.length) {
        el.style.display = "none";
        continue;
      }
      var p = Math.max(0, Math.min(1, (t - recent[k].t) / 650));
      var ease = 1 - (1 - p) * (1 - p);
      var diam = (64 * (0.25 + 0.9 * ease)).toFixed(1);
      el.style.display = "block";
      el.style.width = diam + "px";
      el.style.height = diam + "px";
      el.style.left = (recent[k].x - diam / 2).toFixed(1) + "px";
      el.style.top = (recent[k].y - diam / 2).toFixed(1) + "px";
      el.style.borderColor = rgba(opts.clickColor || "#ffd166", 0.95 * (1 - p));
    }
  }

  function onMove(e) {
    mx = e.clientX;
    my = e.clientY;
    seen = true;
    update();
  }
  function onDown(e) {
    if (typeof e.clientX === "number") { mx = e.clientX; my = e.clientY; seen = true; }
    if (window.__overlayActive !== false) clicks.push({ x: mx, y: my, t: nowMs() });
    update();
  }

  window.__setOverlayPos = function (x, y) {
    mx = x;
    my = y;
    seen = true;
    update();
  };

  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("mousedown", onDown, true);
  window.addEventListener("touchstart", function (e) {
    if (e.touches && e.touches[0]) {
      onMove(e.touches[0]);
      onDown(e.touches[0]);
    }
  }, true);
  window.addEventListener("touchmove", function (e) {
    if (e.touches && e.touches[0]) onMove(e.touches[0]);
  }, true);

  window.__updateOverlay = update;
  update();
}

/* ── GIF 编码核心（可在 Worker 或主线程直接运行；仅引用下列自包含函数与入参） ──
   依赖同作用域内可见的 getEncodeFlags / applyBayerDither / buildFrameIndices。 */
async function encodeGifCore(job, api, report) {
  var gifenc = api.gifenc;
  var createSurface = api.createSurface;
  var flags = getEncodeFlags({ transparentBg: job.transparentBg, diff: job.diff });

  var totalFrames = job.frames.length;
  var capW = job.capW, capH = job.capH, outW = job.outW, outH = job.outH;
  var srcCtx = createSurface(capW, capH);
  var outCtx = createSurface(outW, outH);
  if (outCtx && "imageSmoothingQuality" in outCtx) outCtx.imageSmoothingQuality = "high";

  function getScaledRgba(idx) {
    var raw = job.frames[idx];
    srcCtx.putImageData(new ImageData(raw, capW, capH), 0, 0);
    outCtx.drawImage(srcCtx.canvas, 0, 0, outW, outH);
    return outCtx.getImageData(0, 0, outW, outH).data;
  }

  /* 从至多 16 帧均匀抽样生成全局调色板样本，避免对所有帧重复缩放取像素 */
  var sampleFrames = Math.min(16, totalFrames);
  var perSample = 4096;
  var sample = new Uint8ClampedArray(sampleFrames * perSample * 4);
  var write = 0;
  for (var s = 0; s < sampleFrames; s++) {
    var fi = sampleFrames === 1 ? 0 : Math.round((s * (totalFrames - 1)) / (sampleFrames - 1));
    var d = getScaledRgba(fi);
    var pxCount = d.length >>> 2;
    var step = Math.max(1, Math.floor(pxCount / perSample));
    for (var k = 0; k < perSample; k++) {
      var p = (k * step) % pxCount;
      var o = p * 4;
      if (d[o + 3] < 128) {
        sample[write++] = 0; sample[write++] = 0; sample[write++] = 0; sample[write++] = 255;
      } else {
        sample[write++] = d[o]; sample[write++] = d[o + 1]; sample[write++] = d[o + 2]; sample[write++] = 255;
      }
    }
  }

  await report(0.04, "分析调色板…");
  var paletteBase = gifenc.quantize(sample, flags.transparentIndexUsed ? job.colors - 1 : job.colors, {
    format: "rgb565",
  });
  var fullPalette = flags.transparentIndexUsed ? paletteBase.concat([[0, 0, 0, 0]]) : paletteBase;
  var transparentIndex = flags.transparentIndexUsed ? fullPalette.length - 1 : 0;

  var gif = gifenc.GIFEncoder();
  var prevData = null;

  for (var i = 0; i < totalFrames; i++) {
    var rgba = getScaledRgba(i);
    if (flags.transparentBg) {
      for (var j = 0; j < rgba.length; j += 4) {
        if (rgba[j + 3] < 128) { rgba[j] = 0; rgba[j + 1] = 0; rgba[j + 2] = 0; }
      }
    }
    var cleanCopy = flags.useDiff ? rgba.slice() : null;
    if (job.dither) applyBayerDither(rgba, outW, outH, job.colors, flags.transparentBg);

    var indices = buildFrameIndices({
      rgba: rgba,
      prevRgba: flags.useDiff ? prevData : null,
      applyPalette: gifenc.applyPalette,
      palette: paletteBase,
      format: "rgb565",
      transparentIndex: transparentIndex,
      transparentBg: flags.transparentBg,
      transparent: flags.transparent,
      useDiff: flags.useDiff,
      threshold: 16,
    });
    prevData = cleanCopy;

    gif.writeFrame(indices, outW, outH, {
      palette: i === 0 ? fullPalette : undefined,
      delay: job.delaysCs[i] * 10, // gifenc 的 delay 入参单位为毫秒，内部除以 10 写厘秒
      repeat: job.loop ? 0 : -1,
      transparent: flags.transparent,
      transparentIndex: transparentIndex,
      dispose: flags.dispose(i, totalFrames),
    });
    await report(0.06 + 0.94 * ((i + 1) / totalFrames), "编码帧 " + (i + 1) + " / " + totalFrames);
  }

  gif.finish();
  return gif.bytes();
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

/* ── 尺寸与选项预设 ───────────────────────────────────────── */

const PRESETS = [
  { w: 600, h: 400, label: "600 × 400" },
  { w: 480, h: 480, label: "480 × 480" },
  { w: 400, h: 640, label: "400 × 640" },
  { w: 800, h: 450, label: "800 × 450" },
  { w: 512, h: 512, label: "512 × 512" },
];
const FPS_OPTIONS = [2, 4, 6, 8, 10, 12, 15, 20, 24, 30, 50];
const MAX_TIMED_FRAMES = 900;
const MEMORY_BUDGET = 450 * 1024 * 1024;

const DEFAULT_SETTINGS = {
  w: 600, h: 400, duration: 3, fps: 20, maxDur: 60, manualStop: false, countdown: 0,
  mode: "exact", scale: 1, maxOut: 0, colors: 256, speed: 1,
  bg: "#0b0d10", transparent: false, loop: true,
  showCursor: false, cursorSize: 30, cursorColor: "#ff4d2e",
  clickFx: true, clickColor: "#ffd166",
  dither: false, diffOpt: true, afterAction: "preview",
  filename: "html-gif-{date}",
};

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
          <div class="gif__canvas" id="gifCanvas">
            <iframe id="gifFrame" title="预览" sandbox="allow-scripts allow-same-origin"></iframe>
            <div class="gif__frameoverlay" id="gifFrameOverlay" hidden>
              <canvas id="gifFrameOverlayCanvas"></canvas>
              <span class="gif__frameovertag" id="gifFrameOverlayTag"></span>
            </div>
            <div class="gif__countdown" id="gifCountdownOverlay" hidden>3</div>
          </div>
        </div>
        <div class="gif__stripwrap">
          <div class="gif__striphead">
            <span class="panel__hint">帧序列 <span class="muted">（点选预览 · Ctrl 多选 · Shift 连选）</span></span>
            <span class="panel__hint"><b id="gifFrameCount">0</b> 帧</span>
          </div>
          <div class="gif__striptools" id="gifStripToolbar">
            <button class="gif__stripbtn" id="gifDelSelected" type="button" disabled>删除选中</button>
            <button class="gif__stripbtn" id="gifThinFrames" type="button" disabled>每隔一帧删一帧</button>
            <button class="gif__stripbtn" id="gifRestoreFrames" type="button" disabled>恢复全部</button>
            <button class="gif__stripbtn" id="gifCloseFramePreview" type="button" disabled>返回实时预览</button>
          </div>
          <div class="gif__strip" id="gifStrip"><div class="gif__stripempty">录制后逐帧显示在这里，可点选删废帧后免重录重新生成</div></div>
        </div>
      </section>

      <!-- 设置 & 录制 -->
      <section class="panel panel--flush gif__panel gif__panel--ctrl">
        <div class="panel__head gif__head">
          <span class="panel__title">录制与 GIF 导出</span>
          <select class="select gif__examples" id="gifExamples" aria-label="示例">
            <option value="morph">示例 · 流体</option>
            <option value="bounce">示例 · 弹球</option>
            <option value="pulse">示例 · 脉冲</option>
            <option value="progress">示例 · 进度条</option>
            <option value="blank">示例 · 空白</option>
          </select>
        </div>
        <div class="gif__controls">
          <!-- 分组 1：录制源与时长 -->
          <div class="gif__group gif__group--source">
            <div class="gif__grouphead">录制源与时长</div>
            <div class="field">
              <span class="field__label">画面尺寸（排版视口）</span>
              <div class="chiprow" id="gifPresets">
                ${PRESETS.map((p) => `<button class="chip" type="button" data-w="${p.w}" data-h="${p.h}">${p.label}</button>`).join("")}
              </div>
              <div class="gif__row">
                <label class="field">宽 (px)<input class="input input--mono" type="number" id="gifW" min="16" max="2000" value="600" /></label>
                <label class="field">高 (px)<input class="input input--mono" type="number" id="gifH" min="16" max="2000" value="400" /></label>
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

            <div class="gif__row">
              <label class="field">目标时长 (s)
                <input class="input input--mono" type="number" id="gifDur" min="0.2" max="120" step="0.1" value="3" />
              </label>
              <label class="field">帧率 (fps)
                <select class="select" id="gifFps">
                  ${FPS_OPTIONS.map((f) => `<option value="${f}"${f === 20 ? " selected" : ""}>${f}</option>`).join("")}
                </select>
              </label>
            </div>

            <div class="gif__row">
              <label class="field">最长录制上限
                <select class="select" id="gifMaxDur">
                  <option value="15">15 秒</option>
                  <option value="30">30 秒</option>
                  <option value="60" selected>60 秒</option>
                  <option value="120">120 秒</option>
                </select>
              </label>
              <label class="field">开始倒计时
                <select class="select" id="gifCountdown">
                  <option value="0" selected>不倒计时</option>
                  <option value="3">3 秒（准备鼠标）</option>
                </select>
              </label>
            </div>
            <label class="switch"><input type="checkbox" id="gifManualStop" /><span class="switch__track"></span>手动停止（仅实时模式）</label>
          </div>

          <!-- 分组 2：输出画面与光标交互 -->
          <div class="gif__group gif__group--visual">
            <div class="gif__grouphead">输出画面与光标交互</div>
            <div class="gif__row">
              <label class="field">最大输出分辨率
                <select class="select" id="gifMaxOut">
                  <option value="0" selected>原始尺寸（随舞台）</option>
                  <option value="640">640 px（480p）</option>
                  <option value="1280">1280 px（720p）</option>
                  <option value="1920">1920 px（1080p）</option>
                </select>
              </label>
              <label class="field">抓帧超采样
                <select class="select" id="gifScale">
                  <option value="1" selected>1×（标准）</option>
                  <option value="2">2×（抗锯齿更佳）</option>
                </select>
              </label>
            </div>
            <p class="small muted gif__outhint" id="gifOutSizeHint">输出 GIF 尺寸：600 × 400 px</p>

            <div class="gif__colorline">
              <span class="field__label">背景色</span>
              <div class="gif__colorcontrols">
                <input class="color-input" id="gifBg" type="color" value="#0b0d10" aria-label="背景色" />
                <label class="switch"><input type="checkbox" id="gifTransparent" /><span class="switch__track"></span>透明背景</label>
              </div>
            </div>

            <div class="gif__divider"></div>

            <div class="gif__colorline">
              <label class="switch"><input type="checkbox" id="gifShowCursor" /><span class="switch__track"></span>光标圆点</label>
              <div class="gif__colorcontrols">
                <select class="select select--xs" id="gifCursorSize" aria-label="光标大小">
                  <option value="20">20px</option>
                  <option value="30" selected>30px</option>
                  <option value="40">40px</option>
                </select>
                <input class="color-input color-input--sm" id="gifCursorColor" type="color" value="#ff4d2e" aria-label="光标颜色" />
              </div>
            </div>
            <div class="gif__colorline">
              <label class="switch"><input type="checkbox" id="gifClickFx" checked /><span class="switch__track"></span>点击波纹</label>
              <div class="gif__colorcontrols">
                <input class="color-input color-input--sm" id="gifClickColor" type="color" value="#ffd166" aria-label="波纹颜色" />
              </div>
            </div>
            <p class="small muted">实时录制时可在左侧预览舞台内移动鼠标、点击交互，光标与点击反馈会一并录入 GIF。</p>
          </div>

          <!-- 分组 3：GIF 编码与导出 -->
          <div class="gif__group gif__group--export">
            <div class="gif__grouphead">GIF 编码与导出</div>
            <div class="gif__row">
              <label class="field">颜色数
                <select class="select" id="gifColors">
                  <option value="32">32 色</option>
                  <option value="64">64 色</option>
                  <option value="128">128 色</option>
                  <option value="256" selected>256 色</option>
                </select>
              </label>
              <label class="field">播放速度
                <select class="select" id="gifSpeed">
                  <option value="0.25">0.25×（慢放）</option>
                  <option value="0.5">0.5×</option>
                  <option value="0.75">0.75×</option>
                  <option value="1" selected>1×（原速）</option>
                  <option value="1.5">1.5×</option>
                  <option value="2">2×</option>
                  <option value="4">4×（延时）</option>
                </select>
              </label>
            </div>
            <div class="gif__switchrow">
              <label class="switch" title="有序抖动可减轻渐变色带"><input type="checkbox" id="gifDither" /><span class="switch__track"></span>抖动去色带</label>
              <label class="switch" title="未变化像素用透明索引跳过绘制，大幅减小体积"><input type="checkbox" id="gifDiffOpt" checked /><span class="switch__track"></span>压缩优化</label>
              <label class="switch"><input type="checkbox" id="gifLoop" checked /><span class="switch__track"></span>循环播放</label>
            </div>
            <p class="small muted">改上方导出参数或删帧后点「重新生成 GIF」即可免重录生效；透明背景自动逐帧清底以保证无残影。</p>

            <div class="gif__divider"></div>

            <label class="field">完成后动作
              <select class="select" id="gifAfterAction">
                <option value="preview" selected>预览结果</option>
                <option value="download">自动下载 GIF</option>
              </select>
            </label>
            <label class="field">文件名模板
              <input class="input input--mono" type="text" id="gifFilename" value="html-gif-{date}" maxlength="80" />
            </label>
            <p class="small muted">支持占位符 <code>{date}</code>、<code>{time}</code>、<code>{datetime}</code></p>
          </div>

          <!-- 底部操作与进度 -->
          <div class="gif__actions">
            <div class="gif__btnbar">
              <button class="gif__rec" id="gifRecord" type="button">
                <span class="gif__recdot"></span>
                <span class="gif__reclabel">开始录制 GIF</span>
                <span class="gif__recmeta" id="gifRecMeta">3s · 20fps · 60 帧</span>
              </button>
              <button class="btn btn--primary gif__stopbtn" id="gifStopBtn" type="button" hidden>⏹ 停止并生成</button>
              <button class="btn btn--ghost" id="gifCancelBtn" type="button" hidden>取消</button>
              <button class="btn btn--ghost gif__regenbtn" id="gifRegenBtn" type="button" disabled title="使用已抓取的帧重新编码，无需重新录制">↻ 重新生成 GIF</button>
            </div>
            <div class="gif__progress" id="gifProgress"><div class="gif__progressbar" id="gifProgressBar"></div></div>
            <p class="gif__proglabel" id="gifProgressLabel" role="status" aria-live="polite"></p>

            <div class="gif__result" id="gifResult" hidden>
              <div class="gif__resulthead">
                <span>录制结果</span>
                <span id="gifResultSize" class="muted"></span>
              </div>
              <div class="gif__preview"><img id="gifResultImg" alt="录制的 GIF 预览" /></div>
              <div class="gif__resultactions">
                <a class="btn btn--primary btn--sm" id="gifDownload" download>⬇ 下载 GIF</a>
                <button class="btn btn--ghost btn--sm" id="gifRerun" type="button">返回实时预览</button>
              </div>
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
    delSelected: $("#gifDelSelected"),
    thinFrames: $("#gifThinFrames"),
    restoreFrames: $("#gifRestoreFrames"),
    closeFramePreview: $("#gifCloseFramePreview"),
    frameOverlay: $("#gifFrameOverlay"),
    frameOverlayCanvas: $("#gifFrameOverlayCanvas"),
    frameOverlayTag: $("#gifFrameOverlayTag"),
    countdownOverlay: $("#gifCountdownOverlay"),
    progress: $("#gifProgress"),
    progressBar: $("#gifProgressBar"),
    progressLabel: $("#gifProgressLabel"),
    recordBtn: $("#gifRecord"),
    recLabel: $("#gifRecord .gif__reclabel"),
    recMeta: $("#gifRecMeta"),
    stopBtn: $("#gifStopBtn"),
    cancelBtn: $("#gifCancelBtn"),
    regenBtn: $("#gifRegenBtn"),
    presets: $("#gifPresets"),
    mode: $("#gifMode"),
    modeHint: $("#gifModeHint"),
    outSizeHint: $("#gifOutSizeHint"),
    manualStop: $("#gifManualStop"),
    dur: $("#gifDur"),
    maxDur: $("#gifMaxDur"),
    result: $("#gifResult"),
    resultImg: $("#gifResultImg"),
    resultSize: $("#gifResultSize"),
    download: $("#gifDownload"),
    rerun: $("#gifRerun"),
  };

  const state = Object.assign({}, DEFAULT_SETTINGS);
  let activeRun = null;
  let cached = null;
  let resultUrl = null;
  let activeTab = "html";
  let renderTimer = 0;
  let reencodeTimer = 0;
  let exportDirty = false;
  let disposed = false;
  let lastAnchorPos = null;

  /* ── 持久化设置 ───────────────────────────────────────── */

  function saveSettings() {
    try {
      const s = Object.assign({}, state);
      localStorage.setItem("htmlgif.settings.v1", JSON.stringify(s));
    } catch (e) { /* noop */ }
  }

  function restoreSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem("htmlgif.settings.v1") || "null");
      if (!saved || typeof saved !== "object") return;
      Object.assign(state, DEFAULT_SETTINGS, saved);
    } catch (e) { /* noop */ }
  }

  function writeSettingsToInputs() {
    $("#gifW").value = state.w;
    $("#gifH").value = state.h;
    els.dur.value = state.duration;
    $("#gifFps").value = FPS_OPTIONS.includes(+state.fps) ? state.fps : 20;
    state.fps = +$("#gifFps").value;
    $("#gifMaxDur").value = state.maxDur;
    els.manualStop.checked = !!state.manualStop;
    $("#gifCountdown").value = String(state.countdown);
    els.mode.querySelectorAll(".gif__segbtn").forEach((b) => b.classList.toggle("is-active", b.dataset.mode === state.mode));
    $("#gifScale").value = String(state.scale);
    $("#gifMaxOut").value = String(state.maxOut);
    $("#gifColors").value = String(state.colors);
    $("#gifSpeed").value = String(state.speed);
    $("#gifBg").value = state.bg;
    $("#gifTransparent").checked = !!state.transparent;
    $("#gifLoop").checked = !!state.loop;
    $("#gifShowCursor").checked = !!state.showCursor;
    $("#gifCursorSize").value = String(state.cursorSize);
    $("#gifCursorColor").value = state.cursorColor;
    $("#gifClickFx").checked = !!state.clickFx;
    $("#gifClickColor").value = state.clickColor;
    $("#gifDither").checked = !!state.dither;
    $("#gifDiffOpt").checked = !!state.diffOpt;
    $("#gifAfterAction").value = state.afterAction;
    $("#gifFilename").value = state.filename;
    els.modeHint.textContent =
      state.mode === "exact"
        ? "冻结 CSS 与 JS 时钟，逐帧推进——无漂移，适合动效。"
        : "按真实时间戳抓帧并计时——适合鼠标交互与复杂动画。";
    syncModeUi();
  }

  /* ── 文档构建 / 预览 ──────────────────────────────────── */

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

  function overlayOptsFromState() {
    return {
      cursor: !!state.showCursor,
      cursorSize: state.cursorSize,
      cursorColor: state.cursorColor,
      clickFx: !!state.clickFx,
      clickColor: state.clickColor,
    };
  }

  let renderTokenSeq = 0;

  function buildDoc(exact, renderToken, forRecording = false) {
    const js = els.editors.js.value.replace(/<\/script>/gi, "<\\/script>");
    const harness = exact ? "(" + harnessRuntime.toString() + ")();" : "";
    const overlay = "window.__overlayActive=" + (forRecording ? "false" : "true") + ";window.__overlayOpts=" + JSON.stringify(overlayOptsFromState()) + ";(" + overlayRuntime.toString() + ")();";
    const bgRule = state.transparent ? "background:transparent;" : "background:" + state.bg + ";";
    return `<!doctype html><html><head><meta charset="utf-8">${GL_SHIM}<style>
html,body{margin:0;padding:0;width:${state.w}px;height:${state.h}px;overflow:hidden;${bgRule}}
*,*::before,*::after{box-sizing:border-box;}
${els.editors.css.value}
</style></head><body>
${els.editors.html.value}
<script>
window.__renderToken=${renderToken || 0};
window.__errors=[];
window.addEventListener('error',function(e){window.__errors.push(String(e&&e.message||e));});
${harness}
${overlay}
try{
${js}
}catch(e){window.__errors.push(String(e&&e.message||e));}
<\/script></body></html>`;
  }

  /* 通过注入 window.__renderToken 校验当前文档身份，防止上一次 srcdoc 的 load 事件提前触发本次 Promise */
  function renderPreview(exact = false, forRecording = false) {
    const token = ++renderTokenSeq;
    const doc = buildDoc(exact, token, forRecording);
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearInterval(poll);
        clearTimeout(timeout);
        els.frame.removeEventListener("load", check);
        resolve(token);
      };
      const check = () => {
        if (done) return;
        try {
          const w = els.frame.contentWindow;
          // 若已被更新的渲染取代，直接结束旧 Promise（不改动舞台内容）
          if (token !== renderTokenSeq || (w && w.__renderToken === token)) finish();
        } catch (e) { /* 跨域过渡态忽略 */ }
      };
      const poll = setInterval(check, 20);
      const timeout = setTimeout(finish, 4000);
      els.frame.addEventListener("load", check);
      els.frame.srcdoc = doc;
      check();
    });
  }

  async function waitForAssets(win, doc, timeoutMs = 2200) {
    const jobs = [];
    try { if (doc.fonts && doc.fonts.ready) jobs.push(doc.fonts.ready.catch(() => {})); } catch (e) { /* noop */ }
    try {
      Array.from(doc.images || []).forEach((img) => {
        if (img.complete) return;
        jobs.push(new Promise((r) => {
          const done = () => r();
          img.addEventListener("load", done, { once: true });
          img.addEventListener("error", done, { once: true });
          setTimeout(done, timeoutMs);
        }));
      });
    } catch (e) { /* noop */ }
    if (!jobs.length) { await sleep(30); return; }
    await Promise.race([Promise.all(jobs), sleep(timeoutMs)]);
  }

  /* ── 舞台布局 ─────────────────────────────────────────── */

  function syncStageSize() {
    els.canvas.style.width = state.w + "px";
    els.canvas.style.height = state.h + "px";
    els.size.textContent = state.w + " × " + state.h;
    els.canvas.classList.toggle("checker", state.transparent);
    fitStage();
    updateRecMeta();
    syncOutHint();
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

  /* ── 状态 / 进度 / 按钮状态 ───────────────────────────── */

  const setStatus = (s, text) => { els.status.dataset.state = s; els.statusText.textContent = text; };

  function setProgress(frac, label) {
    els.progress.classList.add("is-on");
    els.progressBar.style.width = clamp(frac, 0, 1) * 100 + "%";
    if (label != null) els.progressLabel.textContent = label;
  }
  function resetProgress(keepLabel) {
    els.progress.classList.remove("is-on");
    els.progressBar.style.width = "0%";
    if (!keepLabel) els.progressLabel.textContent = "";
  }

  function expectedTimedFrames() {
    const raw = Math.max(1, Math.round(state.duration * state.fps));
    const maxAllowed = Math.min(MAX_TIMED_FRAMES, Math.round(state.maxDur * state.fps));
    return { raw, total: Math.min(raw, maxAllowed), capped: raw > maxAllowed };
  }

  function updateRecMeta() {
    const t = expectedTimedFrames();
    if (state.mode === "live" && state.manualStop) {
      els.recMeta.textContent = `手动停止 · ${state.fps}fps · 上限 ${state.maxDur}s`;
    } else {
      const base = state.mode === "live"
        ? `${state.duration}s · ${state.fps}fps（按实际耗时）`
        : `${state.duration}s · ${state.fps}fps · ${t.total} 帧`;
      els.recMeta.textContent = t.capped && !(state.mode === "live" && state.manualStop)
        ? `${base}（超上限截断）`
        : base;
    }
  }

  function syncOutHint() {
    const { outW, outH } = computeOutSize(state.w, state.h, state.maxOut);
    els.outSizeHint.textContent = `输出 GIF 尺寸：${outW} × ${outH} px（锁宽高比，只缩小不放大）`;
  }

  function syncModeUi() {
    const live = state.mode === "live";
    els.manualStop.disabled = !live;
    if (!live) {
      state.manualStop = false;
      els.manualStop.checked = false;
    }
    els.dur.disabled = live && els.manualStop.checked;
  }

  function syncRunUi() {
    const running = !!activeRun;
    const phase = activeRun ? activeRun.phase : "idle";
    els.recordBtn.disabled = running;
    els.recordBtn.classList.toggle("is-recording", running);
    els.recLabel.textContent = running ? (phase === "encode" ? "编码生成中…" : "录制进行中…") : "开始录制 GIF";
    els.stopBtn.hidden = !running;
    els.stopBtn.disabled = !running || phase !== "capture" || (activeRun && activeRun.stopRequested);
    els.stopBtn.textContent = activeRun && activeRun.stopRequested ? "正在收尾…" : "⏹ 停止并生成";
    els.cancelBtn.hidden = !running;
    els.cancelBtn.textContent = phase === "encode" ? "取消编码" : "取消录制";
    els.regenBtn.disabled = running || !cached || !cached.keptIndices.length;
    syncStripButtons();
  }

  function markExportDirty() {
    exportDirty = true;
    els.regenBtn.classList.toggle("is-dirty", !!cached && cached.keptIndices.length > 0);
    if (cached && !activeRun) els.regenBtn.textContent = "↻ 重新生成 GIF（有改动）";
  }

  function clearExportDirty() {
    exportDirty = false;
    els.regenBtn.classList.remove("is-dirty");
    els.regenBtn.textContent = "↻ 重新生成 GIF";
  }

  /* ── 帧序列与帧预览 ───────────────────────────────────── */

  function renderStrip() {
    if (!cached) return;
    const kept = cached.keptIndices;
    els.strip.innerHTML = "";
    if (!kept.length) {
      els.strip.innerHTML = '<div class="gif__stripempty">没有保留帧</div>';
    } else {
      const frag = document.createDocumentFragment();
      kept.forEach((idx, pos) => {
        const item = document.createElement("div");
        item.className = "gif__thumbitem" + (cached.selected.has(idx) ? " is-selected" : "");
        item.dataset.idx = String(idx);
        item.dataset.pos = String(pos);
        item.title = `第 ${idx + 1} 帧（点击预览，Ctrl/Shift 多选）`;
        const num = document.createElement("span");
        num.className = "gif__thumbnum";
        num.textContent = String(idx + 1);
        item.appendChild(num);
        item.appendChild(cached.thumbs[idx]);
        frag.appendChild(item);
      });
      els.strip.appendChild(frag);
    }
    els.frameCount.textContent = kept.length === cached.rawData.length
      ? String(kept.length)
      : `${kept.length}/${cached.rawData.length}`;
    syncStripButtons();
  }

  function syncStripButtons() {
    const running = !!activeRun;
    const has = !!cached && cached.keptIndices.length > 0;
    els.delSelected.disabled = running || !has || !cached.selected.size || cached.keptIndices.length <= 1;
    els.thinFrames.disabled = running || !has || cached.keptIndices.length < 2;
    els.restoreFrames.disabled = running || !has || cached.keptIndices.length === cached.rawData.length;
    els.closeFramePreview.disabled = els.frameOverlay.hidden;
  }

  function showFrameOverlay(origIdx) {
    if (!cached || !cached.rawData[origIdx]) return;
    const c = els.frameOverlayCanvas;
    c.width = cached.capW;
    c.height = cached.capH;
    const ctx = c.getContext("2d");
    ctx.putImageData(new ImageData(cached.rawData[origIdx], cached.capW, cached.capH), 0, 0);
    const pos = cached.keptIndices.indexOf(origIdx);
    els.frameOverlayTag.textContent = pos >= 0
      ? `原第 ${origIdx + 1} 帧（保留序第 ${pos + 1} 帧）`
      : `原第 ${origIdx + 1} 帧`;
    els.frameOverlay.hidden = false;
    syncStripButtons();
  }

  function closeFrameOverlay() {
    els.frameOverlay.hidden = true;
    syncStripButtons();
  }

  function onStripClick(e) {
    const item = e.target.closest(".gif__thumbitem");
    if (!item || !cached || activeRun) return;
    const idx = +item.dataset.idx;
    const pos = +item.dataset.pos;
    const kept = cached.keptIndices;

    if (e.shiftKey && lastAnchorPos != null) {
      const [a, b] = lastAnchorPos < pos ? [lastAnchorPos, pos] : [pos, lastAnchorPos];
      cached.selected = new Set(kept.slice(a, b + 1));
    } else if (e.ctrlKey || e.metaKey) {
      if (cached.selected.has(idx)) cached.selected.delete(idx);
      else cached.selected.add(idx);
      lastAnchorPos = pos;
    } else {
      cached.selected = new Set([idx]);
      lastAnchorPos = pos;
    }

    els.strip.querySelectorAll(".gif__thumbitem").forEach((el) => {
      el.classList.toggle("is-selected", cached.selected.has(+el.dataset.idx));
    });

    if (cached.selected.has(idx)) showFrameOverlay(idx);
    else if (!cached.selected.size) closeFrameOverlay();
    else showFrameOverlay(Array.from(cached.selected).pop());
    syncStripButtons();
  }

  function applyKeptChange(nextKept, note) {
    if (!cached) return;
    cached.keptIndices = nextKept;
    const keepSet = new Set(nextKept);
    cached.selected = new Set(Array.from(cached.selected).filter((i) => keepSet.has(i)));
    closeFrameOverlay();
    renderStrip();
    markExportDirty();
    if (note) {
      els.progressLabel.textContent = note;
    }
    scheduleReencode();
  }

  function scheduleReencode() {
    clearTimeout(reencodeTimer);
    if (!cached || !cached.keptIndices.length) return;
    reencodeTimer = setTimeout(() => {
      if (!activeRun && cached && cached.keptIndices.length) regenerateGif(false);
    }, 650);
  }

  /* ── 抓帧辅助 ─────────────────────────────────────────── */

  let scratchCanvas = null;
  let scratchCtx = null;
  let scratchW = 0, scratchH = 0;

  function grabAtScale(effScale) {
    return window.html2canvas(els.frame.contentDocument.documentElement, {
      width: state.w,
      height: state.h,
      scale: effScale,
      backgroundColor: state.transparent ? null : state.bg,
      logging: false,
      useCORS: true,
      windowWidth: state.w,
      windowHeight: state.h,
      scrollX: 0,
      scrollY: 0,
    });
  }

  function normalizeFrame(srcCanvas, capW, capH) {
    if (!scratchCanvas) scratchCanvas = document.createElement("canvas");
    if (scratchW !== capW || scratchH !== capH) {
      scratchW = capW;
      scratchH = capH;
      scratchCanvas.width = capW;
      scratchCanvas.height = capH;
    }
    if (!scratchCtx) scratchCtx = scratchCanvas.getContext("2d", { willReadFrequently: true });
    scratchCtx.clearRect(0, 0, capW, capH);
    scratchCtx.drawImage(srcCanvas, 0, 0, capW, capH);
    const pixels = scratchCtx.getImageData(0, 0, capW, capH).data.slice();

    const th = document.createElement("canvas");
    th.width = Math.max(1, Math.round((46 * capW) / capH));
    th.height = 46;
    th.getContext("2d").drawImage(srcCanvas, 0, 0, th.width, th.height);
    return { pixels, th };
  }

  /* ── 取消控制 ─────────────────────────────────────────── */

  function cancelActiveRun() {
    if (!activeRun) return;
    activeRun.cancelled = true;
    clearTimeout(reencodeTimer);
    if (activeRun.worker) {
      try { activeRun.worker.terminate(); } catch (e) { /* noop */ }
      activeRun.worker = null;
    }
    if (activeRun.rejectEncode) activeRun.rejectEncode(abortError());
    els.countdownOverlay.hidden = true;
  }

  /* ── 编码封装 ─────────────────────────────────────────── */

  let workerUrlCache = null;

  function getWorkerUrl() {
    if (workerUrlCache) return workerUrlCache;
    const gifencUrl = new URL("assets/vendor/gifenc.js", document.baseURI).href;
    const workerCode = `
try {
  self.window = self;
  importScripts(${JSON.stringify(gifencUrl)});
} catch (err) {
  self.postMessage({ type: 'fatal', message: String((err && err.message) || err) });
}
if (self.gifenc) {
  ${getEncodeFlags.toString()}
  ${applyBayerDither.toString()}
  ${buildFrameIndices.toString()}
  ${encodeGifCore.toString()}

  var createOffscreenSurface = function (w, h) {
    var c = new OffscreenCanvas(w, h);
    return c.getContext('2d', { willReadFrequently: true });
  };

  var offscreenOk = (typeof OffscreenCanvas !== 'undefined') && (typeof ImageData !== 'undefined');
  if (offscreenOk) {
    try {
      var probeCtx = new OffscreenCanvas(1, 1).getContext('2d');
      if (!probeCtx) offscreenOk = false;
    } catch (probeErr) {
      offscreenOk = false;
    }
  }

  if (offscreenOk) {
    self.onmessage = async function (e) {
      var msg = e.data;
      try {
        var job = Object.assign({}, msg);
        job.frames = msg.buffers.map(function (b) { return new Uint8ClampedArray(b); });
        delete job.buffers;
        var bytes = await encodeGifCore(job, { gifenc: self.gifenc, createSurface: createOffscreenSurface }, async function (frac, text) {
          self.postMessage({ type: 'progress', frac: frac, text: text });
        });
        var buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        self.postMessage({ type: 'done', buffer: buf }, [buf]);
      } catch (err) {
        self.postMessage({ type: 'error', message: String((err && err.message) || err) });
      }
    };
    self.postMessage({ type: 'ready' });
  } else {
    self.postMessage({ type: 'fatal', message: '当前环境不支持 OffscreenCanvas 2D' });
  }
} else {
  self.postMessage({ type: 'fatal', message: 'gifenc 未在 Worker 中注册' });
}
`;
    workerUrlCache = URL.createObjectURL(new Blob([workerCode], { type: "application/javascript" }));
    return workerUrlCache;
  }

  function encodeWithWorker(job, run, onProgress) {
    return new Promise((resolve, reject) => {
      let worker;
      try {
        worker = new Worker(getWorkerUrl());
      } catch (e) {
        reject(Object.assign(new Error("Worker 不可用"), { fallback: true }));
        return;
      }
      run.worker = worker;
      let ready = false;
      let settled = false;
      const transferList = job.buffers.slice();

      const finish = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(initTimer);
        try { worker.terminate(); } catch (e) { /* noop */ }
        if (run.worker === worker) run.worker = null;
        fn(val);
      };

      run.rejectEncode = (err) => finish(reject, err);

      const initTimer = setTimeout(() => {
        if (!ready) finish(reject, Object.assign(new Error("Worker 初始化超时"), { fallback: true }));
      }, 6000);

      worker.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === "ready") {
          ready = true;
          clearTimeout(initTimer);
          try {
            worker.postMessage(job, transferList);
          } catch (err) {
            finish(reject, Object.assign(err, { fallback: true }));
          }
        } else if (m.type === "progress") {
          onProgress(m.frac, m.text);
        } else if (m.type === "done") {
          finish(resolve, new Uint8Array(m.buffer));
        } else if (m.type === "fatal") {
          finish(reject, Object.assign(new Error(m.message || "Worker 初始化失败"), { fallback: true }));
        } else if (m.type === "error") {
          finish(reject, Object.assign(new Error(m.message || "Worker 编码失败"), { fallback: true }));
        }
      };
      worker.onerror = (ev) => {
        ev.preventDefault();
        finish(reject, Object.assign(new Error(ev.message || "Worker 运行错误"), { fallback: !ready }));
      };
      worker.onmessageerror = () => {
        finish(reject, Object.assign(new Error("Worker 消息解码失败"), { fallback: !ready }));
      };
    });
  }

  function mainThreadSurface(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c.getContext("2d", { willReadFrequently: true });
  }

  async function encodeFramesFromCache(run, onProgress) {
    const kept = cached.keptIndices.slice();
    const rawDurMs = buildKeptDurations(cached.slotMs, kept);
    const delaysCs = quantizeDelaysCs(rawDurMs.map((d) => d / state.speed), 2);
    const { outW, outH } = computeOutSize(cached.baseW, cached.baseH, state.maxOut);

    const jobMeta = {
      capW: cached.capW,
      capH: cached.capH,
      outW,
      outH,
      colors: state.colors,
      dither: state.dither,
      transparentBg: cached.transparentBg, // alpha 属性取决于抓帧时的设置
      diff: state.diffOpt && !cached.transparentBg,
      delaysCs,
      loop: state.loop,
    };

    // 优先在 Web Worker 中编码，主线程不卡顿且取消可立即 terminate
    const copies = kept.map((idx) => cached.rawData[idx].slice());
    const buffers = copies.map((c) => c.buffer);
    try {
      const bytes = await encodeWithWorker(
        Object.assign({}, jobMeta, { buffers }),
        run,
        onProgress
      );
      return { bytes, delaysCs, outW, outH, keptCount: kept.length, usedWorker: true };
    } catch (err) {
      if (!err || !err.fallback || run.cancelled || err.name === "AbortError") throw err;
    }

    // 回退：主线程分片编码（不拷贝原缓存数组，编码器内部只读）
    const job = Object.assign({}, jobMeta, { frames: kept.map((idx) => cached.rawData[idx]) });
    const bytes = await encodeGifCore(
      job,
      { gifenc: window.gifenc, createSurface: mainThreadSurface },
      async (frac, text) => {
        if (!isRunAlive(run)) throw abortError();
        onProgress(frac, text + "（兼容模式）");
        await raf();
      }
    );
    return { bytes, delaysCs, outW, outH, keptCount: kept.length, usedWorker: false };
  }

  const isRunAlive = (run) => !disposed && activeRun === run && !run.cancelled;

  function buildBlobUrl(bytes) {
    return URL.createObjectURL(new Blob([bytes], { type: "image/gif" }));
  }

  function showResult(bytes, info, autoDownload) {
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = buildBlobUrl(bytes);
    const blobSize = bytes.byteLength;
    els.resultImg.src = resultUrl;
    const totalSec = info.delaysCs.reduce((a, b) => a + b, 0) * 10 / 1000;
    els.resultSize.textContent = `${info.keptCount} 帧 · ${info.outW}×${info.outH} · ${totalSec.toFixed(2)}s · ${fmtBytes(blobSize)}`;
    els.download.href = resultUrl;
    els.download.setAttribute("download", formatGifFilename(state.filename));
    els.result.hidden = false;
    if (autoDownload) {
      setTimeout(() => { try { els.download.click(); } catch (e) { /* noop */ } }, 60);
    }
  }

  async function runEncodePhase(run, opts) {
    const { autoDownload = false } = opts;
    run.phase = "encode";
    syncRunUi();
    setStatus("encoding", "编码中");
    const res = await encodeFramesFromCache(run, (frac, text) => {
      setProgress(0.5 + 0.5 * frac, text);
    });
    if (!isRunAlive(run)) throw abortError();
    setProgress(1, `完成 · ${res.keptCount} 帧 · ${res.outW}×${res.outH} · ${fmtBytes(res.bytes.byteLength)}`);
    showResult(res.bytes, res, autoDownload);
    clearExportDirty();
    setStatus("done", "完成");
    return res;
  }

  /* ── 录制主流程 ───────────────────────────────────────── */

  async function record() {
    if (disposed) return;
    if (activeRun) {
      // 正在录制时再次触发（含 Ctrl+Enter）：等价于“停止并生成”
      requestStop();
      return;
    }
    clearTimeout(reencodeTimer);
    clearTimeout(renderTimer); // 取消录制前排队中的防抖预览渲染，防止覆盖录制文档
    readSettings();
    closeFrameOverlay();
    els.result.hidden = true;

    const run = { id: Symbol("run"), phase: "countdown", cancelled: false, stopRequested: false, worker: null, rejectEncode: null };
    activeRun = run;
    syncRunUi();
    clearStripForNewRun();
    setStatus("rendering", "准备中");
    resetProgress();

    const exact = state.mode === "exact";
    const assertAlive = () => { if (!isRunAlive(run)) throw abortError(); };
    let onCdMove = null;

    try {
      await loadLibs();
      assertAlive();

      /* 先渲染好录制文档并等待资源，再进入倒计时：倒计时结束后不重载 iframe，
         保证用户在倒计时内就位的光标位置与页面状态原样保留到抓帧中。 */
      setProgress(0.04, "渲染画面并等待资源…");
      await renderPreview(exact, true);
      assertAlive();
      const win = els.frame.contentWindow;
      const doc = els.frame.contentDocument;
      await waitForAssets(win, doc, 2200);
      assertAlive();
      const scriptErrs = (win.__errors && win.__errors.length) ? String(win.__errors[0]) : "";
      if (scriptErrs) console.warn("预览页面脚本存在报错：", win.__errors);

      /* 倒计时（遮罩拦截点击穿透到页面，同时把指针移动转发给光标覆盖层以便就位） */
      if (state.countdown > 0) {
        els.countdownOverlay.hidden = false;
        onCdMove = (e) => {
          try {
            const r = els.frame.getBoundingClientRect();
            if (!r.width || !r.height) return;
            const ix = ((e.clientX - r.left) * state.w) / r.width;
            const iy = ((e.clientY - r.top) * state.h) / r.height;
            if (win.__setOverlayPos) win.__setOverlayPos(ix, iy);
          } catch (err) { /* noop */ }
        };
        els.countdownOverlay.addEventListener("pointermove", onCdMove);
        const end = performance.now() + state.countdown * 1000;
        while (performance.now() < end) {
          assertAlive();
          const remain = Math.max(1, Math.ceil((end - performance.now()) / 1000));
          els.countdownOverlay.textContent = String(remain);
          setProgress(0.02 * (1 - (end - performance.now()) / (state.countdown * 1000)), `倒计时 ${remain}…可移动鼠标就位，按 Esc 取消`);
          await sleep(60);
        }
        els.countdownOverlay.removeEventListener("pointermove", onCdMove);
        onCdMove = null;
        els.countdownOverlay.hidden = true;
      }

      assertAlive();
      // 正式开录，启用点击波纹记录并刷新一次光标位置
      win.__overlayActive = true;
      if (win.__updateOverlay) {
        try { win.__updateOverlay(); } catch (e) { /* noop */ }
      }

      const liveManual = !exact && state.manualStop;
      const tEst = expectedTimedFrames();
      const estFrames = liveManual ? Math.max(1, Math.round(state.maxDur * state.fps)) : tEst.total;
      const effScale = effectiveCaptureScale(state.w, state.h, state.scale, estFrames, MEMORY_BUDGET);
      const capW = Math.max(1, Math.round(state.w * effScale));
      const capH = Math.max(1, Math.round(state.h * effScale));

      run.phase = "capture";
      setStatus("capturing", "录制中");
      syncRunUi();

      const rawData = [];
      const thumbs = [];
      const timestamps = [];

      if (exact) {
        const total = tEst.total;
        const step = 1000 / state.fps;
        let cappedNote = tEst.capped ? `（受帧数/时长上限约束，录制 ${(total / state.fps).toFixed(2)}s）` : "";
        if (effScale < state.scale) cappedNote += ` · 内存保护超采样调至 ${effScale}×`;
        for (let i = 0; i < total; i++) {
          assertAlive();
          if (run.stopRequested) break;
          const t = i * step;
          if (doc.getAnimations) {
            for (const a of doc.getAnimations()) {
              try { a.pause(); a.currentTime = t; } catch (e) { /* noop */ }
            }
          }
          if (win.__frameStep) win.__frameStep(t);
          await sleep(0);
          assertAlive();
          const srcCanvas = await grabAtScale(effScale);
          assertAlive();
          const { pixels, th } = normalizeFrame(srcCanvas, capW, capH);
          rawData.push(pixels);
          thumbs.push(th);
          setProgress(0.05 + 0.45 * ((i + 1) / total), `抓取帧 ${i + 1} / ${total}（虚拟 ${(t / 1000).toFixed(2)}s）${cappedNote}`);
        }
      } else {
        const interval = 1000 / state.fps;
        const t0 = performance.now();
        let i = 0;
        while (isRunAlive(run) && !run.stopRequested) {
          const elapsed = performance.now() - t0;
          if (shouldStopLiveCapture({
            manualStop: liveManual,
            frameCount: rawData.length,
            elapsedMs: elapsed,
            targetFrames: Math.min(MAX_TIMED_FRAMES, tEst.total),
            maxDurMs: state.maxDur * 1000,
          })) {
            const msg = elapsed >= state.maxDur * 1000
              ? `已达最长录制上限（${state.maxDur}s），正在生成…`
              : "已完成计划帧数，正在生成…";
            setProgress(0.5, msg);
            break;
          }

          if (win.__updateOverlay) {
            try { win.__updateOverlay(); } catch (e) { /* noop */ }
          }
          timestamps.push(performance.now());
          const srcCanvas = await grabAtScale(effScale);
          assertAlive();
          const { pixels, th } = normalizeFrame(srcCanvas, capW, capH);
          rawData.push(pixels);
          thumbs.push(th);
          i++;

          const realElapsed = (performance.now() - t0) / 1000;
          const frac = liveManual ? Math.min(0.98, realElapsed / state.maxDur) : Math.min(0.98, i / Math.max(1, tEst.total));
          setProgress(0.05 + 0.45 * frac, `已抓 ${i} 帧 · 已录 ${realElapsed.toFixed(1)}s · 点「停止并生成」结束`);

          if (!run.stopRequested) {
            const nextAt = t0 + i * interval;
            const wait = Math.max(0, nextAt - performance.now());
            if (wait > 0) {
              const ok = await sleepCancelable(wait, run);
              if (!ok) break;
            } else {
              await sleep(0);
            }
          }
        }
      }

      assertAlive();

      if (!rawData.length) {
        setStatus("idle", "帧数不足");
        els.progressLabel.textContent = "未抓取到有效帧，请重试。";
        return;
      }

      cached = {
        capW,
        capH,
        baseW: state.w,
        baseH: state.h,
        transparentBg: state.transparent,
        rawData,
        thumbs,
        slotMs: computeSlotDurations(rawData.length, exact ? "exact" : "live", state.fps, timestamps),
        keptIndices: rawData.map((_, i) => i),
        selected: new Set(),
      };
      lastAnchorPos = null;
      renderStrip();
      clearExportDirty();
      els.regenBtn.disabled = false;

      await runEncodePhase(run, { autoDownload: state.afterAction === "download" });
      if (scriptErrs) {
        els.progressLabel.textContent += ` · 注意：页面脚本有报错（${scriptErrs.slice(0, 50)}）`;
        setStatus("done", "完成·脚本有报错");
      }
    } catch (err) {
      if (activeRun === run && !disposed) {
        if (err && (err.name === "AbortError" || run.cancelled)) {
          setStatus("idle", "已取消");
          resetProgress(true);
          els.progressLabel.textContent = "已取消，未生成文件。";
        } else {
          console.error(err);
          setStatus("idle", "出错");
          els.progress.classList.add("is-on");
          els.progressLabel.textContent = "出错：" + ((err && err.message) || err);
        }
      }
    } finally {
      if (onCdMove) els.countdownOverlay.removeEventListener("pointermove", onCdMove);
      els.countdownOverlay.hidden = true;
      if (activeRun === run) {
        activeRun = null;
        syncRunUi();
        if (!disposed) renderPreview(false);
      }
    }
  }

  function requestStop() {
    if (!activeRun) return;
    if (activeRun.phase === "capture" && !activeRun.stopRequested) {
      activeRun.stopRequested = true;
      syncRunUi();
      els.progressLabel.textContent = "正在完成当前帧并准备生成…";
    }
  }

  function regenerateGif(autoDownload) {
    if (disposed || activeRun || !cached || !cached.keptIndices.length) return;
    clearTimeout(reencodeTimer);
    const run = { id: Symbol("regen"), phase: "encode", cancelled: false, stopRequested: false, worker: null, rejectEncode: null };
    activeRun = run;
    syncRunUi();
    setProgress(0.5, "重新编码中（免重录）…");

    runEncodePhase(run, { autoDownload: !!autoDownload })
      .then(() => {
        if (activeRun === run && !run.cancelled) {
          setStatus("done", "完成");
          activeRun = null;
          syncRunUi();
        }
      })
      .catch((err) => {
        if (activeRun !== run) return;
        activeRun = null;
        syncRunUi();
        if (err && err.name === "AbortError") {
          setStatus("idle", "已取消");
          resetProgress(true);
          els.progressLabel.textContent = "已取消编码（缓存帧已保留，可再次点「重新生成 GIF」）。";
        } else {
          console.error(err);
          setStatus("idle", "出错");
          els.progressLabel.textContent = "重新生成出错：" + ((err && err.message) || err);
        }
      });
  }

  function clearStripForNewRun() {
    els.strip.innerHTML = '<div class="gif__stripempty">录制中，逐帧生成后将显示在这里…</div>';
    els.frameCount.textContent = "0";
    els.delSelected.disabled = true;
    els.thinFrames.disabled = true;
    els.restoreFrames.disabled = true;
  }

  /* ── 编辑器（沿用原有交互） ───────────────────────────── */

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
    if (activeRun || disposed) return; // 录制中不自动重刷 iframe，避免打断抓帧
    clearTimeout(renderTimer);
    renderTimer = setTimeout(async () => {
      if (activeRun || disposed) return; // 定时器到期时再检查一次，防开始录制前的旧任务覆盖录制 iframe
      const mySeq = renderTokenSeq + 1;
      setStatus("rendering", "渲染中");
      await renderPreview(false);
      if (mySeq === renderTokenSeq && !activeRun && !disposed) setStatus("idle", "就绪");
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
    state.duration = clamp(parseFloat(els.dur.value) || 3, 0.2, 120);
    state.fps = clamp(parseInt($("#gifFps").value, 10) || 20, 1, 60);
    state.maxDur = clamp(parseInt(els.maxDur.value, 10) || 60, 5, 600);
    state.manualStop = els.manualStop.checked && state.mode === "live";
    state.countdown = parseInt($("#gifCountdown").value, 10) || 0;
    state.scale = parseFloat($("#gifScale").value) || 1;
    state.maxOut = parseInt($("#gifMaxOut").value, 10) || 0;
    state.colors = parseInt($("#gifColors").value, 10) || 256;
    state.speed = parseFloat($("#gifSpeed").value) || 1;
    state.bg = $("#gifBg").value;
    state.transparent = $("#gifTransparent").checked;
    state.loop = $("#gifLoop").checked;
    state.showCursor = $("#gifShowCursor").checked;
    state.cursorSize = parseInt($("#gifCursorSize").value, 10) || 30;
    state.cursorColor = $("#gifCursorColor").value;
    state.clickFx = $("#gifClickFx").checked;
    state.clickColor = $("#gifClickColor").value;
    state.dither = $("#gifDither").checked;
    state.diffOpt = $("#gifDiffOpt").checked;
    state.afterAction = $("#gifAfterAction").value || "preview";
    state.filename = $("#gifFilename").value || DEFAULT_SETTINGS.filename;

    syncModeUi();
    syncOutHint();
    updateRecMeta();
    saveSettings();

    if (state.diffOpt && state.transparent) {
      $("#gifDiffOpt").title = "透明背景为保证无残影，自动采用逐帧清底（dispose:2）";
    }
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

  $("#gifW").addEventListener("input", () => {
    readSettings();
    syncStageSize();
    scheduleRender();
  });
  $("#gifH").addEventListener("input", () => {
    readSettings();
    syncStageSize();
    scheduleRender();
  });
  els.dur.addEventListener("input", readSettings);
  $("#gifFps").addEventListener("change", readSettings);
  $("#gifMaxDur").addEventListener("change", readSettings);
  els.manualStop.addEventListener("change", readSettings);
  $("#gifCountdown").addEventListener("change", readSettings);
  $("#gifScale").addEventListener("change", readSettings);

  // 以下仅影响编码输出的参数：标记“重新生成”可用即可，不自动触发也不重抓帧
  const bindExportOnly = (sel, evt = "change") => {
    $(sel).addEventListener(evt, () => { readSettings(); markExportDirty(); });
  };
  bindExportOnly("#gifMaxOut");
  bindExportOnly("#gifColors");
  bindExportOnly("#gifSpeed");
  bindExportOnly("#gifDither");
  bindExportOnly("#gifDiffOpt");
  bindExportOnly("#gifLoop");
  $("#gifAfterAction").addEventListener("change", readSettings);
  $("#gifFilename").addEventListener("input", () => {
    state.filename = $("#gifFilename").value;
    if (resultUrl) els.download.setAttribute("download", formatGifFilename(state.filename));
    saveSettings();
  });

  $("#gifBg").addEventListener("input", () => { readSettings(); syncStageSize(); scheduleRender(); markExportDirty(); });
  $("#gifTransparent").addEventListener("change", () => { readSettings(); syncStageSize(); scheduleRender(); markExportDirty(); });

  const bindOverlayOpt = (sel, evt = "change") => {
    $(sel).addEventListener(evt, () => {
      readSettings();
      try {
        if (els.frame.contentWindow && els.frame.contentWindow.__overlayOpts) {
          els.frame.contentWindow.__overlayOpts = overlayOptsFromState();
        }
      } catch (e) { /* noop */ }
      scheduleRender();
    });
  };
  bindOverlayOpt("#gifShowCursor");
  bindOverlayOpt("#gifCursorSize");
  bindOverlayOpt("#gifCursorColor", "input");
  bindOverlayOpt("#gifClickFx");
  bindOverlayOpt("#gifClickColor", "input");

  els.presets.addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    $("#gifW").value = chip.dataset.w;
    $("#gifH").value = chip.dataset.h;
    readSettings();
    syncStageSize();
    scheduleRender();
  });

  els.mode.addEventListener("click", (e) => {
    const seg = e.target.closest(".gif__segbtn");
    if (!seg) return;
    state.mode = seg.dataset.mode;
    els.mode.querySelectorAll(".gif__segbtn").forEach((s) => s.classList.toggle("is-active", s === seg));
    els.modeHint.textContent =
      state.mode === "exact"
        ? "冻结 CSS 与 JS 时钟，逐帧推进——无漂移，适合动效。"
        : "按真实时间戳抓帧并计时——适合鼠标交互与复杂动画。";
    readSettings();
    scheduleRender();
  });

  els.recordBtn.addEventListener("click", () => record());
  els.stopBtn.addEventListener("click", requestStop);
  els.cancelBtn.addEventListener("click", cancelActiveRun);
  els.regenBtn.addEventListener("click", () => { readSettings(); regenerateGif(state.afterAction === "download"); });

  els.delSelected.addEventListener("click", () => {
    if (!cached || !cached.selected.size) return;
    const next = cached.keptIndices.filter((i) => !cached.selected.has(i));
    if (!next.length) {
      els.progressLabel.textContent = "至少保留 1 帧，无法全部删除。";
      return;
    }
    applyKeptChange(next, `已删除 ${cached.keptIndices.length - next.length} 帧，正在免重录重新生成…`);
  });
  els.thinFrames.addEventListener("click", () => {
    if (!cached) return;
    const next = removeEveryOtherIndex(cached.keptIndices);
    applyKeptChange(next, "已执行每隔一帧抽一帧，正在免重录重新生成…");
  });
  els.restoreFrames.addEventListener("click", () => {
    if (!cached) return;
    cached.selected = new Set();
    applyKeptChange(cached.rawData.map((_, i) => i), "已恢复全部帧，正在免重录重新生成…");
  });
  els.closeFramePreview.addEventListener("click", closeFrameOverlay);
  els.strip.addEventListener("click", onStripClick);

  els.rerun.addEventListener("click", async () => {
    closeFrameOverlay();
    setStatus("rendering", "渲染中");
    await renderPreview(false);
    if (!activeRun) setStatus("idle", "就绪");
  });
  els.examples.addEventListener("change", () => loadExample(els.examples.value));

  const onKeydown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      if (activeRun) requestStop();
      else record();
    } else if (e.key === "Escape" && activeRun) {
      e.preventDefault();
      cancelActiveRun();
    }
  };
  document.addEventListener("keydown", onKeydown);

  const ro = new ResizeObserver(fitStage);
  ro.observe(els.viewport);

  /* ── 初始化 ───────────────────────────────────────────── */

  restoreSettings();
  writeSettingsToInputs();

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
  syncRunUi();
  renderPreview(false);
  loadLibs().catch(() => { /* 依赖在录制时会再次尝试 */ });

  /* ── 清理 ─────────────────────────────────────────────── */

  return function cleanup() {
    disposed = true;
    clearTimeout(renderTimer);
    clearTimeout(reencodeTimer);
    cancelActiveRun();
    activeRun = null;
    cached = null;
    document.removeEventListener("keydown", onKeydown);
    ro.disconnect();
    if (resultUrl) { URL.revokeObjectURL(resultUrl); resultUrl = null; }
    if (workerUrlCache) { URL.revokeObjectURL(workerUrlCache); workerUrlCache = null; }
  };
}
