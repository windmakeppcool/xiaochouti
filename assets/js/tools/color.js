/* 颜色工具 —— HEX / RGB / HSL 互转 + 配色方案 */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function normHex(h) {
  h = (h || "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(h)) h = [...h].map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return "#" + h.toLowerCase();
}
function hexToRgb(h) {
  h = normHex(h) || "#000000";
  return { r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16) };
}
const rgbToHex = (r, g, b) =>
  "#" + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("");
const toHex2 = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  const d = max - min;
  if (d) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360; s = clamp(s, 0, 100) / 100; l = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}
const hslHex = (h, s, l) => { const c = hslToRgb(h, s, l); return rgbToHex(c.r, c.g, c.b); };
const luminance = (r, g, b) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };

export function mount(root) {
  root.innerHTML = `
  <div class="stack">
    <div class="panel stack">
      <div class="row" style="align-items:center;gap:14px">
        <input class="color-input" id="cl-pick" type="color" value="#ff4d2e" title="选色" />
        <div class="col grow">
          <label class="field__label" for="cl-hex">HEX</label>
          <input class="input input--mono" id="cl-hex" value="#ff4d2e" spellcheck="false" />
        </div>
      </div>
      <div class="stat-row" id="cl-vals"></div>
    </div>
    <div class="panel stack">
      <div class="panel__head">
        <span class="panel__title">配色方案</span>
        <span class="panel__hint">点击任意色块即可复制</span>
      </div>
      <div id="cl-palette" class="stack"></div>
    </div>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const pick = $("#cl-pick"), hexInput = $("#cl-hex"), vals = $("#cl-vals"), palette = $("#cl-palette");
  let base = "#ff4d2e";

  function setBase(hex, syncPicker = true) {
    const nh = normHex(hex);
    if (!nh) return;
    base = nh;
    if (syncPicker) pick.value = nh;
    hexInput.value = nh;
    render();
  }

  function render() {
    const { r, g, b } = hexToRgb(base);
    const hsl = rgbToHsl(r, g, b);
    const cells = [
      ["HEX", base], ["RGB", `rgb(${r}, ${g}, ${b})`], ["HSL", `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`],
      ["R / G / B", `${r} / ${g} / ${b}`],
    ];
    vals.innerHTML = cells.map(([k, v]) =>
      `<div class="stat" data-copy="${v}" title="点击复制" style="cursor:pointer"><b style="font-size:16px">${v}</b><span>${k}</span></div>`
    ).join("");

    const groups = [
      ["明暗梯度", [20, 35, 50, 65, 80].map((l) => hslHex(hsl.h, hsl.s, l))],
      ["互补色", [hslHex(hsl.h + 180, hsl.s, hsl.l)]],
      ["类似色", [hslHex(hsl.h - 30, hsl.s, hsl.l), base, hslHex(hsl.h + 30, hsl.s, hsl.l)]],
      ["三角配色", [hslHex(hsl.h + 120, hsl.s, hsl.l), hslHex(hsl.h + 240, hsl.s, hsl.l)]],
    ];
    palette.innerHTML = groups.map(([name, list]) => `
      <div>
        <div class="small muted" style="margin-bottom:8px;font-weight:700">${name}</div>
        <div class="swatches">
          ${list.map((hx) => {
            const c = hexToRgb(hx);
            const dark = luminance(c.r, c.g, c.b) < 0.5;
            return `<div class="swatch" data-copy="${hx}">
              <div class="swatch__chip" style="background:${hx};display:grid;place-items:center">
                <span class="small" style="color:${dark ? "#fff" : "#16150f"};font-weight:800;opacity:.85">${hx}</span>
              </div>
            </div>`;
          }).join("")}
        </div>
      </div>`).join("");
  }

  pick.addEventListener("input", () => setBase(pick.value, false));
  hexInput.addEventListener("input", () => setBase(hexInput.value));

  root.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-copy]");
    if (!el) return;
    try {
      await navigator.clipboard.writeText(el.dataset.copy);
      const old = el.style.outline;
      el.style.outline = "2px solid var(--accent)";
      setTimeout(() => (el.style.outline = old), 500);
    } catch { /* ignore */ }
  });

  render();
}
