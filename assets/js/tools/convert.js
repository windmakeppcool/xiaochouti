/* 单位换算 —— 常用类别即时换算 */

const CATS = {
  长度: { base: "米", units: { 毫米: 0.001, 厘米: 0.01, 米: 1, 千米: 1000, 英寸: 0.0254, 英尺: 0.3048, 码: 0.9144, 英里: 1609.344, 里: 500, 尺: 0.333333, 寸: 0.033333 } },
  重量: { base: "千克", units: { 毫克: 1e-6, 克: 0.001, 千克: 1, 吨: 1000, 磅: 0.45359237, 盎司: 0.0283495, 斤: 0.5, 两: 0.05 } },
  面积: { base: "平方米", units: { "平方毫米": 1e-6, "平方厘米": 1e-4, "平方米": 1, "平方千米": 1e6, 公顷: 1e4, 亩: 666.6667, "平方英尺": 0.092903, "平方英寸": 0.00064516 } },
  体积: { base: "升", units: { 毫升: 0.001, 升: 1, "立方米": 1000, "立方厘米": 0.001, "加仑(美)": 3.785411784, "杯": 0.2365882, "液量盎司": 0.0295735 } },
  数据: { base: "字节", units: { 比特: 0.125, 字节: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 } },
  时间: { base: "秒", units: { 毫秒: 0.001, 秒: 1, 分钟: 60, 小时: 3600, 天: 86400, 周: 604800, 年: 31536000 } },
  速度: { base: "米/秒", units: { "米/秒": 1, "千米/小时": 0.2777778, "英里/小时": 0.44704, 节: 0.514444 } },
  温度: { base: "摄氏度", units: { 摄氏度: 1, 华氏度: 1, 开尔文: 1 }, temp: true },
};

const toC = { 摄氏度: (x) => x, 华氏度: (x) => (x - 32) * 5 / 9, 开尔文: (x) => x - 273.15 };
const fromC = { 摄氏度: (x) => x, 华氏度: (x) => x * 9 / 5 + 32, 开尔文: (x) => x + 273.15 };

function fmt(n) {
  if (!isFinite(n)) return "—";
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs >= 1e9 || abs < 1e-6) return n.toExponential(4);
  const r = Number(n.toPrecision(8));
  return String(r);
}

export function mount(root) {
  root.innerHTML = `
  <div class="panel stack">
    <div class="chips" id="cv-cats">
      ${Object.keys(CATS).map((c, i) => `<button class="chip ${i === 0 ? "is-active" : ""}" data-cat="${c}" type="button">${c}</button>`).join("")}
    </div>

    <div class="convert-grid">
      <div class="col">
        <label class="field__label">从</label>
        <input class="input input--mono" id="cv-val" type="number" value="1" step="any" inputmode="decimal" />
        <select class="select" id="cv-from" style="margin-top:8px"></select>
      </div>
      <button class="btn btn--ghost" id="cv-swap" type="button" title="交换" style="height:42px">⇄</button>
      <div class="col">
        <label class="field__label">到</label>
        <div class="mono-out" id="cv-res" style="min-height:42px;font-size:clamp(18px,3vw,24px)">—</div>
        <select class="select" id="cv-to" style="margin-top:8px"></select>
      </div>
    </div>

    <div class="swatches" id="cv-all"></div>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const valEl = $("#cv-val"), fromEl = $("#cv-from"), toEl = $("#cv-to"), resEl = $("#cv-res"), allEl = $("#cv-all");
  let cat = "长度";

  function fillUnits() {
    const u = Object.keys(CATS[cat].units);
    fromEl.innerHTML = u.map((x) => `<option>${x}</option>`).join("");
    toEl.innerHTML = u.map((x) => `<option>${x}</option>`).join("");
    fromEl.selectedIndex = 0;
    toEl.selectedIndex = u.length > 1 ? 1 : 0;
  }

  function convert(v, from, to) {
    if (CATS[cat].temp) return fromC[to](toC[from](v));
    const { units } = CATS[cat];
    return v * units[from] / units[to];
  }

  function run() {
    const v = parseFloat(valEl.value);
    if (isNaN(v)) { resEl.textContent = "—"; allEl.innerHTML = ""; return; }
    const from = fromEl.value, to = toEl.value;
    resEl.textContent = fmt(convert(v, from, to));
    allEl.innerHTML = Object.keys(CATS[cat].units)
      .map((u) => `<div class="swatch" data-unit="${u}">
        <div class="swatch__meta" style="flex-direction:column;gap:2px;padding:12px 12px">
          <span style="color:var(--muted)">${u}</span>
          <b style="font-size:16px;color:var(--ink);word-break:break-all">${fmt(convert(v, from, u))}</b>
        </div>
      </div>`)
      .join("");
  }

  root.addEventListener("click", (e) => {
    const cbtn = e.target.closest("[data-cat]");
    if (cbtn) {
      cat = cbtn.dataset.cat;
      root.querySelectorAll("[data-cat]").forEach((b) => b.classList.toggle("is-active", b === cbtn));
      fillUnits();
      run();
      return;
    }
    const sw = e.target.closest("[data-unit]");
    if (sw) { toEl.value = sw.dataset.unit; run(); }
  });

  $("#cv-swap").addEventListener("click", () => {
    const a = fromEl.value; fromEl.value = toEl.value; toEl.value = a;
    run();
  });
  [valEl, fromEl, toEl].forEach((el) => el.addEventListener("input", run));

  fillUnits();
  run();
}
