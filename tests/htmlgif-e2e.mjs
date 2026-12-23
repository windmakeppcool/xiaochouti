#!/usr/bin/env node
/**
 * html2gif 浏览器端到端回归测试（零 npm 依赖）
 *
 * 依赖：Node 22+（全局 fetch / WebSocket）与本机 Chrome（或用环境变量 CHROME_PATH 指定路径）。
 * 运行：node tests/htmlgif-e2e.mjs
 *
 * 原理：内置临时无缓存静态 HTTP 服务器（显式 text/javascript MIME）托管项目根目录，
 * 以无头 Chrome + CDP（Runtime.evaluate / Input.dispatchMouseEvent）执行真实录制、取消、
 * Worker 回退与倒计时鼠标就位验证，解析产出的 GIF89a 二进制断言帧数、延时、dispose 与像素。
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const candidates = process.platform === "win32"
    ? [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Google\\Chrome\\Application\\chrome.exe") : "",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      ]
    : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
  for (const p of candidates) if (p && fs.existsSync(p)) return p;
  throw new Error("未找到 Chrome/Edge，请通过环境变量 CHROME_PATH 指定可执行文件路径");
}

async function launchChrome() {
  const exe = findChrome();
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "htmlgif-e2e-"));
  const proc = spawn(exe, [
    "--headless=new",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--window-size=1280,860",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "about:blank",
  ], { stdio: "ignore" });

  const portFile = path.join(profileDir, "DevToolsActivePort");
  let debugPort = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    if (fs.existsSync(portFile)) {
      const txt = fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/)[0];
      if (txt && Number(txt)) { debugPort = Number(txt); break; }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!debugPort) {
    proc.kill();
    throw new Error("Chrome 调试端口启动超时");
  }

  let wsUrl = null;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page && page.webSocketDebuggerUrl) wsUrl = page.webSocketDebuggerUrl;
    } catch { /* retry */ }
    if (!wsUrl) await new Promise((r) => setTimeout(r, 100));
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener("open", res, { once: true });
    ws.addEventListener("error", rej, { once: true });
  });

  let seq = 0;
  const pending = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      const ex = r.exceptionDetails.exception;
      throw new Error("页面执行出错: " + ((ex && (ex.description || ex.value)) || JSON.stringify(r.exceptionDetails)));
    }
    return r.result ? r.result.value : undefined;
  };

  const close = async () => {
    try { ws.close(); } catch { /* noop */ }
    try { proc.kill(); } catch { /* noop */ }
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* noop */ }
  };

  return { send, evalJs, close };
}

const results = [];
function assert(cond, msg) {
  if (!cond) throw new Error("断言失败: " + msg);
}

async function runCase(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, pass: true, ms: Date.now() - t0 });
    console.log(`✔ ${name} (${Date.now() - t0}ms)`);
    if (detail !== undefined) console.log("  ", JSON.stringify(detail));
  } catch (err) {
    results.push({ name, pass: false, error: err.message });
    console.error(`✖ ${name}\n   ${err.stack || err.message}`);
  }
}

let serverRef = null;
let chromeRef = null;
let exitCode = 0;

