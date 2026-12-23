/* 网页 GIF 录屏 — 流式 GIF 编码（Worker 优先，主线程保留帧自动重放回退）
   复用 htmlgif-core.js 中已单测的自包含纯函数，避免重复实现调色板与差分逻辑。 */

import {
  applyBayerDither,
  buildFrameIndices,
  getEncodeFlags,
} from "./htmlgif-core.js";
import { computeIntervalDelayCs, computeLastDelayCs } from "./screengif-core.js";

/**
 * 同步流式 GIF 编码核心。
 * 注意：函数体必须自包含（只引用参数 gifenc / fns / opts 与局部变量），以便 .toString() 注入 Worker。
 * 采用「滞后一帧」写入：第 i 帧的延时在第 i+1 帧到达时按真实相邻时间戳差确定；finish 时补写最后一帧。
 */
export function createGifStreamCore(gifenc, fns, opts) {
  const flags = fns.getEncodeFlags({ transparentBg: false, diff: !!opts.diff });
  let basePalette = null;
  let fullPalette = null;
  let transparentIndex = 0;
  let gif = null;
  let pending = null;
  let prevData = null;
  let carry = 0;
  let intervals = [];
  let written = 0;
  let totalCs = 0;
  let finished = false;
  let cachedResult = null;

  function ensurePalette(firstRgba) {
    const pxCount = firstRgba.length >>> 2;
    const count = Math.max(1, Math.min(32768, pxCount));
    const step = Math.max(1, Math.floor(pxCount / count));
    const sample = new Uint8ClampedArray(count * 4);
    for (let k = 0; k < count; k++) {
      const p = (k * step) % pxCount;
      const o = p * 4;
      sample[k * 4] = firstRgba[o];
      sample[k * 4 + 1] = firstRgba[o + 1];
      sample[k * 4 + 2] = firstRgba[o + 2];
      sample[k * 4 + 3] = 255;
    }
    const nColors = flags.transparentIndexUsed ? opts.colors - 1 : opts.colors;
    basePalette = gifenc.quantize(sample, nColors, { format: "rgb565" });
    fullPalette = flags.transparentIndexUsed ? basePalette.concat([[0, 0, 0, 0]]) : basePalette;
    transparentIndex = flags.transparentIndexUsed ? fullPalette.length - 1 : 0;
    gif = gifenc.GIFEncoder();
  }

  function writeOne(data, delayCs) {
    const work = opts.dither ? data.slice() : data;
    if (opts.dither) fns.applyBayerDither(work, opts.outW, opts.outH, opts.colors, false);
    const indices = fns.buildFrameIndices({
      rgba: work,
      prevRgba: flags.useDiff ? prevData : null,
      applyPalette: gifenc.applyPalette,
      palette: basePalette,
      format: "rgb565",
      transparentIndex: transparentIndex,
      transparentBg: false,
      transparent: flags.transparent,
      useDiff: flags.useDiff,
      threshold: 16,
    });
    prevData = data; // 只读引用，后续不会修改原 data
    gif.writeFrame(indices, opts.outW, opts.outH, {
      palette: written === 0 ? fullPalette : undefined,
      delay: delayCs * 10, // gifenc 入参为毫秒，内部 /10 写厘秒
      repeat: opts.loop ? 0 : -1,
      transparent: flags.transparent,
      transparentIndex: transparentIndex,
      dispose: 1, // 帧间差分不刷新画布；第 0 帧全量不透明保证循环回卷干净
    });
    written++;
    totalCs += delayCs;
  }

  return {
    push(data, ts) {
      if (finished) return;
      if (!(data instanceof Uint8ClampedArray)) data = new Uint8ClampedArray(data);
      if (!basePalette) ensurePalette(data);
      if (!pending) {
        pending = { data: data, ts: ts };
        return;
      }
      const dt = ts - pending.ts;
      if (dt > 0) intervals.push(dt);
      const r = fns.computeIntervalDelayCs(dt, carry);
      carry = r.carry;
      writeOne(pending.data, r.cs);
      pending = { data: data, ts: ts };
    },

    finish() {
      if (finished) return cachedResult;
      if (!basePalette) throw new Error("录制时间过短，未抓到有效画面帧");
      if (pending) {
        const lastCs = fns.computeLastDelayCs(intervals, 1000 / (opts.fps || 15));
        writeOne(pending.data, lastCs);
        pending = null;
      }
      if (written === 0) throw new Error("录制时间过短，未抓到有效画面帧");
      gif.finish();
      finished = true;
      cachedResult = { bytes: gif.bytes(), frames: written, totalMs: totalCs * 10 };
      return cachedResult;
    },
  };
}

