import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createGifStreamCore } from "../assets/js/tools/screengif-encoder.js";
import { computeIntervalDelayCs, computeLastDelayCs } from "../assets/js/tools/screengif-core.js";
import { applyBayerDither, buildFrameIndices, getEncodeFlags } from "../assets/js/tools/htmlgif-core.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sandboxWindow = {};
new Function("window", fs.readFileSync(path.join(ROOT, "assets/vendor/gifenc.js"), "utf8"))(sandboxWindow);
const gifenc = sandboxWindow.gifenc;

const fns = { computeIntervalDelayCs, computeLastDelayCs, applyBayerDither, buildFrameIndices, getEncodeFlags };

function makeSolidRgba(w, h, rgb) {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    a[i * 4] = rgb[0]; a[i * 4 + 1] = rgb[1]; a[i * 4 + 2] = rgb[2]; a[i * 4 + 3] = 255;
  }
  return a;
}

function parseGif(u8) {
  const w = u8[6] | (u8[7] << 8), h = u8[8] | (u8[9] << 8);
  let pos = 13;
  if (u8[10] & 0x80) pos += 3 * (1 << ((u8[10] & 7) + 1));
  const delays = [];
  let frames = 0, loop = null;
  while (pos < u8.length) {
    const b = u8[pos++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = u8[pos++];
      if (label === 0xf9) {
        const bs = u8[pos++];
        delays.push(u8[pos + 1] | (u8[pos + 2] << 8));
        pos += bs;
        if (u8[pos] === 0) pos++;
      } else {
        if (label === 0xff) {
          let app = "";
          const bs = u8[pos++];
          for (let i = 0; i < bs; i++) app += String.fromCharCode(u8[pos + i]);
          pos += bs;
          while (u8[pos] !== 0) {
            const l = u8[pos++];
            if (app === "NETSCAPE2.0" && l === 3 && u8[pos] === 1) loop = u8[pos + 1] | (u8[pos + 2] << 8);
            pos += l;
          }
          pos++;
        } else {
          while (u8[pos] !== 0) { const l = u8[pos]; pos += 1 + l; }
          pos++;
        }
      }
    } else if (b === 0x2c) {
      pos += 8;
      const pk = u8[pos++];
      if (pk & 0x80) pos += 3 * (1 << ((pk & 7) + 1));
      pos++;
      while (u8[pos] !== 0) { const l = u8[pos]; pos += 1 + l; }
      pos++;
      frames++;
    }
  }
  return { sig: String.fromCharCode(...u8.slice(0, 6)), w, h, frames, delays, loop };
}

test("createGifStreamCore 编码多帧 GIF：帧数、尺寸、真实时间间隔延时、循环标志正确", () => {
  const core = createGifStreamCore(gifenc, fns, {
    outW: 40, outH: 30, colors: 64, dither: false, diff: true, loop: true, fps: 25,
  });
  const ts = [0, 40, 80, 120, 160];
  ts.forEach((t, i) => core.push(makeSolidRgba(40, 30, i % 2 ? [0, 0, 255] : [255, 0, 0]), t));
  const res = core.finish();
  const g = parseGif(res.bytes);
  assert.equal(g.sig, "GIF89a");
  assert.equal(g.w, 40);
  assert.equal(g.h, 30);
  assert.equal(g.frames, 5);
  assert.equal(g.loop, 0);
  assert.ok(g.delays.every((d) => d === 4), `delays=${g.delays}`);
  assert.equal(g.delays.reduce((a, b) => a + b, 0) * 10, 200);
});

test("createGifStreamCore 单帧也能输出有效 GIF，0 帧抛错", () => {
  const one = createGifStreamCore(gifenc, fns, {
    outW: 24, outH: 20, colors: 32, dither: false, diff: false, loop: false, fps: 10,
  });
  one.push(makeSolidRgba(24, 20, [10, 200, 30]), 0);
  const r1 = one.finish();
  const g1 = parseGif(r1.bytes);
  assert.equal(g1.frames, 1);
  assert.equal(g1.loop, null); // loop=false 不写 NETSCAPE
  assert.ok(g1.delays[0] >= 2);

  const zero = createGifStreamCore(gifenc, fns, {
    outW: 24, outH: 20, colors: 32, dither: false, diff: true, loop: true, fps: 10,
  });
  assert.throws(() => zero.finish(), /未抓到/);
});

