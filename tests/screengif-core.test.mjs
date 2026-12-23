import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeSelection,
  computeSourceRect,
  computeOutSize,
  computeIntervalDelayCs,
  computeLastDelayCs,
  fitOutputToMemoryBudget,
} from "../assets/js/tools/screengif-core.js";

test("normalizeSelection 支持反向拖拽、视口钳制与误触最小尺寸", () => {
  assert.deepEqual(normalizeSelection(300, 200, 100, 50, 800, 600), { x: 100, y: 50, w: 200, h: 150 });
  assert.deepEqual(normalizeSelection(-50, -40, 900, 700, 800, 600), { x: 0, y: 0, w: 800, h: 600 });
  assert.equal(normalizeSelection(10, 10, 18, 18, 800, 600), null); // 8x8 < 16 误触
});

test("computeSourceRect 按 video/inner 比例映射并钳制边界", () => {
  assert.deepEqual(
    computeSourceRect({ x: 100, y: 50, w: 200, h: 120 }, 800, 600, 1600, 1200),
    { sx: 200, sy: 100, sw: 400, sh: 240 }
  );
  assert.deepEqual(
    computeSourceRect(null, 800, 600, 1600, 1200),
    { sx: 0, sy: 0, sw: 1600, sh: 1200 }
  );
  // 选区超出右下边界时裁到视频帧内且宽高 >=1
  const r = computeSourceRect({ x: 750, y: 560, w: 200, h: 200 }, 800, 600, 1600, 1200);
  assert.ok(r.sx + r.sw <= 1600 && r.sy + r.sh <= 1200 && r.sw >= 1 && r.sh >= 1);
});

test("computeOutSize 只缩小不放大且锁宽高比", () => {
  assert.deepEqual(computeOutSize(1600, 1200, 800), { outW: 800, outH: 600 });
  assert.deepEqual(computeOutSize(400, 300, 800), { outW: 400, outH: 300 });
  assert.deepEqual(computeOutSize(333, 222, 150), { outW: 150, outH: 100 });
  assert.deepEqual(computeOutSize(333, 222, 0), { outW: 333, outH: 222 });
});

test("computeIntervalDelayCs 24fps 无累积漂移、短帧钳制不吞后续时长", () => {
  let carry = 0, sum = 0;
  for (let i = 0; i < 60; i++) {
    const r = computeIntervalDelayCs(1000 / 24, carry);
    carry = r.carry;
    assert.ok(r.cs >= 2);
    sum += r.cs;
  }
  // 60 * 1000/24 = 2500ms = 250cs
  assert.ok(Math.abs(sum - 250) <= 1, `sum cs=${sum}`);

  let c = 0;
  for (let i = 0; i < 10; i++) c = computeIntervalDelayCs(8, c).carry;
  const normal = computeIntervalDelayCs(200, c);
  assert.equal(normal.cs, 20);
});

test("computeLastDelayCs 用近期间隔均值或兜底值生成 >=2cs 的厘秒延时", () => {
  assert.equal(computeLastDelayCs([40, 42, 40], 66), 4);
  assert.equal(computeLastDelayCs([], 66), 7);
  assert.equal(computeLastDelayCs([], 0), 10);
  assert.equal(computeLastDelayCs([5, 5], 100), 2); // 最小 20ms
});

test("fitOutputToMemoryBudget 不受 0.25 下限限制，4K 长录制严格压进预算内", () => {
  const budget = 360 * 1024 * 1024;
  const r = fitOutputToMemoryBudget(3840, 2160, 1804, budget);
  assert.ok(r.scaled === true, "应触发降宽");
  assert.ok(r.outW < 960, `应远低于 0.25 下限的 960px，实际 outW=${r.outW}`);
  assert.ok(r.outW * r.outH * 4 * 1804 <= budget, `估算字节超预算: ${r.outW}x${r.outH}`);
  const ratio = r.outW / r.outH;
  assert.ok(Math.abs(ratio - 3840 / 2160) / (3840 / 2160) < 0.02, "宽高比偏差过大");
  assert.ok(r.outW >= 64 && r.outH >= 1, "下限保护尺寸过小");

  // 预算内保持不变
  assert.deepEqual(fitOutputToMemoryBudget(800, 450, 225, budget), { outW: 800, outH: 450, scaled: false });
});
