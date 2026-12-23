#!/usr/bin/env node
/**
 * 网页 GIF 录屏（screengif）零依赖浏览器端到端测试
 * 运行：node tests/screengif-e2e.mjs （Node 22+，本机 Chrome/Edge，可用 CHROME_PATH 指定）
 * 自带无缓存静态服务器与 CDP 客户端：
 *  - 用例 1 真实 getDisplayMedia（Chrome --use-fake-ui-for-media-stream + --auto-select-desktop-capture-source 自动授权）测「当前标签页」全链路；
 *  - 用例 2 已知图案 canvas.captureStream 模拟视频流 + 真实 CDP 鼠标拖拽选区，像素级验证选区裁切精确且选框遮罩未入镜；
 *  - 用例 3 Esc 选区取消 / 共享提前结束 / 切路由清理 / 375px 无横向溢出与深色模式。
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
};

function startStaticServer() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404); res.end("not found"); return;
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port })));
}

function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const c = process.platform === "win32"
    ? [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Google\\Chrome\\Application\\chrome.exe") : "",
        "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      ]
    : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  for (const p of c) if (p && fs.existsSync(p)) return p;
  throw new Error("未找到 Chrome，请设置 CHROME_PATH");
}

async function launchChrome() {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "sg-e2e-"));
  const proc = spawn(findChrome(), [
    "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-gpu",
    "--use-fake-ui-for-media-stream",
    "--auto-select-desktop-capture-source=screen",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    "--window-size=1280,860", "--remote-debugging-port=0", `--user-data-dir=${profileDir}`, "about:blank",
  ], { stdio: "ignore" });

  const pf = path.join(profileDir, "DevToolsActivePort");
  let debugPort = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 20000) {
    if (fs.existsSync(pf)) {
      const line = fs.readFileSync(pf, "utf8").trim().split(/\r?\n/)[0];
      if (line && Number(line)) { debugPort = Number(line); break; }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!debugPort) throw new Error("Chrome 调试端口超时");

  let wsUrl = null;
  for (let i = 0; i < 60 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      const p = list.find((t) => t.type === "page");
      if (p && p.webSocketDebuggerUrl) wsUrl = p.webSocketDebuggerUrl;
    } catch { /* retry */ }
    if (!wsUrl) await new Promise((r) => setTimeout(r, 100));
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });
  let seq = 0;
  const pending = new Map();
  const consoleErrors = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
    } else if (m.method === "Runtime.exceptionThrown") {
      consoleErrors.push(m.params.exceptionDetails?.exception?.description || "页面异常");
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error("页面执行错误: " + (r.exceptionDetails.exception?.description || JSON.stringify(r.exceptionDetails)));
    return r.result ? r.result.value : undefined;
  };
  const close = async () => {
    try { ws.close(); } catch { /* noop */ }
    try { proc.kill(); } catch { /* noop */ }
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch { /* noop */ }
  };
  return { send, evalJs, close, consoleErrors };
}

const results = [];
function assert(c, msg) { if (!c) throw new Error("断言失败: " + msg); }
async function runCase(name, fn) {
  const t0 = Date.now();
  try {
    const r = await fn();
    results.push({ name, pass: true });
    console.log(`✔ ${name} (${Date.now() - t0}ms)`);
    if (r !== undefined) console.log("  ", JSON.stringify(r));
  } catch (e) {
    results.push({ name, pass: false });
    console.error(`✖ ${name}\n   ${e.stack || e.message}`);
  }
}