test("createGifStreamCore 开启抖动后仍能产出合法非空 GIF", () => {
  const c = createGifStreamCore(gifenc, fns, {
    outW: 32, outH: 32, colors: 64, dither: true, diff: true, loop: true, fps: 15,
  });
  // 渐变色测试图
  const grad = new Uint8ClampedArray(32 * 32 * 4);
  for (let i = 0; i < 32 * 32; i++) {
    grad[i * 4] = (i % 32) * 8; grad[i * 4 + 1] = Math.floor(i / 32) * 8; grad[i * 4 + 2] = 128; grad[i * 4 + 3] = 255;
  }
  c.push(grad, 0);
  c.push(grad.slice(), 66);
  const res = c.finish();
  const g = parseGif(res.bytes);
  assert.equal(g.frames, 2);
  assert.ok(res.bytes.length > 100);
});

import { createGifStreamSession } from "../assets/js/tools/screengif-encoder.js";

async function runSessionWithFakeWorker(WorkerClass) {
  const prevWorker = globalThis.Worker;
  const prevWindow = globalThis.window;
  globalThis.window = { gifenc };
  globalThis.Worker = WorkerClass;
  try {
    const session = await createGifStreamSession(
      { outW: 24, outH: 20, colors: 32, dither: false, diff: true, loop: true, fps: 10, gifencUrl: "blob:fake" },
      { loadGifenc: async () => {} }
    );
    for (let i = 0; i < 5; i++) {
      session.pushFrame(makeSolidRgba(24, 20, i % 2 ? [0, 0, 255] : [255, 0, 0]), i * 40);
    }
    const res = await Promise.race([
      session.finish(),
      new Promise((_, rej) => setTimeout(() => rej(new Error("finish 超时挂住")), 1500)),
    ]);
    session.cancel();
    return parseGif(res.bytes).frames;
  } finally {
    globalThis.Worker = prevWorker;
    globalThis.window = prevWindow;
  }
}

test("createGifStreamSession Worker 帧发送抛错回退主线程：帧数恰好不重复", async () => {
  class ThrowPostWorker {
    constructor() { this.terminated = false; }
    postMessage(msg) {
      if (msg.type === "frame") throw new Error("postMessage fail");
    }
    terminate() { this.terminated = true; }
  }
  const frames = await runSessionWithFakeWorker(ThrowPostWorker);
  assert.equal(frames, 5);
});

test("createGifStreamSession finish 后 Worker 才报错：自动重放并 resolve 不挂起", async () => {
  let instance = null;
  class LateFailWorker {
    constructor() { this.onmessage = null; this.onerror = null; instance = this; }
    postMessage(msg) {
      if (msg.type === "finish") {
        setTimeout(() => {
          if (this.onerror) this.onerror({ message: "late worker crash", preventDefault() {} });
        }, 10);
      }
    }
    terminate() {}
  }
  const frames = await runSessionWithFakeWorker(LateFailWorker);
  assert.equal(frames, 5);
  assert.ok(instance);
});

test("createGifStreamSession 纯主线程模式不依赖缓存重放，直接流式编码帧数正确", async () => {
  const prevWorker = globalThis.Worker;
  const prevWindow = globalThis.window;
  globalThis.window = { gifenc };
  globalThis.Worker = function () { throw new Error('no worker'); };
  try {
    const session = await createGifStreamSession(
      { outW: 24, outH: 20, colors: 32, dither: false, diff: true, loop: true, fps: 10, gifencUrl: "blob:x" },
      { loadGifenc: async () => {} }
    );
    assert.equal(session.usedWorker, false);
    for (let i = 0; i < 12; i++) session.pushFrame(makeSolidRgba(24, 20, i % 2 ? [0, 180, 0] : [200, 0, 0]), i * 100);
    const res = await session.finish();
    session.cancel();
    const g = parseGif(res.bytes);
    assert.equal(g.frames, 12);
  } finally {
    globalThis.Worker = prevWorker;
    globalThis.window = prevWindow;
  }
});
