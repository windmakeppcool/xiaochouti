/* 数据验真 —— 纯函数核心（无 DOM，可在 node 中直接测试） */

/* ---------------- 结果构造 ---------------- */

function result(id, title, level, summary, detail = "", metrics = {}) {
  return { id, title, level, summary, detail, metrics };
}

function fmtP(p) {
  if (!Number.isFinite(p)) return "—";
  if (p < 0.001) return "<0.001";
  return p.toFixed(3);
}

/* ---------------- 解析与数值基础 ---------------- */

export function parseTable(text) {
  if (typeof text !== "string") return { headers: [], rows: [] };
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = clean.split("\n").filter((l) => l.trim() !== "");
  if (lines.length === 0) return { headers: [], rows: [] };

  const first = lines[0];
  const tabs = (first.match(/\t/g) || []).length;
  const semis = (first.match(/;/g) || []).length;
  const commas = (first.match(/,/g) || []).length;
  let delim = ",";
  if (tabs > 0 && tabs >= commas && tabs >= semis) delim = "\t";
  else if (semis > commas) delim = ";";

  const parseLine = (line) => {
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        out.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };

  const headers = parseLine(first).map((h) => h.trim());
  const rows = lines.slice(1).map((line) => {
    const cells = parseLine(line);
    while (cells.length < headers.length) cells.push("");
    return cells.slice(0, headers.length);
  });
  return { headers, rows };
}

export function extractNumeric(values) {
  const total = values.length;
  const numbers = [];
  for (const v of values) {
    if (typeof v === "number") {
      if (Number.isFinite(v)) numbers.push(v);
      continue;
    }
    const s = String(v ?? "").trim();
    if (s === "") continue;
    if (s.includes(",")) continue;
    const n = Number(s);
    if (Number.isFinite(n)) numbers.push(n);
  }
  return { numbers, total, ratio: total ? numbers.length / total : 0 };
}

export function decimalPlaces(value) {
  let s = typeof value === "number" ? String(value) : String(value ?? "").trim();
  if (s === "" || s === "NaN" || !Number.isFinite(Number(s))) return 0;
  s = s.replace(/^[+-]/, "");
  const m = s.match(/^(\d+)(?:\.(\d+))?e([+-]?\d+)$/i);
  if (m) {
    const fracLen = m[2] ? m[2].length : 0;
    const exp = Number(m[3]);
    return Math.min(6, Math.max(0, fracLen - exp));
  }
  const dot = s.indexOf(".");
  if (dot === -1) return 0;
  return Math.min(6, s.length - dot - 1);
}

export function lastDigit(value) {
  if (!Number.isFinite(value)) return null;
  const s = Math.abs(value).toString();
  const m = s.match(/^(\d+)(?:\.(\d+))?e([+-]?\d+)$/i);
  if (m) {
    const exp = Number(m[3]);
    if (exp >= 1) return 0;
    const digits = (m[1] + (m[2] || "")).replace(/0+$/, "");
    return digits ? Number(digits[digits.length - 1]) : 0;
  }
  const digits = s.replace(/\./g, "").replace(/[^0-9]/g, "");
  return digits ? Number(digits[digits.length - 1]) : 0;
}

function firstDigit(value) {
  const s = Math.abs(value).toString();
  const m = s.match(/^(\d+)(?:\.(\d+))?e([+-]?\d+)$/i);
  const digits = m ? m[1] + (m[2] || "") : s.replace(/\./g, "");
  for (const ch of digits) {
    if (ch >= "1" && ch <= "9") return Number(ch);
  }
  return 0;
}

/* ---------------- 统计分布辅助 ---------------- */

export function mean(nums) {
  if (!nums.length) return NaN;
  let s = 0;
  for (const x of nums) s += x;
  return s / nums.length;
}

export function std(nums, sample = false) {
  const n = nums.length;
  if (n === 0 || (sample && n < 2)) return NaN;
  const m = mean(nums);
  let ss = 0;
  for (const x of nums) ss += (x - m) * (x - m);
  return Math.sqrt(ss / (sample ? n - 1 : n));
}

function logGamma(x) {
  const cof = [
    76.18009172947146, -86.50532032941677, 24.01409824083091,
    -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let y = x;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (let j = 0; j < 6; j++) ser += cof[j] / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}

/* 正则化上不完全伽马 Q(a, x) */
function gammaQ(a, x) {
  if (!(a > 0) || !(x > 0)) return 1;
  if (x < a + 1) {
    // 级数求 P，再取 Q = 1 - P
    let ap = a;
    let sum = 1 / a;
    let del = sum;
    for (let i = 0; i < 300; i++) {
      ap++;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * 1e-14) break;
    }
    const p = sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
    return Math.max(0, Math.min(1, 1 - p));
  }
  // 连分式
  const FPMIN = 1e-300;
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i <= 300; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  const q = Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
  return Math.max(0, Math.min(1, q));
}