const PARSE_GIF_FN = `
window.__parseGif = (bytes) => {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const sig = String.fromCharCode(u8[0],u8[1],u8[2],u8[3],u8[4],u8[5]);
  const w = u8[6] | (u8[7] << 8), h = u8[8] | (u8[9] << 8);
  let pos = 13;
  if (u8[10] & 0x80) pos += 3 * (1 << ((u8[10] & 7) + 1));
  const delays = [], disposes = [];
  let frames = 0, loop = null;
  while (pos < u8.length) {
    const b = u8[pos++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = u8[pos++];
      if (label === 0xf9) {
        const bs = u8[pos++];
        const pk = u8[pos];
        disposes.push((pk >> 2) & 7);
        delays.push(u8[pos+1] | (u8[pos+2] << 8));
        pos += bs; if (u8[pos] === 0) pos++;
      } else {
        if (label === 0xff) {
          let app = ''; const bs = u8[pos++];
          for (let i = 0; i < bs; i++) app += String.fromCharCode(u8[pos+i]);
          pos += bs;
          while (u8[pos] !== 0) {
            const l = u8[pos++];
            if (app === 'NETSCAPE2.0' && l === 3 && u8[pos] === 1) loop = u8[pos+1] | (u8[pos+2] << 8);
            pos += l;
          }
          pos++;
        } else { while (u8[pos] !== 0) { const l = u8[pos]; pos += 1 + l; } pos++; }
      }
    } else if (b === 0x2c) {
      pos += 8; const pk = u8[pos++];
      if (pk & 0x80) pos += 3 * (1 << ((pk & 7) + 1));
      pos++; while (u8[pos] !== 0) { const l = u8[pos]; pos += 1 + l; } pos++;
      frames++;
    } else throw new Error('bad block 0x' + b.toString(16));
  }
  return { sig, w, h, frames, delays, disposes, loop, totalMs: delays.reduce((a, b) => a + b, 0) * 10 };
};
window.__decodeFirstPixels = async (bytes) => {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/gif' }));
  const img = new Image();
  await new Promise((r, j) => { img.onload = r; img.onerror = j; img.src = url; });
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
  const d = Array.from(ctx.getImageData(0, 0, c.width, c.height).data);
  URL.revokeObjectURL(url);
  return { w: c.width, h: c.height, d };
};
window.__waitSgStatus = async (states, timeout = 30000) => {
  const set = Array.isArray(states) ? states : [states];
  const t0 = performance.now();
  while (performance.now() - t0 < timeout) {
    const st = document.querySelector('#sgStatus')?.dataset.state;
    if (set.includes(st) && !document.querySelector('#sgRecordTab').disabled) return st;
    await new Promise(r => setTimeout(r, 80));
  }
  throw new Error('等待状态超时 ' + states + ' 当前=' + document.querySelector('#sgStatus')?.dataset.state + ' msg=' + document.querySelector('#sgMsg')?.textContent);
};
'helpers ok'`;

