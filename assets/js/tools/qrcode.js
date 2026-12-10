/* 二维码生成 —— 输入文本/链接生成二维码（二维码库已本地内置，离线可用） */

const CDNS = [
  "assets/vendor/qrcode.min.js",
  "https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js",
  "https://unpkg.com/qrcodejs@1.0.0/qrcode.min.js",
];

let libPromise = null;
function loadLib() {
  if (window.QRCode) return Promise.resolve(window.QRCode);
  if (libPromise) return libPromise;
  libPromise = new Promise((resolve, reject) => {
    let i = 0;
    const next = () => {
      if (i >= CDNS.length) { reject(new Error("无法加载二维码库，请检查网络后重试")); return; }
      const s = document.createElement("script");
      s.src = CDNS[i++];
      s.onload = () => (window.QRCode ? resolve(window.QRCode) : next());
      s.onerror = next;
      document.head.appendChild(s);
    };
    next();
  });
  return libPromise;
}

export function mount(root) {
  root.innerHTML = `
  <div class="stack">
    <div class="panel stack">
      <div class="col">
        <label class="field__label" for="qr-text">内容</label>
        <textarea class="textarea" id="qr-text" style="min-height:96px" placeholder="输入网址、文本、Wi-Fi 信息等…">https://conghangdaola.com/</textarea>
      </div>
      <div class="row" style="gap:16px">
        <div class="col">
          <label class="field__label" for="qr-size">尺寸</label>
          <select class="select" id="qr-size">
            ${[128, 192, 256, 320, 512].map((s) => `<option value="${s}" ${s === 256 ? "selected" : ""}>${s} × ${s}</option>`).join("")}
          </select>
        </div>
        <div class="col">
          <label class="field__label" for="qr-ec">容错级别</label>
          <select class="select" id="qr-ec">
            <option value="L">L（约 7%）</option>
            <option value="M" selected>M（约 15%）</option>
            <option value="Q">Q（约 25%）</option>
            <option value="H">H（约 30%）</option>
          </select>
        </div>
        <div class="col">
          <label class="field__label" for="qr-dark">前景色</label>
          <input class="color-input" id="qr-dark" type="color" value="#16150f" />
        </div>
        <div class="col">
          <label class="field__label" for="qr-light">背景色</label>
          <input class="color-input" id="qr-light" type="color" value="#ffffff" />
        </div>
        <button class="btn btn--primary" id="qr-gen" type="button" style="height:42px">生成二维码</button>
      </div>
      <p class="small muted" id="qr-msg" role="status"></p>
    </div>

    <div class="panel" style="display:grid;place-items:center;gap:16px;min-height:320px">
      <div id="qr-stage" style="display:grid;place-items:center;padding:18px;background:#fff;border-radius:14px;border:1px solid var(--line)">
        <span class="muted small">二维码将显示在这里</span>
      </div>
      <button class="btn btn--ghost" id="qr-dl" type="button" disabled>⬇ 下载 PNG</button>
    </div>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const txt = $("#qr-text"), stage = $("#qr-stage"), msg = $("#qr-msg"), dl = $("#qr-dl");
  let currentCanvas = null;
  let currentImg = null;

  function note(s, bad = false) {
    msg.textContent = s;
    msg.style.color = bad ? "var(--danger)" : "var(--muted)";
  }

  async function generate() {
    const text = txt.value;
    if (!text.trim()) { note("请输入内容", true); return; }
    note("正在生成…");
    const btn = $("#qr-gen");
    btn.disabled = true;
    try {
      const QRCode = await loadLib();
      const size = Number($("#qr-size").value);
      const holder = document.createElement("div");
      holder.style.margin = "0 auto";
      new QRCode(holder, {
        text,
        width: size,
        height: size,
        colorDark: $("#qr-dark").value,
        colorLight: $("#qr-light").value,
        correctLevel: QRCode.CorrectLevel[$("#qr-ec").value],
      });
      currentCanvas = holder.querySelector("canvas");
      currentImg = holder.querySelector("img");
      if (!currentCanvas && !currentImg) throw new Error("二维码生成失败");
      stage.innerHTML = "";
      // qrcodejs 会同时生成 canvas 与 img，并对其中之一设置 display:none。
      // 优先使用可见的那个，必要时强制显示，避免出现空白。
      const shown = currentImg || currentCanvas;
      if (shown) shown.style.display = "block";
      stage.appendChild(shown);
      dl.disabled = false;
      note("生成完成");
    } catch (err) {
      note(err.message || "生成失败", true);
    } finally {
      btn.disabled = false;
    }
  }

  $("#qr-gen").addEventListener("click", generate);
  dl.addEventListener("click", () => {
    const href = currentCanvas ? currentCanvas.toDataURL("image/png") : (currentImg && currentImg.src);
    if (!href) return;
    const a = document.createElement("a");
    a.href = href;
    a.download = "qrcode.png";
    a.click();
  });
}