const WORKER_FNS = {
  computeIntervalDelayCs,
  computeLastDelayCs,
  applyBayerDither,
  buildFrameIndices,
  getEncodeFlags,
};

function buildWorkerSource(gifencUrl) {
  return `
try {
  self.window = self;
  importScripts(${JSON.stringify(gifencUrl)});
} catch (e) {
  self.postMessage({ type: 'fatal', message: 'Worker 加载 gifenc 失败：' + String((e && e.message) || e) });
}
if (self.gifenc) {
  ${computeIntervalDelayCs.toString()}
  ${computeLastDelayCs.toString()}
  ${applyBayerDither.toString()}
  ${buildFrameIndices.toString()}
  ${getEncodeFlags.toString()}
  ${createGifStreamCore.toString()}

  var core = null;
  self.onmessage = function (e) {
    var msg = e.data || {};
    try {
      if (msg.type === 'init') {
        core = createGifStreamCore(self.gifenc, {
          computeIntervalDelayCs: computeIntervalDelayCs,
          computeLastDelayCs: computeLastDelayCs,
          applyBayerDither: applyBayerDither,
          buildFrameIndices: buildFrameIndices,
          getEncodeFlags: getEncodeFlags,
        }, msg.opts);
      } else if (msg.type === 'frame' && core) {
        core.push(new Uint8ClampedArray(msg.buffer), msg.ts);
      } else if (msg.type === 'finish' && core) {
        var res = core.finish();
        var buf = res.bytes.byteOffset === 0 && res.bytes.buffer.byteLength === res.bytes.byteLength
          ? res.bytes.buffer
          : res.bytes.buffer.slice(res.bytes.byteOffset, res.bytes.byteOffset + res.bytes.byteLength);
        self.postMessage({ type: 'done', buffer: buf, frames: res.frames, totalMs: res.totalMs }, [buf]);
      }
    } catch (err) {
      self.postMessage({ type: 'error', message: String((err && err.message) || err) });
    }
  };
}
`;
}

/**
 * 创建流式编码会话（对外接口：pushFrame / finish / cancel / usedWorker）。
 * 主线程始终保留未 detach 的原数组，Worker 一旦异常退出立即用主线程保留帧无缝接管并继续后续 push。
 */