try {
  const { server, port } = await startStaticServer();
  serverRef = server;
  chromeRef = await launchChrome();
  const { send, evalJs } = chromeRef;

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `http://127.0.0.1:${port}/#/t/htmlgif` });

  // 注入测试辅助与通用工具
  const initExpr = `(async () => {
    for (let i = 0; i < 100 && !document.querySelector('#gifRecord'); i++) await new Promise(r => setTimeout(r, 100));
    if (!window.__test) {
      await new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = 'tests/browser-e2e-helpers.js';
        s.onload = res; s.onerror = () => rej(new Error('helpers load failed'));
        document.head.appendChild(s);
      });
    }
    localStorage.removeItem('htmlgif.code');
    localStorage.removeItem('htmlgif.settings.v1');
    window.__cdp = {
      async setCode(html, css, js = '') {
        const set = (sel, v) => { const el = document.querySelector(sel); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
        set('#gifHtml', html); set('#gifCss', css); set('#gifJs', js);
        await new Promise(r => setTimeout(r, 350));
      },
      async decodeFirstFramePixels(bytes) {
        const url = URL.createObjectURL(new Blob([bytes], { type: 'image/gif' }));
        const img = new Image();
        await new Promise((r, j) => { img.onload = r; img.onerror = j; img.src = url; });
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const data = Array.from(ctx.getImageData(0, 0, c.width, c.height).data);
        URL.revokeObjectURL(url);
        return { width: c.width, height: c.height, data };
      }
    };
    return { ready: !!document.querySelector('#gifRecord') };
  })()`;
  const init = await evalJs(initExpr);
  assert(init.ready, "工具未成功挂载");

  /* 用例 1：24fps / 30fps 无漂移 + 最大输出宽度缩放 + 倍速免重录 */
  await runCase("24/30fps 厘秒延时无漂移 + 输出缩放 + 倍速免重录", async () => {
    return evalJs(`(async () => {
      const T = window.__test, $ = (s) => document.querySelector(s);
      T.setEl('#gifExamples', 'morph');
      T.setEl('#gifW', 400); T.setEl('#gifH', 260);
      T.setEl('#gifDur', 1.0); T.setEl('#gifFps', 24);
      T.setEl('#gifMaxOut', 0); T.setEl('#gifSpeed', 1); T.setEl('#gifTransparent', false);
      T.setEl('#gifDiffOpt', true); T.setEl('#gifDither', false);
      if ($('#gifMode .is-active').dataset.mode !== 'exact') $('#gifMode [data-mode="exact"]').click();
      await T.sleep(300);
      const g24 = (await T.recordAndWait(90000)).info;
      const set24 = Array.from(new Set(g24.delays)).sort((a,b)=>a-b);

      // 2x 倍速免重录
      const oldHref = $('#gifDownload').href;
      T.setEl('#gifSpeed', 2);
      $('#gifRegenBtn').click();
      await T.waitFor(() => $('#gifDownload').href !== oldHref && $('#gifStatusText').textContent === '完成', 60000, '2x 重编码');
      const g2x = (await T.fetchCurrentGif()).info;
      T.setEl('#gifSpeed', 1);

      // 30fps + maxOut 640（舞台宽 800）
      T.setEl('#gifW', 800); T.setEl('#gifH', 450);
      T.setEl('#gifDur', 1.0); T.setEl('#gifFps', 30); T.setEl('#gifMaxOut', 640);
      const g30 = (await T.recordAndWait(120000)).info;
      T.setEl('#gifW', 400); T.setEl('#gifH', 260); T.setEl('#gifMaxOut', 0);

      const ok =
        g24.frameCount === 24 && Math.abs(g24.totalMs - 1000) <= 15 && set24.join(',') === '4,5' &&
        g2x.frameCount === 24 && Math.abs(g2x.totalMs - 500) <= 15 &&
        g30.frameCount === 30 && g30.width === 640 && g30.height === 360 && Math.abs(g30.totalMs - 1000) <= 10;
      return { ok, g24: { frames: g24.frameCount, totalMs: g24.totalMs, set24 }, g2xTotalMs: g2x.totalMs, g30: { frames: g30.frameCount, w: g30.width, h: g30.height, totalMs: g30.totalMs } };
    })()`).then((r) => { assert(r.ok, JSON.stringify(r)); return r; });
  });

  /* 用例 2：Important 1 — Worker 编码阶段抛错（如不支持 OffscreenCanvas）自动回退主线程 */
  await runCase("Worker 编码内抛错自动回退主线程完成编码", async () => {
    return evalJs(`(async () => {
      const T = window.__test, $ = (s) => document.querySelector(s);
      // 先确保有缓存帧（沿用上一用例缓存），模拟 Worker 在 ready 后执行任务时报错
      const OrigWorker = window.Worker;
      let sawFallbackText = false;
      const mo = new MutationObserver(() => { if ($('#gifProgressLabel').textContent.includes('兼容模式')) sawFallbackText = true; });
      mo.observe($('#gifProgressLabel'), { childList: true, characterData: true, subtree: true });
      window.Worker = class {
        constructor() { this.terminated = false; setTimeout(() => { if (!this.terminated && this.onmessage) this.onmessage({ data: { type: 'ready' } }); }, 10); }
        postMessage() {
          setTimeout(() => {
            if (!this.terminated && this.onmessage) this.onmessage({ data: { type: 'error', message: '当前环境不支持 OffscreenCanvas' } });
          }, 10);
        }
        terminate() { this.terminated = true; }
        addEventListener() {}
        removeEventListener() {}
      };
      const oldHref = $('#gifDownload').href;
      const expectedFrames = document.querySelectorAll('#gifStrip .gif__thumbitem').length;
      try {
        $('#gifRegenBtn').click();
        await T.waitFor(() => $('#gifDownload').href !== oldHref && $('#gifStatusText').textContent === '完成', 60000, '回退编码完成');
      } finally {
        window.Worker = OrigWorker;
        mo.disconnect();
      }
      const info = (await T.fetchCurrentGif()).info;
      return { frames: info.frameCount, expectedFrames, sawFallbackText, status: $('#gifStatusText').textContent };
    })()`).then((r) => {
      assert(r.frames === r.expectedFrames && r.frames > 0 && r.sawFallbackText && r.status === "完成", JSON.stringify(r));
      return r;
    });
  });

  /* 用例 3：Important 2 — 倒计时内真实鼠标移动就位，不重载 iframe 且光标进入 GIF 首帧 */
  await runCase("倒计时内真实鼠标就位保留到首帧（不重载 iframe）", async () => {
    // 写一个高对比深色场景（避免其他元素有品红色）
    await evalJs(`window.__cdp.setCode('<div class="pad"></div>', 'html,body{background:#111216 !important;}.pad{position:absolute;inset:0;}')`);
    await evalJs(`(() => {
      const $ = (s) => document.querySelector(s);
      $('#gifMode [data-mode="exact"]').click();
      const T = window.__test;
      T.setEl('#gifW', 400); T.setEl('#gifH', 260);
      T.setEl('#gifDur', 0.5); T.setEl('#gifFps', 10);
      T.setEl('#gifCountdown', 3);
      T.setEl('#gifShowCursor', true); T.setEl('#gifCursorSize', 40); T.setEl('#gifCursorColor', '#ff00ff');
      T.setEl('#gifClickFx', false); T.setEl('#gifDiffOpt', true);
      $('#gifViewport').scrollIntoView({ block: 'center' });
    })()`);
    await new Promise((r) => setTimeout(r, 450));

    // 开始录制并保存当前 iframe window 引用
    await evalJs(`(() => { window.__cdWinBefore = document.querySelector('#gifFrame').contentWindow; document.querySelector('#gifRecord').click(); })()`);
    await evalJs(`window.__test.waitFor(() => !document.querySelector('#gifCountdownOverlay').hidden, 8000, '倒计时遮罩可见')`);

    // 用真实 CDP 鼠标移动事件把鼠标移到舞台内目标位置（屏幕坐标）
    const pt = await evalJs(`(() => {
      const r = document.querySelector('#gifCanvas').getBoundingClientRect();
      return { x: r.left + r.width * 0.3, y: r.top + r.height * 0.4, cssW: r.width, cssH: r.height, rectLeft: r.left, rectTop: r.top };
    })()`);
    for (let k = 0; k < 6; k++) {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x - 12 + k * 2, y: pt.y, buttons: 0 });
      await new Promise((r) => setTimeout(r, 40));
    }
    await new Promise((r) => setTimeout(r, 150));
    const duringCd = await evalJs(`(() => {
      const doc = document.querySelector('#gifFrame').contentDocument;
      const dot = doc.querySelector('[data-htmlgif-overlay]').children[0];
      return {
        dotDisplay: dot.style.display, dotLeft: dot.style.left, dotTop: dot.style.top,
        overlayActive: doc.defaultView.__overlayActive,
        sameWindow: document.querySelector('#gifFrame').contentWindow === window.__cdWinBefore,
        cdCount: document.querySelector('#gifCountdownOverlay').textContent,
      };
    })()`);
    assert(duringCd.dotDisplay === "block" && duringCd.overlayActive === false && duringCd.sameWindow, "倒计时期间光标/状态异常: " + JSON.stringify(duringCd));

    // 等待录制与编码完成
    await evalJs(`window.__test.waitFor(() => document.querySelector('#gifStatusText').textContent === '完成' && !document.querySelector('#gifRecord').disabled, 90000, '倒计时录制完成')`);
    const after = await evalJs(`(async () => {
      const gif = await window.__test.fetchCurrentGif();
      const dec = await window.__cdp.decodeFirstFramePixels(gif.bytes);
      let magenta = 0, sx = 0, sy = 0;
      for (let i = 0; i < dec.data.length; i += 4) {
        if (dec.data[i] > 200 && dec.data[i + 2] > 200 && dec.data[i + 1] < 90) {
          magenta++;
          const p = i / 4;
          sx += p % dec.width;
          sy += Math.floor(p / dec.width);
        }
      }
      return {
        frames: gif.info.frameCount, magentaPixels: magenta,
        centerX: magenta ? +(sx / magenta).toFixed(1) : null,
        centerY: magenta ? +(sy / magenta).toFixed(1) : null,
        totalMs: gif.info.totalMs,
      };
    })()`);
    // 光标圆心应精确落在舞台 30% 宽、40% 高处（(120, 104)），且第 0 帧即带光标
    assert(after.frames === 5 && after.magentaPixels > 300, "首帧缺少就位光标: " + JSON.stringify(after));
    assert(Math.abs(after.centerX - 120) <= 4 && Math.abs(after.centerY - 104) <= 4, "光标中心位置偏移: " + JSON.stringify(after));
    return { duringCd, after };
  });

  /* 用例 4：随时停止并生成 + 录制中取消 */
  await runCase("随时停止并生成 & 录制中取消", async () => {
    await evalJs(`(async () => {
      const T = window.__test, $ = (s) => document.querySelector(s);
      T.setEl('#gifExamples', 'pulse');
      T.setEl('#gifW', 320); T.setEl('#gifH', 200);
      T.setEl('#gifDur', 3); T.setEl('#gifFps', 20);
      T.setEl('#gifShowCursor', false); T.setEl('#gifClickFx', false); T.setEl('#gifCountdown', 0);
      await T.sleep(350);
    })()`);
    const r1 = await evalJs(`(async () => {
      const T = window.__test, $ = (s) => document.querySelector(s);
      $('#gifRecord').click();
      await T.waitFor(() => { const m = $('#gifProgressLabel').textContent.match(/抓取帧 (\\d+)/); return m && +m[1] >= 5; }, 20000, '抓到5帧');
      $('#gifStopBtn').click();
      await T.waitFor(() => $('#gifStatusText').textContent === '完成' && !$('#gifRecord').disabled, 60000, '停止生成完成');
      const g = await T.fetchCurrentGif();
      return { frames: g.info.frameCount, totalMs: g.info.totalMs };
    })()`);
    assert(r1.frames >= 5 && r1.frames < 60 && Math.abs(r1.totalMs - r1.frames * 50) <= 20, "停止并生成结果异常: " + JSON.stringify(r1));

    const r2 = await evalJs(`(async () => {
      const T = window.__test, $ = (s) => document.querySelector(s);
      $('#gifRecord').click();
      await T.waitFor(() => $('#gifProgressLabel').textContent.includes('抓取帧'), 20000, '开抓');
      $('#gifCancelBtn').click();
      await T.waitFor(() => $('#gifStatusText').textContent === '已取消' && !$('#gifRecord').disabled, 5000, '取消恢复');
      await T.sleep(200);
      return { status: $('#gifStatusText').textContent, recEnabled: !$('#gifRecord').disabled, stopHidden: $('#gifStopBtn').hidden };
    })()`);
    assert(r2.status === "已取消" && r2.recEnabled && r2.stopHidden, "取消恢复异常: " + JSON.stringify(r2));
    return { stopEarly: r1, cancel: r2 };
  });

  /* 用例 5：帧间差分压缩与透明背景规则 + 手机端无横向溢出 */
  await runCase("帧间差分像素一致性、透明背景 alpha 与 375px 布局", async () => {
    await evalJs(`window.__cdp.setCode('<div class="box"></div>', 'html,body{background:#0b0d10;} .box{position:absolute;left:20px;top:60px;width:60px;height:60px;background:#ff3b1f;animation:mv 1s linear infinite;} @keyframes mv{0%{left:20px}100%{left:240px}}')`);
    const opaque = await evalJs(`(async () => {
      const T = window.__test, $ = (s) => document.querySelector(s);
      T.setEl('#gifTransparent', false); T.setEl('#gifDiffOpt', true); T.setEl('#gifDither', true);
      T.setEl('#gifW', 340); T.setEl('#gifH', 180); T.setEl('#gifDur', 1.0); T.setEl('#gifFps', 10);
      const g = await T.recordAndWait(60000);
      return { frames: g.info.frameCount, allDispose1: g.info.disposes.every(d => d === 1) };
    })()`);
    assert(opaque.frames === 10 && opaque.allDispose1, JSON.stringify(opaque));

    await evalJs(`window.__cdp.setCode('<div class="box"></div>', 'html,body{background:transparent !important;} .box{position:absolute;left:20px;top:60px;width:60px;height:60px;background:#ff3b1f;}')`);
    const alpha = await evalJs(`(async () => {
      const T = window.__test, $ = (s) => document.querySelector(s);
      T.setEl('#gifTransparent', true); T.setEl('#gifDiffOpt', true); T.setEl('#gifDither', false);
      T.setEl('#gifDur', 0.5); T.setEl('#gifFps', 10);
      const g = await T.recordAndWait(60000);
      const dec = await window.__cdp.decodeFirstFramePixels(g.bytes);
      return {
        frames: g.info.frameCount,
        allDispose2: g.info.disposes.every(d => d === 2),
        cornerA: dec.data[3],
      };
    })()`);
    assert(alpha.allDispose2 && alpha.cornerA === 0, JSON.stringify(alpha));

    await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
    await new Promise((r) => setTimeout(r, 300));
    const mob = await evalJs(`({ innerW: window.innerWidth, scrollW: document.documentElement.scrollWidth })`);
    assert(mob.scrollW <= mob.innerW + 1, "375px 出现横向溢出: " + JSON.stringify(mob));
    return { opaque, alpha, mobile: mob };
  });
} catch (err) {
  console.error("E2E 运行器异常：", err);
} finally {
  if (chromeRef) await chromeRef.close();
  if (serverRef) serverRef.close();
  if (results.some((r) => !r.pass)) exitCode = 1;
  console.log(`\n汇总：${results.filter((r) => r.pass).length}/${results.length} 个用例通过`);
  process.exit(exitCode);
}
