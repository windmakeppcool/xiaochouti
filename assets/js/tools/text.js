/* 文本工具 —— 统计 / 大小写 / 去重 / JSON / 编码 */

export function mount(root) {
  root.innerHTML = `
  <div class="stack">
    <div class="panel stack">
      <div class="row row--between">
        <span class="panel__title">输入</span>
        <div class="inline">
          <button class="btn btn--ghost btn--sm" id="tx-clear" type="button">清空</button>
          <button class="btn btn--ghost btn--sm" id="tx-swap" type="button">↑↓ 输出转输入</button>
        </div>
      </div>
      <textarea class="textarea" id="tx-in" placeholder="在这里粘贴或输入文本…"></textarea>
      <div class="stat-row" id="tx-stats"></div>
    </div>

    <div class="panel stack">
      <span class="panel__title">操作</span>
      <div class="chips">
        <button class="chip" data-op="upper" type="button">全大写</button>
        <button class="chip" data-op="lower" type="button">全小写</button>
        <button class="chip" data-op="title" type="button">首字母大写</button>
        <button class="chip" data-op="reverse" type="button">倒序</button>
        <button class="chip" data-op="trim" type="button">去首尾空格</button>
        <button class="chip" data-op="uniquelines" type="button">行去重</button>
        <button class="chip" data-op="dropempty" type="button">删空行</button>
        <button class="chip" data-op="sortlines" type="button">行排序</button>
        <button class="chip" data-op="jsonfmt" type="button">JSON 格式化</button>
        <button class="chip" data-op="jsonmin" type="button">JSON 压缩</button>
        <button class="chip" data-op="b64enc" type="button">Base64 编码</button>
        <button class="chip" data-op="b64dec" type="button">Base64 解码</button>
        <button class="chip" data-op="urlenc" type="button">URL 编码</button>
        <button class="chip" data-op="urldec" type="button">URL 解码</button>
      </div>
      <p class="small muted" id="tx-msg"></p>
    </div>

    <div class="panel stack">
      <div class="row row--between">
        <span class="panel__title">输出</span>
        <button class="btn btn--ghost btn--sm copy-btn" id="tx-copy" type="button">复制结果</button>
      </div>
      <textarea class="textarea" id="tx-out" placeholder="处理结果会显示在这里…"></textarea>
    </div>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const inp = $("#tx-in"), out = $("#tx-out"), statsEl = $("#tx-stats"), msg = $("#tx-msg");

  function stats() {
    const t = inp.value;
    const noSpace = t.replace(/\s/g, "");
    const words = t.trim() ? t.trim().split(/\s+/).length : 0;
    const lines = t ? t.split(/\r?\n/).length : 0;
    const paras = t.trim() ? t.trim().split(/\n\s*\n/).length : 0;
    const cjk = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
    const items = [
      ["字符数", t.length], ["不含空格", noSpace.length], ["词数", words],
      ["行数", lines], ["段落", paras], ["中文字", cjk],
    ];
    statsEl.innerHTML = items.map(([k, v]) => `<div class="stat"><b>${v}</b><span>${k}</span></div>`).join("");
  }

  function note(s, bad = false) {
    msg.textContent = s;
    msg.style.color = bad ? "var(--danger)" : "var(--muted)";
    setTimeout(() => { if (msg.textContent === s) msg.textContent = ""; }, 2600);
  }

  const OPS = {
    upper: (t) => t.toUpperCase(),
    lower: (t) => t.toLowerCase(),
    title: (t) => t.toLowerCase().replace(/(^|\s|[-_])(\p{L})/gu, (m, p, c) => p + c.toUpperCase()),
    reverse: (t) => [...t].reverse().join(""),
    trim: (t) => t.split(/\r?\n/).map((l) => l.trim()).join("\n").trim(),
    uniquelines: (t) => [...new Set(t.split(/\r?\n/))].join("\n"),
    dropempty: (t) => t.split(/\r?\n/).filter((l) => l.trim() !== "").join("\n"),
    sortlines: (t) => t.split(/\r?\n/).sort((a, b) => a.localeCompare(b, "zh")).join("\n"),
    jsonfmt: (t) => JSON.stringify(JSON.parse(t), null, 2),
    jsonmin: (t) => JSON.stringify(JSON.parse(t)),
    b64enc: (t) => btoa(unescape(encodeURIComponent(t))),
    b64dec: (t) => decodeURIComponent(escape(atob(t.trim()))),
    urlenc: (t) => encodeURIComponent(t),
    urldec: (t) => decodeURIComponent(t),
  };

  root.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-op]");
    if (!btn) return;
    if (!inp.value) { note("请先输入文本", true); return; }
    try {
      out.value = OPS[btn.dataset.op](inp.value);
      note("已生成结果");
    } catch (err) {
      note("处理失败：" + err.message, true);
    }
  });

  inp.addEventListener("input", stats);
  $("#tx-clear").addEventListener("click", () => { inp.value = ""; out.value = ""; stats(); });
  $("#tx-swap").addEventListener("click", () => { inp.value = out.value; stats(); });
  $("#tx-copy").addEventListener("click", async (e) => {
    if (!out.value) return;
    try {
      await navigator.clipboard.writeText(out.value);
      e.currentTarget.classList.add("copied");
      e.currentTarget.textContent = "已复制";
      setTimeout(() => { e.currentTarget.classList.remove("copied"); e.currentTarget.textContent = "复制结果"; }, 1400);
    } catch { note("复制失败", true); }
  });

  stats();
}
