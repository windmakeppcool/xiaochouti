/* HTML 转 GIF — 纯计算核心（无 DOM / 无外部依赖，可在浏览器与 Node 中运行并单测） */

/**
 * 计算原始帧序列中每一帧代表的时间轴时长（毫秒）。
 * 帧精确模式为固定 1000/fps；实时模式取相邻真实时间戳差，最后一帧取已有间隔均值。
 */
export function computeSlotDurations(count, mode, fps, timestamps = []) {
  const n = Math.max(0, Math.floor(count));
  const safeFps = fps > 0 ? fps : 20;
  const fallback = 1000 / safeFps;
  if (n === 0) return [];
  if (mode !== "live") return Array(n).fill(fallback);

  const diffs = [];
  const out = new Array(n);
  for (let i = 0; i < n - 1; i++) {
    const d = timestamps && timestamps[i + 1] != null && timestamps[i] != null
      ? timestamps[i + 1] - timestamps[i]
      : NaN;
    if (Number.isFinite(d) && d > 0) {
      out[i] = d;
      diffs.push(d);
    } else {
      out[i] = null;
    }
  }
  const avg = diffs.length ? diffs.reduce((a, b) => a + b, 0) / diffs.length : fallback;
  for (let i = 0; i < n - 1; i++) if (out[i] == null) out[i] = avg;
  out[n - 1] = avg;
  return out;
}

/**
 * 根据保留帧索引列表，计算每个保留帧在成片中的实际显示时长（毫秒）。
 * 被删帧的时间并入“前一个保留帧”；若删了头部帧，则从首个保留帧处截断。
 * 最后一帧一直持续到原始录制结束。
 */
export function buildKeptDurations(slotMs, keptIndices) {
  if (!slotMs || !slotMs.length || !keptIndices || !keptIndices.length) return [];
  const bounds = new Float64Array(slotMs.length + 1);
  for (let i = 0; i < slotMs.length; i++) bounds[i + 1] = bounds[i] + slotMs[i];

  const idxs = Array.from(
    new Set(keptIndices.filter((i) => Number.isInteger(i) && i >= 0 && i < slotMs.length))
  ).sort((a, b) => a - b);

  const out = [];
  for (let j = 0; j < idxs.length; j++) {
    const start = bounds[idxs[j]];
    const end = j + 1 < idxs.length ? bounds[idxs[j + 1]] : bounds[slotMs.length];
    out.push(Math.max(1, end - start));
  }
  return out;
}

/**
 * 将每帧毫秒时长换算为 GIF 厘秒（10ms 单位）整数延时，使用误差累积保证平均无漂移。
 * 浏览器对 <20ms 的 GIF 延时一律按 100ms 播放，因此钳制最小 minCs（默认 2 = 20ms）。
 */
export function quantizeDelaysCs(durationsMs, minCs = 2) {
  const out = new Array(durationsMs.length);
  let carry = 0;
  for (let i = 0; i < durationsMs.length; i++) {
    const raw = durationsMs[i] / 10 + carry;
    const rounded = Math.round(raw);
    let cs;
    if (rounded < minCs) {
      // 触发最小 20ms 浏览器钳制时清零误差累积，避免负 carry 吞掉后续正常帧时长
      cs = minCs;
      carry = 0;
    } else {
      cs = rounded;
      carry = raw - cs;
    }
    out[i] = cs;
  }
  return out;
}

/**
 * 实时模式是否应结束抓帧循环（不含手动点击停止标志，由调用方另判）。
 * 手动停止模式忽略目标帧数，只受最长录制时长安全上限约束。
 */
export function shouldStopLiveCapture({ manualStop, frameCount, elapsedMs, targetFrames, maxDurMs }) {
  if (maxDurMs > 0 && elapsedMs >= maxDurMs) return true;
  if (manualStop) return false;
  return frameCount >= targetFrames;
}

/** 按最大输出宽度计算等比输出尺寸（只缩小不放大；maxOutWidth<=0 表示原始尺寸）。 */
export function computeOutSize(w, h, maxOutWidth) {
  const mw = Number(maxOutWidth) || 0;
  const outW = mw > 0 && w > mw ? Math.round(mw) : Math.round(w);
  const outH = Math.max(1, Math.round((h * outW) / w));
  return { outW: Math.max(1, outW), outH };
}

/** 内存预算内允许的最大抓帧超采样倍率（估算未压缩 RGBA 缓存字节数）。 */
export function effectiveCaptureScale(w, h, scale, totalFrames, maxBytes = 450 * 1024 * 1024) {
  const pxPerScale2 = w * h * 4 * Math.max(1, totalFrames);
  if (pxPerScale2 <= 0) return scale;
  if ((scale * scale * pxPerScale2) <= maxBytes) return scale;
  const raw = Math.sqrt(maxBytes / pxPerScale2);
  return Math.max(0.25, Math.floor(raw * 100) / 100);
}