export async function createGifStreamSession(opts, deps) {
  await deps.loadGifenc(); // 确保本地 gifenc 已加载（回退或直接使用都可靠）

  const rawFrames = [];
  const rawTs = [];
  let cancelled = false;
  let mode = "worker"; // 'worker' | 'main'
  let mainCore = null;
  let worker = null;
  let blobUrl = null;
  let finishPromise = null;
  let pendingWorkerFinish = null; // { resolve, reject, timer }

  const abortErr = () => {
    const e = new Error("已取消");
    e.name = "AbortError";
    return e;
  };

  const makeMainCore = () => createGifStreamCore(window.gifenc, WORKER_FNS, opts);

  function replayAllOnMain() {
    mainCore = makeMainCore();
    for (let i = 0; i < rawFrames.length; i++) {
      mainCore.push(rawFrames[i], rawTs[i]);
    }
    // 回放完成后立即释放原帧缓存，避免主线程模式再积压一整份像素
    rawFrames.length = 0;
    rawTs.length = 0;
  }

  function settlePendingFinishFromMain() {
    if (!pendingWorkerFinish) return;
    const pf = pendingWorkerFinish;
    pendingWorkerFinish = null;
    clearTimeout(pf.timer);
    try {
      pf.resolve(mainCore.finish());
    } catch (err) {
      pf.reject(err);
    }
  }

  function switchToMainReplay() {
    if (mode === "main") {
      // 已切换过主线程（rawFrames 已清空），保持现有 mainCore 幂等返回
      settlePendingFinishFromMain();
      return;
    }
    if (worker) {
      try { worker.terminate(); } catch { /* noop */ }
      worker = null;
    }
    if (blobUrl) {
      try { URL.revokeObjectURL(blobUrl); } catch { /* noop */ }
      blobUrl = null;
    }
    mode = "main";
    replayAllOnMain();
    // 若此前 finish 已发给 Worker 但 Worker 失败，改由主线程完成并兑现原 Promise
    settlePendingFinishFromMain();
  }

  try {
    const source = buildWorkerSource(opts.gifencUrl);
    blobUrl = URL.createObjectURL(new Blob([source], { type: "application/javascript" }));
    worker = new Worker(blobUrl);
    worker.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === "done") {
        const pf = pendingWorkerFinish;
        pendingWorkerFinish = null;
        if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; }
        try { worker.terminate(); } catch { /* noop */ }
        worker = null;
        if (pf) {
          clearTimeout(pf.timer);
          pf.resolve({ bytes: new Uint8Array(m.buffer), frames: m.frames, totalMs: m.totalMs });
        }
      } else if (m.type === "fatal" || m.type === "error") {
        if (m.type === "error" && /未抓到/.test(m.message || "")) {
          const pf = pendingWorkerFinish;
          pendingWorkerFinish = null;
          if (pf) { clearTimeout(pf.timer); pf.reject(new Error(m.message)); }
          return;
        }
        try {
          switchToMainReplay();
        } catch (err) {
          const pf = pendingWorkerFinish;
          pendingWorkerFinish = null;
          if (pf) { clearTimeout(pf.timer); pf.reject(err); }
        }
      }
    };
    worker.onerror = (ev) => {
      if (ev && ev.preventDefault) ev.preventDefault();
      try {
        switchToMainReplay();
      } catch (err) {
        const pf = pendingWorkerFinish;
        pendingWorkerFinish = null;
        if (pf) { clearTimeout(pf.timer); pf.reject(err); }
      }
    };
    worker.postMessage({ type: "init", opts: {
      outW: opts.outW, outH: opts.outH, colors: opts.colors,
      dither: !!opts.dither, diff: !!opts.diff, loop: !!opts.loop, fps: opts.fps,
    } });
  } catch {
    // Worker 构造失败直接走主线程
    if (worker) { try { worker.terminate(); } catch { /* noop */ } worker = null; }
    if (blobUrl) { try { URL.revokeObjectURL(blobUrl); } catch { /* noop */ } blobUrl = null; }
    mode = "main";
  }

  return {
    get usedWorker() { return mode === "worker"; },

    pushFrame(rgbaPixels, tsMs) {
      if (cancelled || finishPromise) return;
      if (mode === "main") {
        // 纯主线程模式直接流式编码，不缓存原帧到 rawFrames
        if (!mainCore) mainCore = makeMainCore();
        mainCore.push(rgbaPixels, tsMs);
        return;
      }
      rawFrames.push(rgbaPixels);
      rawTs.push(tsMs);
      if (!worker) {
        switchToMainReplay(); // 含当前帧在内的全部 rawFrames 已重放并清空缓存
        return;
      }
      // slice 一份用于 transfer，保留 rawFrames 原数组不 detach
      const copy = rgbaPixels.slice();
      try {
        worker.postMessage({ type: "frame", buffer: copy.buffer, ts: tsMs }, [copy.buffer]);
      } catch {
        // switchToMainReplay 已把包括当前帧在内的全部 rawFrames 重放进 mainCore 并清空缓存
        switchToMainReplay();
      }
    },

    finish() {
      if (cancelled) return Promise.reject(abortErr());
      if (finishPromise) return finishPromise;

      if (mode === "main" || !worker) {
        finishPromise = Promise.resolve().then(() => {
          if (cancelled) throw abortErr();
          const mc = mainCore || makeMainCore();
          mainCore = mc;
          return mc.finish();
        });
        return finishPromise;
      }

      finishPromise = new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          if (!pendingWorkerFinish) return;
          try {
            switchToMainReplay(); // 内部会 settle pendingWorkerFinish
          } catch (err) {
            pendingWorkerFinish = null;
            reject(err);
          }
        }, 30000);
        pendingWorkerFinish = { resolve, reject, timer };
        try {
          worker.postMessage({ type: "finish" });
        } catch {
          try { switchToMainReplay(); } catch (err) { reject(err); }
        }
      });
      return finishPromise;
    },

    cancel() {
      cancelled = true;
      rawFrames.length = 0;
      if (worker) {
        try { worker.terminate(); } catch { /* noop */ }
        worker = null;
      }
      if (blobUrl) {
        try { URL.revokeObjectURL(blobUrl); } catch { /* noop */ }
        blobUrl = null;
      }
      if (pendingWorkerFinish) {
        clearTimeout(pendingWorkerFinish.timer);
        pendingWorkerFinish.reject(abortErr());
        pendingWorkerFinish = null;
      }
    },
  };
}
