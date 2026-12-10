/* 密码生成器 —— 本地生成高强度随机密码 */

const SETS = {
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  lower: "abcdefghijklmnopqrstuvwxyz",
  digit: "0123456789",
  symbol: "!@#$%^&*()-_=+[]{};:,.?/",
};
const AMBIGUOUS = "O0oIl1|";

function pick(pool) {
  const n = pool.length;
  // 拒绝采样，避免模偏差：仅在 [0, limit) 均匀取值，再取模映射到下标
  const limit = Math.floor(256 / n) * n;
  const buf = new Uint8Array(1);
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
  return pool[x % n];
}

function generate(opts) {
  let pool = "";
  const required = [];
  if (opts.upper) { pool += SETS.upper; required.push(SETS.upper); }
  if (opts.lower) { pool += SETS.lower; required.push(SETS.lower); }
  if (opts.digit) { pool += SETS.digit; required.push(SETS.digit); }
  if (opts.symbol) { pool += SETS.symbol; required.push(SETS.symbol); }
  if (opts.noAmbig) pool = [...pool].filter((c) => !AMBIGUOUS.includes(c)).join("");
  if (!pool) return { pwd: "", pool: 0 };
  const chars = [];
  required.forEach((set) => {
    const s = opts.noAmbig ? [...set].filter((c) => !AMBIGUOUS.includes(c)).join("") : set;
    if (s) chars.push(pick(s));
  });
  while (chars.length < opts.length) chars.push(pick(pool));
  // Fisher–Yates 打乱
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor((crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return { pwd: chars.slice(0, opts.length).join(""), pool: pool.length };
}

function strength(entropy) {
  if (entropy < 40) return { pct: 22, label: "弱", color: "#e5484d" };
  if (entropy < 60) return { pct: 46, label: "一般", color: "#e0a400" };
  if (entropy < 90) return { pct: 72, label: "强", color: "#17976a" };
  return { pct: 100, label: "非常强", color: "#17976a" };
}

export function mount(root) {
  root.innerHTML = `
  <div class="panel stack">
    <div class="row row--between">
      <div class="mono-out grow" style="font-size:clamp(16px,3vw,22px);min-height:60px" id="pw-out"></div>
      <button class="btn btn--ghost copy-btn" id="pw-copy" type="button">复制</button>
    </div>
    <div>
      <div class="row row--between" style="margin-bottom:6px">
        <span class="small muted">强度</span>
        <span class="small" id="pw-label" style="font-weight:700"></span>
      </div>
      <div style="height:8px;border-radius:999px;background:var(--surface-2);overflow:hidden">
        <div id="pw-bar" style="height:100%;width:0;transition:width .3s var(--ease),background .3s var(--ease)"></div>
      </div>
      <p class="small muted" id="pw-entropy" style="margin-top:6px"></p>
    </div>
    <div class="row" style="align-items:center;gap:14px">
      <div class="col grow">
        <label class="field__label" for="pw-len">长度：<b id="pw-lenval">16</b></label>
        <input class="range" id="pw-len" type="range" min="4" max="64" value="16" />
      </div>
      <button class="btn btn--primary" id="pw-gen" type="button">重新生成</button>
    </div>
    <div class="chips">
      <label class="chip"><input type="checkbox" id="pw-upper" checked class="hidden">大写 A–Z</label>
      <label class="chip"><input type="checkbox" id="pw-lower" checked class="hidden">小写 a–z</label>
      <label class="chip"><input type="checkbox" id="pw-digit" checked class="hidden">数字 0–9</label>
      <label class="chip"><input type="checkbox" id="pw-symbol" class="hidden">符号 !@#</label>
      <label class="chip"><input type="checkbox" id="pw-ambig" class="hidden">排除易混淆</label>
    </div>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const out = $("#pw-out");
  const bar = $("#pw-bar");
  const label = $("#pw-label");
  const entropyEl = $("#pw-entropy");
  const len = $("#pw-len");
  const lenVal = $("#pw-lenval");
  const boxes = ["upper", "lower", "digit", "symbol", "ambig"].map((k) => $("#pw-" + k));

  // 点击整块 chip 切换（label 原生转发到隐藏的 checkbox），并高亮
  boxes.forEach((cb) => {
    const chip = cb.closest(".chip");
    const sync = () => chip.classList.toggle("is-active", cb.checked);
    cb.addEventListener("change", () => { sync(); run(); });
    sync();
  });

  function opts() {
    return {
      length: Number(len.value),
      upper: $("#pw-upper").checked,
      lower: $("#pw-lower").checked,
      digit: $("#pw-digit").checked,
      symbol: $("#pw-symbol").checked,
      noAmbig: $("#pw-ambig").checked,
    };
  }

  function run() {
    const o = opts();
    const res = generate(o);
    out.textContent = res.pwd || "请至少选择一种字符类型";
    const entropy = res.pool ? Math.round(o.length * Math.log2(res.pool)) : 0;
    const st = strength(entropy);
    bar.style.width = st.pct + "%";
    bar.style.background = st.color;
    label.textContent = res.pool ? st.label : "—";
    label.style.color = st.color;
    entropyEl.textContent = res.pool ? `约 ${entropy} 位熵 · 字符集 ${res.pool} 种` : "";
  }

  len.addEventListener("input", () => { lenVal.textContent = len.value; run(); });
  $("#pw-gen").addEventListener("click", run);
  $("#pw-copy").addEventListener("click", async (e) => {
    try {
      await navigator.clipboard.writeText(out.textContent);
      e.currentTarget.classList.add("copied");
      e.currentTarget.textContent = "已复制";
      setTimeout(() => { e.currentTarget.classList.remove("copied"); e.currentTarget.textContent = "复制"; }, 1400);
    } catch { e.currentTarget.textContent = "复制失败"; }
  });

  run();
}
