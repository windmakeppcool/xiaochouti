/* 浏览器端到端测试辅助：挂载到 window.__test（仅测试使用，不被站点页面引用） */
window.__test = {
  jobs: {},

  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),

  async waitFor(fn, timeout = 60000, label = "") {
    const t0 = performance.now();
    while (performance.now() - t0 < timeout) {
      try { const v = fn(); if (v) return v; } catch (e) { /* ignore */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    const st = document.querySelector("#gifStatusText")?.textContent || "";
    const lb = document.querySelector("#gifProgressLabel")?.textContent || "";
    throw new Error(`waitFor 超时: ${label} | status=${st} | label=${lb}`);
  },

  runJob(name, asyncFn) {
    this.jobs[name] = { done: false, ok: null, error: null };
    Promise.resolve()
      .then(asyncFn)
      .then((val) => { this.jobs[name] = { done: true, ok: val, error: null }; })
      .catch((err) => { this.jobs[name] = { done: true, ok: null, error: String((err && err.stack) || err) }; });
    return { started: name };
  },

  setEl(sel, val) {
    const el = document.querySelector(sel);
    if (!el) throw new Error("找不到元素 " + sel);
    if (el.type === "checkbox") el.checked = val;
    else el.value = String(val);
    const evt = el.type === "checkbox" || el.tagName === "SELECT" ? "change" : "input";
    el.dispatchEvent(new Event(evt, { bubbles: true }));
  },

  parseGif(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const sig = String.fromCharCode(u8[0], u8[1], u8[2], u8[3], u8[4], u8[5]);
    const width = u8[6] | (u8[7] << 8);
    const height = u8[8] | (u8[9] << 8);
    const packed = u8[10];
    let pos = 13;
    if (packed & 0x80) pos += 3 * (1 << ((packed & 7) + 1));
    const frames = [];
    let loopCount = null;
    let pendingGce = null;
    while (pos < u8.length) {
      const b = u8[pos++];
      if (b === 0x3b) break;
      if (b === 0x21) {
        const label = u8[pos++];
        if (label === 0xf9) {
          const blockSize = u8[pos++];
          const p = u8[pos];
          const delayCs = u8[pos + 1] | (u8[pos + 2] << 8);
          const tIndex = u8[pos + 3];
          pos += blockSize;
          if (u8[pos] === 0) pos++;
          pendingGce = { delayCs, transparent: !!(p & 1), dispose: (p >> 2) & 7, transparentIndex: tIndex };
        } else if (label === 0xff) {
          const bs = u8[pos++];
          let app = "";
          for (let i = 0; i < bs; i++) app += String.fromCharCode(u8[pos + i]);
          pos += bs;
          while (u8[pos] !== 0) {
            const subLen = u8[pos++];
            if (app === "NETSCAPE2.0" && subLen === 3 && u8[pos] === 1) {
              loopCount = u8[pos + 1] | (u8[pos + 2] << 8);
            }
            pos += subLen;
          }
          pos++;
        } else {
          while (u8[pos] !== 0) { const l = u8[pos]; pos += 1 + l; }
          pos++;
        }
      } else if (b === 0x2c) {
        const left = u8[pos] | (u8[pos + 1] << 8);
        const top = u8[pos + 2] | (u8[pos + 3] << 8);
        const w = u8[pos + 4] | (u8[pos + 5] << 8);
        const h = u8[pos + 6] | (u8[pos + 7] << 8);
        const pk = u8[pos + 8];
        pos += 9;
        if (pk & 0x80) pos += 3 * (1 << ((pk & 7) + 1));
        pos++;
        while (u8[pos] !== 0) { const l = u8[pos]; pos += 1 + l; }
        pos++;
        frames.push({ left, top, w, h, gce: pendingGce });
        pendingGce = null;
      } else {
        throw new Error("未知 GIF 块 0x" + b.toString(16) + " at " + (pos - 1));
      }
    }
    const totalCs = frames.reduce((a, f) => a + (f.gce ? f.gce.delayCs : 0), 0);
    return {
      sig, width, height, frameCount: frames.length, totalCs, totalMs: totalCs * 10,
      loopCount, frames,
      delays: frames.map((f) => (f.gce ? f.gce.delayCs : null)),
      disposes: frames.map((f) => (f.gce ? f.gce.dispose : null)),
      transFlags: frames.map((f) => (f.gce ? f.gce.transparent : null)),
    };
  },

  async fetchCurrentGif() {
    const href = document.querySelector("#gifDownload").href;
    const res = await fetch(href);
    const buf = await res.arrayBuffer();
    return { href, info: this.parseGif(new Uint8Array(buf)), bytes: new Uint8Array(buf) };
  },

  async recordAndWait(timeout = 90000) {
    const $ = (s) => document.querySelector(s);
    $("#gifRecord").click();
    await this.waitFor(() => $("#gifStatusText").textContent === "完成" && !$("#gifRecord").disabled, timeout, "录制完成");
    return this.fetchCurrentGif();
  },
};
"helpers ready";
