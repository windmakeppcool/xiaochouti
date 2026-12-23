import test from "node:test";
import assert from "node:assert/strict";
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
} from "../assets/js/tools/htmlgif-core.js";

test("computeSlotDurations exact mode uses fixed 1000/fps intervals", () => {
  assert.deepEqual(computeSlotDurations(3, "exact", 20, []), [50, 50, 50]);
});

test("computeSlotDurations live mode uses real timestamps rather than target fps", () => {
  const slots = computeSlotDurations(3, "live", 20, [0, 180, 360]);
  assert.deepEqual(slots, [180, 180, 180]);
});

test("computeSlotDurations live mode falls back safely on bad/missing timestamps", () => {
  assert.deepEqual(computeSlotDurations(2, "live", 25, [0]), [40, 40]);
  assert.deepEqual(computeSlotDurations(1, "live", 10, []), [100]);
});

test("buildKeptDurations merges deleted frame time into previous kept frame without changing total", () => {
  const slots = [50, 50, 50, 50];
  assert.deepEqual(buildKeptDurations(slots, [0, 2]), [100, 100]);
  assert.deepEqual(buildKeptDurations(slots, [1]), [150]);
  assert.deepEqual(buildKeptDurations(slots, [0, 1, 2, 3]), [50, 50, 50, 50]);
  assert.deepEqual(buildKeptDurations(slots, []), []);
});

test("quantizeDelaysCs keeps 24fps and 30fps free of cumulative drift and >= 2cs", () => {
  const d24 = quantizeDelaysCs(Array.from({ length: 60 }, () => 1000 / 24));
  assert.equal(d24.length, 60);
  assert.ok(d24.every((d) => d >= 2), "every frame delay >= 20ms");
  assert.ok(Math.abs(d24.reduce((a, b) => a + b, 0) * 10 - 2500) <= 10);

  const d30 = quantizeDelaysCs(Array.from({ length: 90 }, () => 1000 / 30));
  assert.ok(d30.every((d) => d >= 2));
  assert.ok(Math.abs(d30.reduce((a, b) => a + b, 0) * 10 - 3000) <= 10);

  const clamped = quantizeDelaysCs([10, 10, 10, 970]);
  assert.deepEqual(clamped.slice(0, 3), [2, 2, 2]);
  assert.ok(Math.abs(clamped.reduce((a, b) => a + b, 0) * 10 - 1000) <= 30);
});

test("computeOutSize only shrinks and preserves aspect ratio", () => {
  assert.deepEqual(computeOutSize(1920, 1080, 1280), { outW: 1280, outH: 720 });
  assert.deepEqual(computeOutSize(600, 400, 1280), { outW: 600, outH: 400 });
  assert.deepEqual(computeOutSize(600, 400, 0), { outW: 600, outH: 400 });
});

test("effectiveCaptureScale respects memory budget", () => {
  const s = effectiveCaptureScale(2000, 2000, 2, 400);
  assert.ok(2000 * 2000 * s * s * 4 * 400 <= 450 * 1024 * 1024);
  assert.ok(s >= 0.25 && s <= 2);
  assert.equal(effectiveCaptureScale(600, 400, 1, 60), 1);
});

test("applyBayerDither adds deterministic spatial offsets clamped to 0..255", () => {
  const w = 8, h = 8;
  const mk = (v) => {
    const a = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      a[i * 4] = a[i * 4 + 1] = a[i * 4 + 2] = v;
      a[i * 4 + 3] = 255;
    }
    return a;
  };
  const a = mk(128), b = mk(128);
  applyBayerDither(a, w, h, 64);
  applyBayerDither(b, w, h, 64);
  assert.deepEqual(Array.from(a), Array.from(b));
  let brighter = 0, darker = 0;
  for (let i = 0; i < w * h; i++) {
    if (a[i * 4] > 128) brighter++;
    if (a[i * 4] < 128) darker++;
  }
  assert.ok(brighter > 0 && darker > 0);

  const black = mk(0);
  applyBayerDither(black, w, h, 256);
  for (let i = 0; i < w * h * 4; i++) assert.ok(black[i] >= 0);
});