/**
 * 原地对 RGBA 应用 Bayer 8×8 有序抖动，减轻调色板量化（尤其 rgb565）带来的色带。
 * 调用方应传入当次编码的临时副本，不要直接改缓存原帧，以免重复编码累积噪点。
 * 注意：函数体保持自包含（不引用模块外部变量），以便序列化到 Web Worker 内执行。
 */
export function applyBayerDither(rgba, width, height, colorLevels, transparent = false) {
  /* 标准 8×8 Bayer 矩阵 */
  const BAYER8 = [
    0, 48, 12, 60, 3, 51, 15, 63,
    32, 16, 44, 28, 35, 19, 47, 31,
    8, 56, 4, 52, 11, 59, 7, 55,
    40, 24, 36, 20, 43, 27, 39, 23,
    2, 50, 14, 62, 1, 49, 13, 61,
    34, 18, 46, 30, 33, 17, 45, 29,
    10, 58, 6, 54, 9, 57, 5, 53,
    42, 26, 38, 22, 41, 25, 37, 21,
  ];
  const spread = Math.max(3, (255 / Math.max(1, colorLevels)) * 1.2);
  const amp = spread / 64;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      const i = p * 4;
      if (transparent && rgba[i + 3] < 128) continue;
      const t = (BAYER8[(y & 7) * 8 + (x & 7)] + 0.5) - 32;
      const off = t * amp;
      rgba[i] = rgba[i] + off < 0 ? 0 : rgba[i] + off > 255 ? 255 : rgba[i] + off;
      rgba[i + 1] = rgba[i + 1] + off < 0 ? 0 : rgba[i + 1] + off > 255 ? 255 : rgba[i + 1] + off;
      rgba[i + 2] = rgba[i + 2] + off < 0 ? 0 : rgba[i + 2] + off > 255 ? 255 : rgba[i + 2] + off;
    }
  }
  return rgba;
}

/**
 * 集中定义 GIF 透明与帧间差分的 dispose 策略，避免主线程与 Worker 分叉：
 * - 透明背景：必须逐帧 dispose=2 清成透明底，且不跳差分，否则会出现空洞或残影。
 * - 不透明背景 + 差分：dispose=1 保留前帧，未变化像素写入专用透明索引跳过绘制。
 */
export function getEncodeFlags({ transparentBg, diff }) {
  if (transparentBg) {
    return {
      transparentBg: true,
      transparent: true,
      transparentIndexUsed: true,
      useDiff: false,
      dispose: () => 2,
    };
  }
  if (diff) {
    return {
      transparentBg: false,
      transparent: true,
      transparentIndexUsed: true,
      useDiff: true,
      dispose: () => 1,
    };
  }
  return {
    transparentBg: false,
    transparent: false,
    transparentIndexUsed: false,
    useDiff: false,
    dispose: () => 1,
  };
}

/**
 * 计算单帧在 GIF 调色板中的像素索引数组。
 * palette 参数应是不含透明尾项的基础调色板，保证真实颜色绝不占用 transparentIndex。
 */
export function buildFrameIndices({
  rgba,
  prevRgba = null,
  applyPalette,
  palette,
  format = "rgb565",
  transparentIndex = 0,
  transparentBg = false,
  transparent = false,
  useDiff = false,
  threshold = 16,
}) {
  const indices = applyPalette(rgba, palette, format);
  const count = rgba.length >>> 2;

  if (transparentBg || (transparent && !useDiff)) {
    for (let i = 0; i < count; i++) {
      if (rgba[i * 4 + 3] < 128) indices[i] = transparentIndex;
    }
    return indices;
  }

  if (useDiff && prevRgba) {
    for (let i = 0; i < count; i++) {
      const k = i * 4;
      if (
        Math.abs(rgba[k] - prevRgba[k]) <= threshold &&
        Math.abs(rgba[k + 1] - prevRgba[k + 1]) <= threshold &&
        Math.abs(rgba[k + 2] - prevRgba[k + 2]) <= threshold &&
        Math.abs(rgba[k + 3] - prevRgba[k + 3]) <= threshold
      ) {
        indices[i] = transparentIndex;
      }
    }
  }
  return indices;
}

/** 每隔一帧保留一帧（保留当前列表下标 0,2,4… 对应的元素）。 */
export function removeEveryOtherIndex(keptIndices) {
  const out = keptIndices.filter((_, i) => i % 2 === 0);
  if (!out.length && keptIndices.length) out.push(keptIndices[0]);
  return out;
}

/** 根据模板生成合法 .gif 文件名，支持 {date} / {time} / {datetime} 占位符。 */
export function formatGifFilename(template, now = new Date()) {
  const pad = (v, n = 2) => String(v).padStart(n, "0");
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const filled = String(template || "")
    .replace(/\{datetime\}/gi, `${date}-${time}`)
    .replace(/\{date\}/gi, date)
    .replace(/\{time\}/gi, time);
  const clean = filled
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "")
    .trim()
    .replace(/[. ]+$/g, "");
  const base = clean || "html-gif";
  return /\.gif$/i.test(base) ? base : base + ".gif";
}
