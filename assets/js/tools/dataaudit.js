/* 数据验真 —— 表格数据与汇总统计的本地统计取证检查 */

import { analyzeTable, analyzeSummary } from "./dataaudit-core.js";

const LEVEL_TEXT = {
  ok: "正常",
  warn: "可疑",
  risk: "高风险",
  na: "不适用",
};

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function badge(level) {
  const lv = LEVEL_TEXT[level] ? level : "na";
  return `<span class="da-badge da-badge--${lv}">${LEVEL_TEXT[lv]}</span>`;
}

function checkCard(c) {
  return `
    <div class="da-check">
      <div class="da-check__head">
        <span class="da-check__title">${escapeHtml(c.title)}</span>
        ${badge(c.level)}
      </div>
      <div class="da-check__summary">${escapeHtml(c.summary)}</div>
      ${c.detail ? `<div class="small muted">${escapeHtml(c.detail)}</div>` : ""}
    </div>`;
}

function renderTableResult(r) {
  if (!r.headers.length) {
    return `<p class="small muted">未解析到数据。请粘贴带表头的 CSV / TSV 文本，或上传 .csv / .tsv 文件。</p>`;
  }
  const parts = [];
  parts.push(`
    <div class="da-group">
      <div class="da-group__head">
        <span class="da-group__name">整表概览</span>
        <span class="small muted">${r.rowCount} 行 · ${r.headers.length} 列 · ${r.columns.length} 个数值列</span>
      </div>
      ${checkCard(r.duplicateRows)}
    </div>`);

  for (const col of r.columns) {
    parts.push(`
      <div class="da-group">
        <div class="da-group__head">
          <span class="da-group__name">列：${escapeHtml(col.name)}</span>
          <span class="small muted">数值 ${col.numericCount}/${col.total}</span>
        </div>
        ${col.checks.map(checkCard).join("")}
      </div>`);
  }

  if (!r.columns.length) {
    parts.push(
      `<p class="small muted">没有可做数值检查的列：每列需要数值占比 ≥ 80% 且至少 5 个数值。</p>`
    );
  }
  if (r.skippedNonNumeric.length) {
    parts.push(
      `<p class="da-skipped">已跳过的非数值列：${escapeHtml(r.skippedNonNumeric.join("、"))}</p>`
    );
  }
  return parts.join("");
}

function renderSummaryResult(r) {
  if (!r.results.length && !r.skipped.length) {
    return `<p class="small muted">未解析到汇总行。每行请输入 <code>均值 标准差 N</code>（可加第 4 列小数位数），或 <code>百分比 N</code>。</p>`;
  }
  const parts = r.results.map(
    (row) => `
      <div class="da-group">
        <div class="da-group__head">
          <span class="da-group__name">第 ${row.line} 行 · ${row.type === "summary" ? "均值 / 标准差 / N" : "百分比 / N"}</span>
        </div>
        ${row.checks.map(checkCard).join("")}
      </div>`
  );
  if (r.skipped.length) {
    parts.push(
      `<p class="da-skipped">已跳过无法解析的行：${r.skipped
        .map((s) => `第 ${s.line} 行「${escapeHtml(s.text)}」`)
        .join("；")}</p>`
    );
  }
  return parts.join("");
}