export function chiSquareUpperP(x, df) {
  if (!Number.isFinite(x) || !Number.isFinite(df) || df <= 0) return 1;
  if (x <= 0) return 1;
  return gammaQ(df / 2, x / 2);
}

export function erfc(x) {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * z);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
    t;
  const r = poly * Math.exp(-z * z);
  return x >= 0 ? r : 2 - r;
}

export function zTwoSidedP(z) {
  if (!Number.isFinite(z)) return 0;
  return Math.max(0, Math.min(1, erfc(Math.abs(z) / Math.SQRT2)));
}

export function chiSquareUniform(counts, expected) {
  const k = counts.length;
  const total = counts.reduce((a, b) => a + b, 0);
  const exp = expected || counts.map(() => total / k);
  let chi2 = 0;
  for (let i = 0; i < k; i++) {
    if (exp[i] > 0) chi2 += ((counts[i] - exp[i]) ** 2) / exp[i];
  }
  const df = Math.max(1, k - 1);
  return { chi2, df, p: chiSquareUpperP(chi2, df) };
}

/* ---------------- 表格数据检查项 ---------------- */

export function checkTerminalDigits(nums) {
  const title = "末位数字分布";
  const n = nums.length;
  if (n < 30) {
    return result("terminal", title, "na", `样本量不足（n=${n}，至少需要 30 个数值）`, "末位数字检验需要足够样本才能判断分布是否异常。");
  }
  const counts = Array(10).fill(0);
  let used = 0;
  for (const x of nums) {
    const d = lastDigit(x);
    if (d !== null) {
      counts[d]++;
      used++;
    }
  }
  if (used < 30) {
    return result("terminal", title, "na", `有效数值不足（n=${used}，至少需要 30 个）`, "无法提取足够的末位数字。");
  }
  const chi = chiSquareUniform(counts);
  const share05 = (counts[0] + counts[5]) / used;
  const z = (share05 - 0.2) / Math.sqrt((0.2 * 0.8) / used);
  const p05 = zTwoSidedP(z);
  let level = "ok";
  if (chi.p < 0.01 || share05 > 0.35) level = "risk";
  else if (chi.p < 0.05 || share05 > 0.3) level = "warn";
  return result(
    "terminal",
    title,
    level,
    `χ²=${chi.chi2.toFixed(2)}（df=9），p=${fmtP(chi.p)}；末位为 0 或 5 的占比 ${(share05 * 100).toFixed(1)}%（期望 20%，p=${fmtP(p05)}）`,
    "真实测量数据的末位数字通常近似均匀；若分布过于均匀或大量集中在 0/5，可能是人工填写或凑整。",
    { counts, chi2: chi.chi2, p: chi.p, share05, p05 }
  );
}

export function checkBenford(nums) {
  const title = "首位数字本福特定律";
  const positives = nums.filter((x) => x > 0 && Number.isFinite(x));
  const n = positives.length;
  if (n < 50) {
    return result("benford", title, "na", `正数样本量不足（n=${n}，至少需要 50 个）`, "本福特定律检验需要较大样本。");
  }
  const min = Math.min(...positives);
  const max = Math.max(...positives);
  if (min > 0 && max / min < 10) {
    return result("benford", title, "na", `数据未跨数量级（max/min=${(max / min).toFixed(2)} < 10）`, "本福特定律只适用于跨数量级分布的数据。");
  }
  const counts = Array(9).fill(0);
  for (const x of positives) {
    const d = firstDigit(x);
    if (d >= 1 && d <= 9) counts[d - 1]++;
  }
  const expectedP = Array.from({ length: 9 }, (_, i) => Math.log10(1 + 1 / (i + 1)));
  const expected = expectedP.map((p) => p * n);
  let chi2 = 0;
  let mad = 0;
  for (let i = 0; i < 9; i++) {
    chi2 += ((counts[i] - expected[i]) ** 2) / expected[i];
    mad += Math.abs(counts[i] / n - expectedP[i]);
  }
  mad /= 9;
  const p = chiSquareUpperP(chi2, 8);
  let level = "ok";
  if (mad > 0.015 || p < 0.01) level = "risk";
  else if (mad > 0.012 || p < 0.05) level = "warn";
  return result(
    "benford",
    title,
    level,
    `χ²=${chi2.toFixed(2)}（df=8），p=${fmtP(p)}；MAD=${mad.toFixed(4)}`,
    "本福特定律适用于跨数量级、自然产生的数据（如金额、人口、测量值）；不适用于受人为范围限制或非自然生成的数据，偏离不一定代表造假。",
    { counts, chi2, p, mad }
  );
}

