/* 网页 GIF 录屏 — 纯计算函数（无 DOM 依赖，可在 Node 单测与 Web Worker 中运行） */

function clampNum(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 规范化选区拖拽坐标（支持任意方向拖拽），返回视口 CSS 像素 {x,y,w,h}；
 * 小于 minSize 视为误触返回 null。
 */
export function normalizeSelection(x0, y0, x1, y1, viewW, viewH, minSize = 16) {
  const ax = clampNum(Math.round(x0), 0, viewW);
  const ay = clampNum(Math.round(y0), 0, viewH);
  const bx = clampNum(Math.round(x1), 0, viewW);
  const by = clampNum(Math.round(y1), 0, viewH);
  const x = Math.min(ax, bx);
  const y = Math.min(ay, by);
  const w = Math.abs(bx - ax);
  const h = Math.abs(by - ay);
  if (w < minSize || h < minSize) return null;
  return { x, y, w, h };
}

/**
 * 把视口 CSS 像素选区映射到 <video> 实际帧像素坐标并钳制在视频边界内。
 * sel 为 null 表示整个视口。
 */
export function computeSourceRect(sel, innerW, innerH, videoW, videoH) {
  const s = sel || { x: 0, y: 0, w: innerW, h: innerH };
  const scaleX = videoW / Math.max(1, innerW);
  const scaleY = videoH / Math.max(1, innerH);
  const sx = clampNum(Math.round(s.x * scaleX), 0, Math.max(0, videoW - 1));
  const sy = clampNum(Math.round(s.y * scaleY), 0, Math.max(0, videoH - 1));
  const sw = clampNum(Math.round(s.w * scaleX), 1, Math.max(1, videoW - sx));
  const sh = clampNum(Math.round(s.h * scaleY), 1, Math.max(1, videoH - sy));
  return { sx, sy, sw, sh };
}

/** 按最大输出宽度等比缩小（只缩不放，maxOutWidth<=0 表示不限制）。 */
export function computeOutSize(srcW, srcH, maxOutWidth) {
  const mw = Number(maxOutWidth) || 0;
  let outW = mw > 0 && srcW > mw ? Math.round(mw) : Math.round(srcW);
  outW = Math.max(1, outW);
  const outH = Math.max(1, Math.round((srcH * outW) / Math.max(1, srcW)));
  return { outW, outH };
}

/**
 * 计算相邻帧间隔对应的厘秒延时并维护小数误差累积。
 * 触发 minCs（默认 2cs=20ms）钳制时清零 carry，避免负误差吞掉后续长帧。
 * 自包含，不引用外部变量（会被序列化进 Worker）。
 */
export function computeIntervalDelayCs(dtMs, carry = 0, minCs = 2) {
  const safeDt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 100;
  const raw = safeDt / 10 + carry;
  const rounded = Math.round(raw);
  if (rounded < minCs) return { cs: minCs, carry: 0 };
  return { cs: rounded, carry: raw - rounded };
}

/**
 * 最后一帧没有下一帧时间戳，取近至多 10 个有效间隔的均值（无则用 fallbackMs）换算厘秒。
 * 自包含，不引用外部变量。
 */
export function computeLastDelayCs(intervalsMs, fallbackMs, minCs = 2) {
  const valid = (intervalsMs || []).filter((d) => Number.isFinite(d) && d > 0).slice(-10);
  const avg = valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : (fallbackMs > 0 ? fallbackMs : 100);
  return Math.max(minCs, Math.round(avg / 10));
}

/**
 * 将输出尺寸等比缩到 RGBA 帧缓存内存预算内（不设 0.25 比例下限，只保留最小 64px 宽防止失真为点）。
 * 返回 { outW, outH, scaled }。
 */
export function fitOutputToMemoryBudget(outW, outH, estFrames, maxBytes = 360 * 1024 * 1024) {
  const w0 = Math.max(1, Math.round(outW) || 1);
  const h0 = Math.max(1, Math.round(outH) || 1);
  const frames = Math.max(1, estFrames || 1);
  if (w0 * h0 * 4 * frames <= maxBytes) return { outW: w0, outH: h0, scaled: false };
  const scale = Math.sqrt(maxBytes / (w0 * h0 * 4 * frames));
  const newW = Math.max(64, Math.floor(w0 * scale));
  const newH = Math.max(1, Math.round((h0 * newW) / w0));
  return { outW: newW, outH: newH, scaled: true };
}