export function mount(root) {
  root.innerHTML = `
  <div class="stack">
    <div class="panel stack">
      <span class="panel__title">数据验真</span>
      <div class="da-disclaimer">
        统计检验只能提供<strong>线索</strong>，不等于造假证据。小样本、量表取整、四舍五入、人工抄录、自然截断都可能造成误报；请结合原始记录与数据来源综合判断。所有数据仅在浏览器本地处理，不会上传。
      </div>
      <div class="da-tabs" role="tablist">
        <button class="da-tab is-active" data-tab="table" role="tab" aria-selected="true" type="button">表格数据</button>
        <button class="da-tab" data-tab="summary" role="tab" aria-selected="false" type="button">汇总统计</button>
      </div>
    </div>

    <div class="panel stack" data-panel="table">
      <div class="row row--between">
        <span class="panel__title">输入表格数据（CSV / TSV）</span>
        <div class="da-toolbar">
          <input class="da-file" id="da-file" type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain" />
          <button class="btn btn--ghost btn--sm" id="da-upload" type="button">上传文件</button>
          <button class="btn btn--ghost btn--sm" id="da-clear" type="button">清空</button>
        </div>
      </div>
      <textarea class="textarea" id="da-table-in" placeholder="粘贴带表头的 CSV / TSV，例如：&#10;name,score&#10;a,12.34&#10;b,15.60&#10;c,18.02"></textarea>
      <div class="da-toolbar">
        <button class="btn btn--primary" id="da-table-run" type="button">开始查验</button>
        <span class="small muted" id="da-table-msg"></span>
      </div>
    </div>

    <div class="panel stack" data-panel="summary" hidden>
      <span class="panel__title">输入汇总统计</span>
      <textarea class="textarea" id="da-summary-in" placeholder="每行一条：&#10;3.33 1.2 30        （均值 标准差 N）&#10;2.5 0.5 10 1      （第 4 列可选：均值小数位数）&#10;33.3 30           （百分比 N）"></textarea>
      <div class="da-toolbar">
        <button class="btn btn--primary" id="da-summary-run" type="button">开始查验</button>
        <span class="small muted" id="da-summary-msg"></span>
      </div>
    </div>

    <div class="panel stack" id="da-result-panel" hidden>
      <div class="row row--between">
        <span class="panel__title">查验结果</span>
        <span class="small muted" id="da-result-meta"></span>
      </div>
      <div class="da-result" id="da-result"></div>
    </div>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const tableIn = $("#da-table-in");
  const summaryIn = $("#da-summary-in");
  const tableMsg = $("#da-table-msg");
  const summaryMsg = $("#da-summary-msg");
  const resultPanel = $("#da-result-panel");
  const resultEl = $("#da-result");
  const resultMeta = $("#da-result-meta");
  const fileInput = $("#da-file");

  let activeTab = "table";

  function setMsg(el, text, bad = false) {
    el.textContent = text;
    el.style.color = bad ? "var(--danger)" : "var(--muted)";
  }

  function switchTab(tab) {
    activeTab = tab;
    root.querySelectorAll(".da-tab").forEach((btn) => {
      const on = btn.dataset.tab === tab;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    root.querySelectorAll("[data-panel]").forEach((p) => {
      p.hidden = p.dataset.panel !== tab;
    });
    resultPanel.hidden = true;
    resultEl.innerHTML = "";
    resultMeta.textContent = "";
  }

  root.querySelectorAll(".da-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  function runTable() {
    const text = tableIn.value;
    if (!text.trim()) {
      setMsg(tableMsg, "请先粘贴或上传数据", true);
      return;
    }
    let res;
    try {
      res = analyzeTable(text);
    } catch (err) {
      setMsg(tableMsg, `解析失败：${err.message}`, true);
      return;
    }
    setMsg(tableMsg, "");
    resultPanel.hidden = false;
    resultMeta.textContent = `${res.rowCount} 行 · ${res.headers.length} 列`;
    resultEl.innerHTML = renderTableResult(res);
  }

  function runSummary() {
    const text = summaryIn.value;
    if (!text.trim()) {
      setMsg(summaryMsg, "请先粘贴汇总统计", true);
      return;
    }
    let res;
    try {
      res = analyzeSummary(text);
    } catch (err) {
      setMsg(summaryMsg, `解析失败：${err.message}`, true);
      return;
    }
    setMsg(summaryMsg, "");
    resultPanel.hidden = false;
    resultMeta.textContent = `${res.results.length} 条有效记录${res.skipped.length ? ` · 跳过 ${res.skipped.length} 行` : ""}`;
    resultEl.innerHTML = renderSummaryResult(res);
  }

  $("#da-table-run").addEventListener("click", runTable);
  $("#da-summary-run").addEventListener("click", runSummary);

  $("#da-clear").addEventListener("click", () => {
    tableIn.value = "";
    setMsg(tableMsg, "");
    resultPanel.hidden = true;
    resultEl.innerHTML = "";
    resultMeta.textContent = "";
  });

  $("#da-upload").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try {
      tableIn.value = await file.text();
      setMsg(tableMsg, `已读取 ${file.name}`);
      runTable();
    } catch (err) {
      setMsg(tableMsg, `读取文件失败：${err.message}`, true);
    } finally {
      fileInput.value = "";
    }
  });

  return () => {
    fileInput.value = "";
  };
}