export function checkDuplicates(nums) {
  const title = "重复值";
  const n = nums.length;
  if (n < 5) {
    return result("duplicates", title, "na", `样本量不足（n=${n}，至少需要 5 个数值）`, "样本过少无法判断重复模式。");
  }
  const freq = new Map();
  for (const x of nums) freq.set(x, (freq.get(x) || 0) + 1);
  const unique = freq.size;
  const dupRate = 1 - unique / n;
  let maxCount = 0;
  let maxValue = null;
  for (const [v, c] of freq) {
    if (c > maxCount) {
      maxCount = c;
      maxValue = v;
    }
  }
  const maxShare = maxCount / n;
  let level = "ok";
  if (dupRate > 0.5 || maxShare > 0.3) level = "risk";
  else if (dupRate > 0.3 || maxShare > 0.15) level = "warn";
  return result(
    "duplicates",
    title,
    level,
    `重复值占比 ${(dupRate * 100).toFixed(1)}%；最高频值 ${maxValue} 出现 ${maxCount} 次（${(maxShare * 100).toFixed(1)}%）`,
    "测量数据中出现大量重复值可能来自复制粘贴、重复录入或数据模板。",
    { unique, dupRate, maxCount, maxValue, maxShare }
  );
}

export function checkDuplicateRows(rows) {
  const title = "重复行";
  const n = rows.length;
  if (n < 3) {
    return result("dup-rows", title, "na", `行数不足（${n} 行，至少需要 3 行）`, "行数过少无法判断重复行。");
  }
  const freq = new Map();
  for (const row of rows) {
    const key = row.join("\u0001");
    freq.set(key, (freq.get(key) || 0) + 1);
  }
  const dupRate = 1 - freq.size / n;
  let level = "ok";
  if (dupRate > 0.2) level = "risk";
  else if (dupRate > 0.05) level = "warn";
  return result(
    "dup-rows",
    title,
    level,
    `重复行占比 ${(dupRate * 100).toFixed(1)}%（${n - freq.size}/${n} 行为重复行）`,
    "整行完全相同可能是复制粘贴或重复录入。",
    { dupRate, uniqueRows: freq.size }
  );
}

export function checkDecimalPlaces(nums) {
  const title = "小数位分布";
  const n = nums.length;
  if (n < 10) {
    return result("decimals", title, "na", `样本量不足（n=${n}，至少需要 10 个数值）`, "样本过少无法判断小数位模式。");
  }
  let intCount = 0;
  let dp1 = 0;
  let dp2 = 0;
  let dpMore = 0;
  for (const x of nums) {
    const d = decimalPlaces(x);
    if (d === 0) intCount++;
    else if (d === 1) dp1++;
    else if (d === 2) dp2++;
    else dpMore++;
  }
  const intShare = intCount / n;
  const dp2Share = dp2 / n;
  let level = "ok";
  if (dp2Share > 0.8 || intShare > 0.6) level = "risk";
  else if (dp2Share > 0.6 || intShare > 0.4) level = "warn";
  return result(
    "decimals",
    title,
    level,
    `整数 ${(intShare * 100).toFixed(0)}%，1 位小数 ${((dp1 / n) * 100).toFixed(0)}%，2 位小数 ${((dp2 / n) * 100).toFixed(0)}%，>2 位 ${((dpMore / n) * 100).toFixed(0)}%`,
    "真实数据的小数位通常参差不齐；大量恰好两位小数或整数值可能来自手工整理、凑数或统一四舍五入。",
    { intShare, dp1Share: dp1 / n, dp2Share, dpMoreShare: dpMore / n }
  );
}