let serverRef = null, chromeRef = null, exitCode = 0;
try {
  const { server, port } = await startStaticServer();
  serverRef = server;
  chromeRef = await launchChrome();
  const { send, evalJs } = chromeRef;

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `http://127.0.0.1:${port}/#/t/screengif` });
  await evalJs(`(async () => {
    for (let i = 0; i < 80 && !document.querySelector('#sgRecordTab'); i++) await new Promise(r => setTimeout(r, 100));
    ${PARSE_GIF_FN}
  })()`);
  await evalJs(`window.__waitSg = window.__waitSgStatus`);

  /* 用例 1：真实 getDisplayMedia 测「当前标签页」完整录制链路 */
  await runCase("真实 getDisplayMedia「当前标签页」录制出合法 GIF 并恢复标题", async () => {
    return evalJs(`(async () => {
      const origTitle = document.title;
      const setV = (sel, v) => { const el = document.querySelector(sel); el.value = String(v); el.dispatchEvent(new Event('change', { bubbles: true })); };
      setV('#sgDur', 5); setV('#sgFps', 15); setV('#sgMaxW', 480); setV('#sgCountdown', 0);
      document.querySelector('#sgRecordTab').click();
      // 录制中点提前停止：等进入 recording 约 1.5s 后按 Esc 停止并生成
      const t0 = performance.now();
      while (performance.now() - t0 < 15000 && document.querySelector('#sgStatus').dataset.state !== 'recording') await new Promise(r => setTimeout(r, 100));
      const gotRecording = document.querySelector('#sgStatus').dataset.state === 'recording';
      await new Promise(r => setTimeout(r, 1500));
      const titleDuring = document.title;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await window.__waitSgStatus('done', 30000);
      const href = document.querySelector('#sgDownload').href;
      const bytes = new Uint8Array(await (await fetch(href)).arrayBuffer());
      const g = window.__parseGif(bytes);
      return {
        gotRecording, titleDuring, titleRestored: document.title === origTitle,
        sig: g.sig, w: g.w, h: g.h, frames: g.frames, totalMs: g.totalMs,
        loop: g.loop, sizeKB: +(bytes.length / 1024).toFixed(1),
        meta: document.querySelector('#sgResultMeta').textContent,
        leftoverOverlay: !!document.querySelector('#sgRegionOverlay, #sgCountdownOverlay'),
        historyItems: document.querySelectorAll('#sgHistory .sg__hcard').length,
      };
    })()`).then((r) => {
      assert(r.gotRecording, "未进入 recording 状态: " + JSON.stringify(r));
      assert(r.sig === "GIF89a" && r.w === 480 && r.frames >= 8, "GIF 结构异常: " + JSON.stringify(r));
      assert(r.titleRestored && !r.leftoverOverlay, "标题或遮罩未恢复: " + JSON.stringify(r));
      assert(r.historyItems === 1 && r.meta.includes("Worker"), "结果/历史或 Worker 信息异常: " + JSON.stringify(r));
      return r;
    });
  });

  /* 用例 2：合成已知图案流 + 真实 CDP 鼠标拉框，像素级验证「选定区域」裁切准确且选框未入镜 */
  await runCase("「选定区域」真实拉框裁切精确、框线不入镜", async () => {
    // 注入一个 800×600 的合成共享流：全画面绿色 (0,180,60)，在特定位置画品红块
    // 视频像素坐标：品红块位于 x=200..280, y=120..200（80×80 的品红块）
    const setup = await evalJs(`(async () => {
      window.__origGetDisplay = navigator.mediaDevices.getDisplayMedia;
      window.__patCanvas = document.createElement('canvas');
      window.__patCanvas.width = 800; window.__patCanvas.height = 600;
      window.__patCtx = window.__patCanvas.getContext('2d');
      window.__drawPat = () => {
        const g = window.__patCtx;
        g.fillStyle = 'rgb(0,180,60)'; g.fillRect(0, 0, 800, 600);
        g.fillStyle = 'rgb(220,20,190)'; g.fillRect(200, 120, 80, 80); // 品红方块中心 (240,160)
      };
      window.__drawPat();
      const s = window.__patCanvas.captureStream(30);
      window.__patStream = s;
      window.__drawIv = setInterval(window.__drawPat, 100);
      navigator.mediaDevices.getDisplayMedia = async () => window.__patStream;
      const T = window.__testDummy;
      const setV = (sel, v) => { const el = document.querySelector(sel); el.value = String(v); el.dispatchEvent(new Event('change', { bubbles: true })); };
      setV('#sgDur', 5); setV('#sgFps', 15); setV('#sgMaxW', 0); setV('#sgCountdown', 0);
      document.querySelector('#sgRecordRegion').click();
      await new Promise(r => setTimeout(r, 300));
      return {
        overlayShown: !!document.querySelector('#sgRegionOverlay'),
        innerW: window.innerWidth, innerH: window.innerHeight,
        status: document.querySelector('#sgStatus').dataset.state,
      };
    })()`);
    assert(setup.overlayShown && setup.status === "selecting", "选区遮罩未出现: " + JSON.stringify(setup));

    // 计算页面上对应的视口拖拽矩形：视频 800×600 映射到视口 innerW×innerH。
    // 我们拖拽一个完整包裹品红块（视频 x:200..280,y:120..200）的选区：
    // 选区视频范围取 x:190..290, y:110..210（宽 100、高 100 视频像素），中心对准品红块中心 (240,160)。
    const rects = await evalJs(`(() => {
      const vw = window.innerWidth, vh = window.innerHeight;
      return {
        x0: 190 / 800 * vw, y0: 110 / 600 * vh,
        x1: 290 / 800 * vw, y1: 210 / 600 * vh,
      };
    })()`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: rects.x0, y: rects.y0, button: "left", buttons: 1, clickCount: 1 });
    for (let k = 1; k <= 6; k++) {
      const x = rects.x0 + (rects.x1 - rects.x0) * k / 6;
      const y = rects.y0 + (rects.y1 - rects.y0) * k / 6;
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
      await new Promise((r) => setTimeout(r, 25));
    }
    // 拖拽中截查选框尺寸标签存在且可见
    const midDrag = await evalJs(`({ boxDisplay: document.querySelector('#sgRegionBox')?.style.display, label: document.querySelector('#sgRegionSizeLabel')?.textContent })`);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rects.x1, y: rects.y1, button: "left", buttons: 0, clickCount: 1 });

    // 抓 1.2s 后触发浏览器共享结束（track.stop 不会触发 ended 事件，派发 ended 模拟浏览器停止共享更真实；这里用 stopAndEncode 等价路径：按 Escape）
    await new Promise((r) => setTimeout(r, 1200));
    await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await evalJs(`window.__waitSgStatus('done', 30000)`);

    const res = await evalJs(`(async () => {
      const href = document.querySelector('#sgDownload').href;
      const bytes = new Uint8Array(await (await fetch(href)).arrayBuffer());
      const g = window.__parseGif(bytes);
      const dec = await window.__decodeFirstPixels(bytes);
      let mag = 0, cyanBorder = 0, otherBg = 0;
      for (let i = 0; i < dec.d.length; i += 4) {
        const r = dec.d[i], gr = dec.d[i+1], b = dec.d[i+2];
        if (r > 170 && b > 140 && gr < 80) mag++;
        if (gr > 200 && b > 200 && r < 80) cyanBorder++;
      }
      return { g, decW: dec.w, decH: dec.h, magPixels: mag, cyanBorderPixels: cyanBorder, totalPx: dec.w * dec.h };
    })()`);
    // 清理模拟流与覆盖
    await evalJs(`(() => {
      clearInterval(window.__drawIv);
      navigator.mediaDevices.getDisplayMedia = window.__origGetDisplay;
      window.__patStream.getTracks().forEach(t => t.stop());
    })()`);

    assert(res.g.w >= 98 && res.g.w <= 102 && res.g.h >= 98 && res.g.h <= 102, `输出尺寸应为约 100×100: ${res.g.w}x${res.g.h}`);
    const magRatio = res.magPixels / res.totalPx;
    // 100×100 内 80×80 品红块理论占比 64%
    assert(magRatio > 0.5 && magRatio < 0.75, `品红块占比异常（裁切或坐标映射不准）: ${magRatio.toFixed(3)}`);
    assert(res.cyanBorderPixels === 0, `GIF 中混入选框青色边框像素: ${res.cyanBorderPixels}`);
    assert(res.g.frames >= 8, "抓帧数量过少: " + res.g.frames);
    return { midDrag, size: [res.g.w, res.g.h], frames: res.g.frames, totalMs: res.g.totalMs, magRatio: +magRatio.toFixed(3), cyanBorderPixels: res.cyanBorderPixels };
  });

  /* 用例 3：取消路径、路由清理、主线程编码回退、移动端布局 */
  await runCase("选区取消/共享提前结束/切路由清理/Worker 回退/375px", async () => {
    // a) 选区阶段 Esc 取消
    const a = await evalJs(`(async () => {
      window.__origGetDisplay = navigator.mediaDevices.getDisplayMedia;
      const c = document.createElement('canvas'); c.width = 320; c.height = 200;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#2266ee'; ctx.fillRect(0, 0, 320, 200);
      window.__cancelStream = c.captureStream(30);
      navigator.mediaDevices.getDisplayMedia = async () => window.__cancelStream;
      const setV = (sel, v) => { const el = document.querySelector(sel); el.value = String(v); el.dispatchEvent(new Event('change', { bubbles: true })); };
      setV('#sgCountdown', 3);
      document.querySelector('#sgRecordRegion').click();
      const t0 = performance.now();
      while (performance.now() - t0 < 5000 && !document.querySelector('#sgRegionOverlay')) await new Promise(r => setTimeout(r, 30));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await window.__waitSgStatus('idle', 5000);
      return {
        overlayGone: !document.querySelector('#sgRegionOverlay'),
        tracksEnded: window.__cancelStream.getTracks().every(t => t.readyState === 'ended'),
        statusText: document.querySelector('#sgStatusText').textContent,
      };
    })()`);
    assert(a.overlayGone && a.tracksEnded, "选区 Esc 取消未彻底清理: " + JSON.stringify(a));

    // b) 选区阶段模拟用户点浏览器「停止共享」：用全新活跃流，严格断言进入 selecting 再派发 ended
    const b = await evalJs(`(async () => {
      const c2 = document.createElement('canvas'); c2.width = 320; c2.height = 200;
      const ctx2 = c2.getContext('2d'); ctx2.fillStyle = '#44aa66'; ctx2.fillRect(0, 0, 320, 200);
      const freshStream = c2.captureStream(30);
      navigator.mediaDevices.getDisplayMedia = async () => freshStream;
      document.querySelector('#sgRecordRegion').click();
      // 严格前置断言：选区遮罩真实出现且状态为 selecting
      const t0 = performance.now();
      while (performance.now() - t0 < 8000) {
        const st = document.querySelector('#sgStatus').dataset.state;
        if (st === 'selecting' && document.querySelector('#sgRegionOverlay')) break;
        await new Promise(r => setTimeout(r, 40));
      }
      const wasSelecting = document.querySelector('#sgStatus').dataset.state === 'selecting' && !!document.querySelector('#sgRegionOverlay');
      if (!wasSelecting) return { preconditionFailed: true, state: document.querySelector('#sgStatus').dataset.state, msg: document.querySelector('#sgMsg').textContent };
      const track = freshStream.getVideoTracks()[0];
      track.dispatchEvent(new Event('ended'));
      await window.__waitSgStatus('idle', 5000);
      return {
        wasSelecting,
        statusText: document.querySelector('#sgStatusText').textContent,
        overlayGone: !document.querySelector('#sgRegionOverlay'),
        tracksEnded: freshStream.getTracks().every(t => t.readyState === 'ended'),
      };
    })()`);
    assert(!b.preconditionFailed && b.wasSelecting && b.overlayGone && b.statusText.includes("结束"), "共享提前结束未正确处理: " + JSON.stringify(b));

    // c) 录制中切走路由（cleanup 彻底清理 tracks / 遮罩 / title），回来可正常挂载
    await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    const c = await evalJs(`(async () => {
      const origTitle = document.title;
      // 为本段录制新建独立活跃流
      const c3 = document.createElement('canvas'); c3.width = 320; c3.height = 200;
      window.__routeIv = setInterval(() => { const g = c3.getContext('2d'); g.fillStyle = Math.random() > 0.5 ? '#123456' : '#abcdef'; g.fillRect(0, 0, 320, 200); }, 80);
      window.__routeStream = c3.captureStream(30);
      navigator.mediaDevices.getDisplayMedia = async () => window.__routeStream;
      const setV = (sel, v) => { const el = document.querySelector(sel); el.value = String(v); el.dispatchEvent(new Event('change', { bubbles: true })); };
      setV('#sgDur', 30); setV('#sgCountdown', 0);
      document.querySelector('#sgRecordTab').click();
      const t0 = performance.now();
      while (performance.now() - t0 < 10000 && document.querySelector('#sgStatus').dataset.state !== 'recording') await new Promise(r => setTimeout(r, 50));
      const enteredRec = document.querySelector('#sgStatus').dataset.state === 'recording';
      location.hash = '#/';
      await new Promise(r => setTimeout(r, 800));
      clearInterval(window.__routeIv);
      return {
        enteredRec,
        titleRestoredOrHome: document.title === origTitle || !document.title.includes('录制中'),
        overlayGone: !document.querySelector('#sgRegionOverlay, #sgCountdownOverlay'),
        tracksEnded: window.__routeStream.getTracks().every(t => t.readyState === 'ended'),
        toolGone: !document.querySelector('#sgRecordTab'),
      };
    })()`);
    assert(c.enteredRec && c.tracksEnded && c.overlayGone && c.toolGone, "切路由清理失败: " + JSON.stringify(c));

    // 恢复原 getDisplayMedia，回到工具页并测试 Worker 不可用回退主线程编码
    await send("Page.navigate", { url: `http://127.0.0.1:${port}/?back=1#/t/screengif` });
    await evalJs(`(async () => {
      for (let i = 0; i < 80 && !document.querySelector('#sgRecordTab'); i++) await new Promise(r => setTimeout(r, 100));
      ${PARSE_GIF_FN}
    })()`);
    const d = await evalJs(`(async () => {
      const OrigWorker = window.Worker;
      window.Worker = function () { throw new Error('mock worker disabled'); };
      try {
        const setV = (sel, v) => { const el = document.querySelector(sel); el.value = String(v); el.dispatchEvent(new Event('change', { bubbles: true })); };
        setV('#sgDur', 5); setV('#sgFps', 15); setV('#sgMaxW', 480); setV('#sgCountdown', 0);
        document.querySelector('#sgRecordTab').click(); // 真实 getDisplayMedia（自动授权）
        await window.__waitSgStatus('done', 30000); // 5 秒定时自动结束
        const href = document.querySelector('#sgDownload').href;
        const bytes = new Uint8Array(await (await fetch(href)).arrayBuffer());
        const g = window.__parseGif(bytes);
        return { frames: g.frames, w: g.w, totalMs: g.totalMs, meta: document.querySelector('#sgResultMeta').textContent };
      } finally {
        window.Worker = OrigWorker;
      }
    })()`);
    assert(d.w === 480 && d.frames >= 20 && d.meta.includes("主线程"), "主线程回退录制结果异常: " + JSON.stringify(d));

    // e) 深色模式 + 375px 无横向溢出
    await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
    await new Promise(r => setTimeout(r, 250));
    const m = await evalJs(`(() => {
      document.documentElement.setAttribute('data-theme', 'dark');
      return { innerW: window.innerWidth, scrollW: document.documentElement.scrollWidth, theme: document.documentElement.getAttribute('data-theme') };
    })()`);
    assert(m.scrollW <= m.innerW + 1 && m.theme === "dark", "移动端/深色模式异常: " + JSON.stringify(m));
    return { escSelect: a, trackEndedSelect: b, routeCleanup: c, mainThreadFallback: d, mobile: m };
  });

  const unexpectedExceptions = chromeRef.consoleErrors.filter((e) => !/Shared/i.test(e));
  if (unexpectedExceptions.length) console.log("  页面 Runtime 异常（供参考）:", unexpectedExceptions.slice(0, 3));
} catch (err) {
  console.error("运行异常：", err);
} finally {
  if (chromeRef) await chromeRef.close();
  if (serverRef) serverRef.close();
  console.log(`\n汇总：${results.filter((r) => r.pass).length}/${results.length} 个用例通过`);
  process.exit(results.some((r) => !r.pass) || exitCode ? 1 : 0);
}