test("buildFrameIndices + getEncodeFlags handle transparent vs diff rules without ghosting", () => {
  // stub palette 映射：把灰度值 // 32 作为索引返回（模拟真实最近色索引，绝不含 transparentIndex=9）
  const fakeApply = (rgba) => {
    const out = new Uint8Array(rgba.length / 4);
    for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4] >> 5;
    return out;
  };
  const pal = Array.from({ length: 8 }, (_, i) => [i * 32, i * 32, i * 32]);
  const transparentIndex = 9;

  // 透明背景：不跳帧差分，透明像素用 transparentIndex，dispose 恒为 2（清画布防残影）
  const tFlags = getEncodeFlags({ transparentBg: true, diff: true });
  assert.equal(tFlags.useDiff, false);
  assert.equal(tFlags.transparent, true);
  assert.equal(tFlags.dispose(0, 5), 2);
  assert.equal(tFlags.dispose(4, 5), 2);

  const tRgba = new Uint8ClampedArray([200, 0, 0, 255, 0, 0, 0, 0]);
  const tIdx = buildFrameIndices({
    rgba: tRgba, prevRgba: null, applyPalette: fakeApply, palette: pal, format: "rgb565",
    transparentIndex, ...tFlags,
  });
  assert.deepEqual(Array.from(tIdx), [fakeApply(new Uint8ClampedArray([200, 0, 0, 255]))[0], transparentIndex]);

  // 不透明背景 + 帧间压缩：第 0 帧全量不透明，后续未变像素用透明索引跳过，dispose=1 保留前帧
  const oFlags = getEncodeFlags({ transparentBg: false, diff: true });
  assert.equal(oFlags.useDiff, true);
  assert.equal(oFlags.transparent, true);
  assert.equal(oFlags.dispose(0, 5), 1);
  assert.equal(oFlags.dispose(4, 5), 1);

  const f0 = new Uint8ClampedArray([
    200, 10, 10, 255,
    100, 10, 10, 255,
  ]);
  const f1 = new Uint8ClampedArray([
    200, 10, 10, 255,
    20, 200, 20, 255,
  ]);
  const i0 = buildFrameIndices({
    rgba: f0, prevRgba: null, applyPalette: fakeApply, palette: pal, format: "rgb565",
    transparentIndex, ...oFlags,
  });
  assert.ok(!Array.from(i0).includes(transparentIndex));

  const i1 = buildFrameIndices({
    rgba: f1, prevRgba: f0, applyPalette: fakeApply, palette: pal, format: "rgb565",
    transparentIndex, ...oFlags,
  });
  assert.equal(i1[0], transparentIndex);
  assert.notEqual(i1[1], transparentIndex);
});

test("removeEveryOtherIndex and formatGifFilename", () => {
  assert.deepEqual(removeEveryOtherIndex([0, 1, 2, 3, 4]), [0, 2, 4]);
  assert.deepEqual(removeEveryOtherIndex([3]), [3]);
  const d = new Date(2026, 11, 23, 15, 4, 5);
  assert.equal(formatGifFilename("demo-{datetime}", d), "demo-20261223-150405.gif");
  const name = formatGifFilename(' 演示/{date}:*?"<>|  ', d);
  assert.equal(name, "演示20261223.gif");
  assert.equal(formatGifFilename("", d), "html-gif.gif");
  assert.equal(formatGifFilename("x.GIF", d), "x.GIF");
});

test("quantizeDelaysCs resets carry after minCs clamp so later normal frames keep full duration", () => {
  // 30 帧 8.33ms（4x 倍速的 30fps）全被钳到 2cs，随后 3 帧删帧合并出的 200ms 长帧不能被负 carry 吞掉
  const durations = [
    ...Array.from({ length: 30 }, () => 1000 / 30 / 4),
    200, 200, 200,
  ];
  const delays = quantizeDelaysCs(durations, 2);
  assert.ok(delays.slice(0, 30).every((d) => d === 2));
  assert.ok(delays.slice(30).every((d) => d >= 19 && d <= 20), `后续正常帧应约 20cs，实际 ${delays.slice(30)}`);
  assert.ok(Math.abs(delays.slice(30).reduce((a, b) => a + b, 0) * 10 - 600) <= 5);
});

test("shouldStopLiveCapture: manual stop ignores target frame count and only honors maxDur", () => {
  assert.equal(shouldStopLiveCapture({ manualStop: true, frameCount: 1500, elapsedMs: 30000, targetFrames: 60, maxDurMs: 120000 }), false);
  assert.equal(shouldStopLiveCapture({ manualStop: true, frameCount: 1500, elapsedMs: 120000, targetFrames: 60, maxDurMs: 120000 }), true);
  assert.equal(shouldStopLiveCapture({ manualStop: false, frameCount: 60, elapsedMs: 3000, targetFrames: 60, maxDurMs: 60000 }), true);
  assert.equal(shouldStopLiveCapture({ manualStop: false, frameCount: 59, elapsedMs: 2950, targetFrames: 60, maxDurMs: 60000 }), false);
});