export function checkDistribution(nums) {
  const title = "分布形态";
  const n = nums.length;
  if (n < 30) {
    return result("distribution", title, "na", `样本量不足（n=${n}，至少需要 30 个数值）`, "样本过少无法做分布形态检查。");
  }
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  if (max === min) {
    return result("distribution", title, "warn", `所有数值相同（均为 ${min}），方差为 0`, "数值完全没有变化，可能来自占位数据或录入错误。", {
      chi2: 0,
      p: 1,
      cv: 0,
    });
  }
  const counts = Array(10).fill(0);
  for (const x of nums) {
    const idx = Math.min(9, Math.floor(((x - min) / (max - min)) * 10));
    counts[idx]++;
  }
  const chi = chiSquareUniform(counts);
  const m = mean(nums);
  const sd = std(nums);
  const cv = m !== 0 ? sd / Math.abs(m) : Infinity;
  let level = "ok";
  if (chi.p > 0.999 && n >= 50) level = "risk";
  else if (chi.p > 0.99 || cv < 0.05) level = "warn";
  return result(
    "distribution",
    title,
    level,
    `10 分箱 χ²=${chi.chi2.toFixed(2)}（df=9），p=${fmtP(chi.p)}；变异系数 CV=${Number.isFinite(cv) ? cv.toFixed(3) : "∞"}`,
    "分箱过于均匀（p 接近 1）或变异系数过低，可能是人为均匀分布或模板生成；自然数据通常有噪声。",
    { counts, chi2: chi.chi2, p: chi.p, cv }
  );
}

/* ---------------- 汇总统计检查 ---------------- */

export function grimTest(meanValue, sd, n, decimals = 2) {
  const title = "GRIM 检验";
  if (
    !Number.isFinite(meanValue) ||
    !Number.isInteger(n) ||
    n <= 0 ||
    !Number.isInteger(decimals) ||
    decimals < 0
  ) {
    return result("grim", title, "na", "参数无效（需要有限均值、正整数样本量与小数位数）", "无法执行 GRIM 检验。");
  }
  const tol = 0.5 * Math.pow(10, -decimals);
  const product = meanValue * n;
  const nearest = Math.round(product);
  const diff = Math.abs(product - nearest);
  const tolerance = n * tol;
  const pass = diff <= tolerance + 1e-9;
  return result(
    "grim",
    title,
    pass ? "ok" : "risk",
    `均值 × N = ${product.toFixed(decimals + 2)}，最接近整数 ${nearest}（偏差 ${diff.toFixed(4)}，容差 ${tolerance.toFixed(4)}）`,
    pass
      ? "均值与样本量在舍入容差内相容。"
      : "均值 × 样本量不是整数且超出舍入误差：若均值与 N 如实报告，这在数学上不可能（GRIM 不通过）。",
    { product, nearest, diff, tolerance }
  );
}

export function percentTest(pct, n, decimals = 1) {
  const title = "百分比一致性";
  if (
    !Number.isFinite(pct) ||
    !Number.isInteger(n) ||
    n <= 0 ||
    !Number.isInteger(decimals) ||
    decimals < 0
  ) {
    return result("percent", title, "na", "参数无效（需要有限百分比与正整数样本量）", "无法执行百分比一致性检查。");
  }
  const tol = 0.5 * Math.pow(10, -decimals);
  const count = (pct * n) / 100;
  const nearest = Math.round(count);
  const diff = Math.abs(count - nearest);
  const tolerance = (n * tol) / 100;
  const pass = diff <= tolerance + 1e-9;
  return result(
    "percent",
    title,
    pass ? "ok" : "risk",
    `百分比 × N / 100 = ${count.toFixed(decimals + 2)}，最接近整数 ${nearest}（偏差 ${diff.toFixed(4)}，容差 ${tolerance.toFixed(4)}）`,
    pass
      ? "百分比与样本量在舍入容差内相容。"
      : "百分比换算出的计数不是整数且超出舍入误差：若百分比与 N 如实报告，这在数学上不可能。",
    { count, nearest, diff, tolerance }
  );
}

export function spriteTest(meanValue, sd, n, decimals = 2) {
  const title = "SPRITE 检验";
  if (
    !Number.isFinite(meanValue) ||
    !Number.isFinite(sd) ||
    sd < 0 ||
    !Number.isInteger(n) ||
    n <= 0 ||
    !Number.isInteger(decimals) ||
    decimals < 0
  ) {
    return result("sprite", title, "na", "参数无效（需要有限均值、非负标准差与正整数样本量）", "无法执行 SPRITE 检验。");
  }
  const grim = grimTest(meanValue, sd, n, decimals);
  if (grim.level === "risk") {
    return result("sprite", title, "risk", `GRIM 未通过，SPRITE 无需继续：${grim.summary}`, "均值与 N 已不相容，无法构造整数型样本。", {
      ...grim.metrics,
      stage: "grim",
    });
  }
  const tol = 0.5 * Math.pow(10, -decimals);
  const sumSq = n * (sd * sd + meanValue * meanValue);
  const nearestSq = Math.round(sumSq);
  const diffSq = Math.abs(sumSq - nearestSq);
  const tolSq =
    n * (2 * sd * tol + tol * tol) + 2 * Math.abs(meanValue) * tol * n + n * tol * tol;
  if (diffSq > tolSq + 1e-9) {
    return result(
      "sprite",
      title,
      "risk",
      `平方和 = N × (SD² + 均值²) = ${sumSq.toFixed(3)}，最接近整数 ${nearestSq}（偏差 ${diffSq.toFixed(4)}，容差 ${tolSq.toFixed(4)}）`,
      "整数型量表的平方和必须是整数；该组合超出舍入误差，不存在合法的整数样本分布。",
      { sumSq, nearestSq, diffSq, tolSq, stage: "sumSq" }
    );
  }
  const k = Math.round(meanValue * n);
  const floor = Math.floor(k / n);
  const r = k - floor * n;
  const minVar = (r * (1 - r / n) ** 2 + (n - r) * (r / n) ** 2) / n;
  const sdVar = sd * sd;
  const varTol = 2 * sd * tol + tol * tol;
  if (sdVar < minVar - varTol - 1e-9) {
    return result(
      "sprite",
      title,
      "risk",
      `SD²=${sdVar.toFixed(6)} 小于该均值与 N 下整数样本的最小方差 ${minVar.toFixed(6)}`,
      "整数型样本无法达到如此小的方差：该均值、标准差与 N 的组合不可能来自整数型量表。",
      { sdVar, minVar, varTol, stage: "minVar" }
    );
  }
  return result(
    "sprite",
    title,
    "ok",
    `平方和 ${sumSq.toFixed(3)} 与最小方差下界 ${minVar.toFixed(4)} 均相容`,
    "在未给出量表量程时只检查必要条件（平方和为整数、方差下界），通过不代表分布唯一。",
    { sumSq, minVar, sdVar }
  );
}

export function parseSummaryRows(text) {
  const rows = [];
  const skipped = [];
  if (typeof text !== "string") return { rows, skipped };
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const fields = line.split(/[\s,;]+/).filter(Boolean);
    const nums = fields.map((f) => Number(f));
    if (fields.length === 2) {
      if (!nums.every((x) => Number.isFinite(x)) || nums[1] <= 0) {
        skipped.push({ line: idx + 1, text: line });
        return;
      }
      rows.push({
        line: idx + 1,
        type: "percent",
        pct: nums[0],
        n: nums[1],
        decimals: decimalPlaces(fields[0]),
      });
      return;
    }
    if (fields.length >= 3) {
      if (!nums.slice(0, 3).every((x) => Number.isFinite(x)) || nums[2] <= 0) {
        skipped.push({ line: idx + 1, text: line });
        return;
      }
      let decimals = decimalPlaces(fields[0]);
      if (fields.length >= 4 && Number.isInteger(nums[3]) && nums[3] >= 0 && nums[3] <= 6) {
        decimals = nums[3];
      }
      rows.push({
        line: idx + 1,
        type: "summary",
        mean: nums[0],
        sd: nums[1],
        n: nums[2],
        decimals,
      });
      return;
    }
    skipped.push({ line: idx + 1, text: line });
  });
  return { rows, skipped };
}

/* ---------------- 聚合入口 ---------------- */

export function analyzeTable(text) {
  const { headers, rows } = parseTable(text);
  const duplicateRows = checkDuplicateRows(rows);
  const columns = [];
  const skippedNonNumeric = [];
  headers.forEach((name, ci) => {
    const values = rows.map((r) => r[ci] ?? "");
    const { numbers, total, ratio } = extractNumeric(values);
    if (ratio >= 0.8 && numbers.length >= 5) {
      columns.push({
        name,
        numericCount: numbers.length,
        total,
        checks: [
          checkTerminalDigits(numbers),
          checkBenford(numbers),
          checkDuplicates(numbers),
          checkDecimalPlaces(numbers),
          checkDistribution(numbers),
        ],
      });
    } else {
      skippedNonNumeric.push(name);
    }
  });
  return { headers, rowCount: rows.length, duplicateRows, columns, skippedNonNumeric };
}

export function analyzeSummary(text) {
  const { rows, skipped } = parseSummaryRows(text);
  const results = rows.map((row) => ({
    line: row.line,
    type: row.type,
    checks:
      row.type === "summary"
        ? [
            grimTest(row.mean, row.sd, row.n, row.decimals),
            spriteTest(row.mean, row.sd, row.n, row.decimals),
          ]
        : [percentTest(row.pct, row.n, row.decimals)],
  }));
  return { results, skipped };
}
