# 「数据验真」工具实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在「小抽屉」站点新增纯前端工具「数据验真」（`id: "dataaudit"`），支持表格数据与汇总统计两类输入的统计取证检查。

**Architecture:** 纯函数核心 `dataaudit-core.js`（无 DOM、可 `node:test` 单测）+ UI 模块 `dataaudit.js`（`mount(root)`，复用现有 `panel / stack / chip` 样式）+ 在 `app.js` 的 `TOOLS` 注册。检查统一返回 `{ id, title, level, summary, detail, metrics }`。

**Tech Stack:** 原生 ES Module、零构建、`node:test`（`node --test tests/dataaudit-core.test.mjs`）。

**Spec:** `docs/superpowers/specs/2026-12-24-dataaudit-design.md`

## Global Constraints

- 纯前端、零构建、无新增第三方依赖、数据不上传。
- 所有统计逻辑在 `dataaudit-core.js`，不得引用 DOM / `window`。
- 页面顶部必须展示「统计信号只是线索，不等于造假证据」的免责声明。
- 样本量或前提不足时检查返回 `level: "na"` 并说明原因，不得报 `ok`。
- 风险等级只用 `"ok" | "warn" | "risk" | "na"`。

## Review Focus

- 空输入 / 只有表头 / 非数值列：解析与聚合不得抛异常，应给出友好空状态或 `na`。
- 数字边界：负数、0、小数、科学计数法（`1e-5`）、带千分位/空白的单元格；末位数字与小数位提取不得产生 `NaN` 键。
- 混合列（部分单元格为空或文字）：数值比例 < 80% 时该列不参与数值检查，避免误报。
- 单行 / 极小样本（n < 阈值）：返回 `na` 并写明阈值，不能因 `n/10 = 0` 之类产生 `NaN`/`Infinity`。
- 汇总统计输入含非数字或列数不对：跳过该行并在结果中提示，不得整页崩溃。

---

### Task 1: 解析与数值基础工具

**Files:**
- Create: `assets/js/tools/dataaudit-core.js`
- Test: `tests/dataaudit-core.test.mjs`

**Interfaces:**
- Produces:
  - `parseTable(text: string) -> { headers: string[], rows: string[][] }`
  - `extractNumeric(values: string[]) -> { numbers: number[], total: number, ratio: number }`
  - `decimalPlaces(value: number | string) -> number`（整数字符串/数字返回 0，科学计数法按小数位计入并封顶 6）
  - `lastDigit(value: number) -> number | null`（取十进制表示的最末一位数字；`NaN`/非有限返回 `null`）
  - 检查结果构造：`result(id, title, level, summary, detail, metrics)`

- [ ] **Step 1: 写失败测试** `tests/dataaudit-core.test.mjs`
  - `parseTable("a,b\n1,2\n3,4")` → headers `["a","b"]`，rows 两行。
  - TSV、分号、带引号字段（`"x, y"` 与 `""` 转义）、BOM 前缀、列数不足的行补空字符串。
  - `parseTable("")` → `{ headers: [], rows: [] }`。
  - `extractNumeric(["1", " 2.5 ", "", "abc", "1,000"])`：可解析 2 个（`1`、`2.5`），`total=5`，`ratio=0.4`（千分位/空/文字不算数值，或先去掉千分位——测试固定为：`"1,000"` 视为非数值）。
  - `decimalPlaces(12)` → 0；`decimalPlaces(12.5)` → 1；`decimalPlaces("0.125")` → 3；`decimalPlaces(1e-5)` → 6（封顶）。
  - `lastDigit(12.34)` → 4；`lastDigit(12.3)` → 3；`lastDigit(-7)` → 7；`lastDigit(100)` → 0；`lastDigit(1e-5)` → 5。

- [ ] **Step 2: 运行测试确认失败**：`node --test tests/dataaudit-core.test.mjs`，预期因模块不存在或导出缺失失败。

- [ ] **Step 3: 实现** `assets/js/tools/dataaudit-core.js`：按上述签名实现，`parseTable` 先按首行中 tab / 分号 / 逗号出现次数选分隔符（tab 优先），再逐字符解析引号字段。

- [ ] **Step 4: 运行测试确认通过**：`node --test tests/dataaudit-core.test.mjs` 全部 PASS。

- [ ] **Step 5: 提交**：`git add assets/js/tools/dataaudit-core.js tests/dataaudit-core.test.mjs && git commit -m "feat(dataaudit): 解析与数值基础工具"`

---

### Task 2: 统计分布辅助函数

**Files:**
- Modify: `assets/js/tools/dataaudit-core.js`
- Test: `tests/dataaudit-core.test.mjs`

**Interfaces:**
- Produces:
  - `chiSquareUpperP(x: number, df: number) -> number`（上尾 p 值）
  - `zTwoSidedP(z: number) -> number`
  - `mean(nums: number[]) -> number`、`std(nums: number[], sample?: boolean) -> number`（默认总体标准差）
  - `chiSquareUniform(counts: number[], expected?: number[]) -> { chi2: number, df: number, p: number }`（`expected` 缺省为等概率）

- [ ] **Step 1: 写失败测试**
  - `chiSquareUpperP(0, 9)` ≈ 1；`chiSquareUpperP(21.666, 9)` ≈ 0.01（容差 0.002）；`chiSquareUpperP(16.919, 9)` ≈ 0.05（容差 0.002）。
  - `zTwoSidedP(0)` ≈ 1；`zTwoSidedP(1.96)` ≈ 0.05（容差 0.001）。
  - `chiSquareUniform([10,10,10,10])` → `chi2 = 0`、`df = 3`、`p ≈ 1`。
  - `chiSquareUniform([40,10,10,10])` → `chi2 = 45`、`p < 0.001`。
  - `std([2,4,4,4,5,5,7,9])`（总体）→ 2。

- [ ] **Step 2: 运行确认失败。**

- [ ] **Step 3: 实现**：`chiSquareUpperP` 用正则化上不完全伽马 `Q(df/2, x/2)`（级数 + 连分式）；`zTwoSidedP` 用 `erfc(|z|/√2)`（Abramowitz–Stegun 7.1.26 近似）。边界：`x<=0` 返回 1；`df<=0` 返回 1。

- [ ] **Step 4: 运行确认通过。**

- [ ] **Step 5: 提交**：`git commit -m "feat(dataaudit): 卡方与 z 检验 p 值辅助函数"`

---

### Task 3: 表格数据检查项

**Files:**
- Modify: `assets/js/tools/dataaudit-core.js`
- Test: `tests/dataaudit-core.test.mjs`

**Interfaces:**
- Consumes: Task 1、Task 2 的导出。
- Produces（均返回 `{ id, title, level, summary, detail, metrics }`）：
  - `checkTerminalDigits(nums: number[])`
  - `checkBenford(nums: number[])`
  - `checkDuplicates(nums: number[])`
  - `checkDuplicateRows(rows: string[][])`
  - `checkDecimalPlaces(nums: number[])`
  - `checkDistribution(nums: number[])`

**阈值（写进实现与测试）：**
- 末位数字：n≥30 才启用；χ² 均匀性 df=9；0/5 占比用二项 z 检验（期望 0.2）。`risk`：p<0.01 或 0/5 占比 > 0.35；`warn`：p<0.05 或占比 > 0.30；否则 `ok`。
- Benford：只取正数，正数 n≥50 且 max/min ≥ 10 才启用；df=8，MAD 对照 Nigrini 阈值。`risk`：MAD > 0.015 或 p < 0.01；`warn`：MAD > 0.012 或 p < 0.05。
- 重复值：n≥5；`risk`：重复率 > 0.5 或最高频值占比 > 0.3；`warn`：重复率 > 0.3 或最高频值占比 > 0.15。
- 重复行：n≥3；`risk`：重复行率 > 0.2；`warn`：> 0.05。
- 小数位：n≥10；`risk`：2 位小数占比 > 0.8 或整数占比 > 0.6；`warn`：2 位 > 0.6 或整数 > 0.4。
- 分布形态：n≥30；10 等宽分箱卡方（空箱期望仍按 n/10 计）；`risk`：p > 0.999 且 n≥50；`warn`：p > 0.99 或 CV<0.05；`ok` 其余。`detail` 说明“过于均匀”的启发式性质。

- [ ] **Step 1: 写失败测试**
  - 构造均匀随机末位数（用固定序列，如 `[1,2,3,4,5,6,7,8,9,0]` 重复 5 次）→ `checkTerminalDigits` 为 `ok`；构造 40 个数末位全为 0 或 5 → `risk`；n=10 → `na`。
  - Benford：构造近似服从 Benford 的 100 个首位数字（按理论概率计数构造具体数字，如首位 1 出现 30 次…）→ `ok` 或 `warn` 但不是 `risk`；构造首位数字均匀分布 1–9 各 20 次（跨量级，如 `d*10 + d` 之类确保比值 ≥10）→ `risk`；全为 0/负数 → `na`。
  - 重复值：`[1,1,1,1,2,3,4,5,6,7]` → `risk`；`[1..10]` → `ok`。
  - 重复行：`[["a","1"],["a","1"],["b","2"],["c","3"],["d","4"],["e","5"]]` → 重复率 1/6 ≈ 0.167 → `warn`；全不重复 → `ok`。
  - 小数位：20 个数全为两位小数 → `risk`；混合 0/1/2/3 位 → `ok`。
  - 分布形态：0..99 共 100 个均匀整数 → 不报 `risk`（过于均匀的 p 阈值只在 n≥50 且 p>0.999 报 risk；用具体断言仅检查 level ∈ {ok,warn}）；全部相同值 → `warn`（CV=0）或 `risk`，断言不是 `ok`。

- [ ] **Step 2: 运行确认失败。**

- [ ] **Step 3: 实现**各检查函数（严格按上述阈值；不足样本返回 `na` 并写明阈值）。

- [ ] **Step 4: 运行确认通过。**

- [ ] **Step 5: 提交**：`git commit -m "feat(dataaudit): 表格数据分布类检查项"`

---

### Task 4: 汇总统计检查（GRIM / SPRITE / 百分比）

**Files:**
- Modify: `assets/js/tools/dataaudit-core.js`
- Test: `tests/dataaudit-core.test.mjs`

**Interfaces:**
- Produces:
  - `grimTest(mean: number, sd: number | null, n: number, decimals?: number) -> check`
  - `spriteTest(mean: number, sd: number, n: number, decimals?: number) -> check`
  - `percentTest(pct: number, n: number, decimals?: number) -> check`
  - `parseSummaryRows(text: string) -> { rows: Array<{ line: number, type: "summary", mean: number, sd: number, n: number, decimals: number } | { line: number, type: "percent", pct: number, n: number, decimals: number }>, skipped: Array<{ line: number, text: string }> }`

**规则：**
- `decimals` 缺省 2。容差 `tol = 0.5 * 10^-decimals`。
- `grimTest`：`product = mean * n`，`diff = |product - round(product)|`，通过条件 `diff <= n * tol + 1e-9`；不通过 → `risk`（数学上不可能），通过 → `ok`。`n` 非正整数或 mean 非有限 → `na`。
- `percentTest`：`count = pct * n / 100`，通过条件 `|count - round(count)| <= n * (0.5 * 10^-decimals) / 100 + 1e-9`；不通过 → `risk`。
- `spriteTest`（整数型量表一致性，未给量程）：
  1. 先跑 GRIM，GRIM 不通过 → `risk`。
  2. `sumSq = n * (sd² + mean²)`；容差 `tolSumSq = n * (2 * sd * tol + tol²) + 2 * mean * tol * n + 0.5`；若 `|sumSq - round(sumSq)| > tolSumSq` → `risk`（平方和不是整数）。
  3. 最小方差下界：`k = round(mean * n)`，`floor = Math.floor(k / n)`，`r = k - floor * n`，`minVar = (r * (1 - r/n)² + (n - r) * (r/n)²) / n`；若 `sd² < minVar - (2 * sd * tol + tol²)` → `risk`。
  4. 否则 `ok`，`detail` 说明未给量程故只做必要条件检查。
- `parseSummaryRows`：按行解析，忽略空行与 `#` 开头；字段按 `[\s,;]+` 分割；2 个字段 → percent（`pct n`）；≥3 个字段 → summary（`mean sd n [decimals]`）；非法行进 `skipped`。`decimals` 取对应数字字符串的小数位数（封顶 6），第 4 字段显式给出时优先。

- [ ] **Step 1: 写失败测试**
  - `grimTest(3.33, 1.2, 30)` → 3.33*30=99.9 → diff 0.1 ≤ 30*0.005=0.15 → `ok`。
  - `grimTest(3.33, 1.2, 20)` → 66.6 → diff 0.4 > 0.1 → `risk`。
  - `grimTest(2.5, null, 10)` → `ok`（2.5*10=25 整数）。
  - `percentTest(33.3, 30)` → 9.99 → diff 0.01 ≤ 30*0.0005=0.015 → `ok`；`percentTest(33.3, 10)` → 3.33 → diff 0.33 > 0.005 → `risk`。
  - `spriteTest(3.33, 1.2, 20)` → `risk`（GRIM 先失败）；`spriteTest(2.5, 0.5, 10)` → ok（sumSq = 10*(0.25+6.25)=65 整数，minVar 可算通过）；构造不可能样例：`spriteTest(2.5, 0.001, 10)` → 方差低于最小下界 → `risk`。
  - `parseSummaryRows("3.33 1.2 30\n33.3 30\n# c\nbad line")` → rows 2 条、skipped 1 条（`bad line` 只有 2 个字段？注意 2 字段会按 percent 解析失败因非数字 → 进 skipped）。

- [ ] **Step 2: 运行确认失败。**

- [ ] **Step 3: 实现**上述四个函数。

- [ ] **Step 4: 运行确认通过。**

- [ ] **Step 5: 提交**：`git commit -m "feat(dataaudit): GRIM/SPRITE/百分比一致性检查"`

---

### Task 5: 聚合分析入口

**Files:**
- Modify: `assets/js/tools/dataaudit-core.js`
- Test: `tests/dataaudit-core.test.mjs`

**Interfaces:**
- Consumes: Task 1–4 全部导出。
- Produces:
  - `analyzeTable(text: string) -> { headers: string[], rowCount: number, duplicateRows: check, columns: Array<{ name: string, numericCount: number, total: number, checks: check[] }>, skippedNonNumeric: string[] }`
    - 每列用 `extractNumeric`，`ratio >= 0.8` 且 `numbers.length >= 5` 才跑 `checkTerminalDigits / checkBenford / checkDuplicates / checkDecimalPlaces / checkDistribution`；否则该列进入 `skippedNonNumeric`。
  - `analyzeSummary(text: string) -> { results: Array<{ line: number, checks: check[] }>, skipped: Array<{ line: number, text: string }> }`
    - summary 行：`[grimTest, spriteTest]`；percent 行：`[percentTest]`。

- [ ] **Step 1: 写失败测试**
  - `analyzeTable("id,score\n1,10\n2,20\n...")`（构造 10 行、score 为数值、id 为数值但也可解析——用 `name` 列放文字）：文字列进 `skippedNonNumeric`，数值列有 5 个 check。
  - `analyzeTable("")` → `rowCount=0`、`columns=[]`，不抛异常。
  - `analyzeTable("a,b\n1,2")`（仅 1 行）→ 数值列因 `numbers.length < 5` 被跳过，不抛异常。
  - `analyzeSummary("3.33 1.2 20\n33.3 10")` → results 两行，第一行 checks 含 `grim` 且 `risk`，第二行 `percent` 且 `risk`。

- [ ] **Step 2: 运行确认失败。**

- [ ] **Step 3: 实现** `analyzeTable` 与 `analyzeSummary`。

- [ ] **Step 4: 运行确认通过。**

- [ ] **Step 5: 提交**：`git commit -m "feat(dataaudit): 聚合分析入口"`

---

### Task 6: UI 模块、路由注册与文档

**Files:**
- Create: `assets/js/tools/dataaudit.js`
- Modify: `assets/js/app.js`（`TOOLS` 数组新增一项）
- Modify: `README.md`（工具表新增一行）
- Optional: `assets/css/dataaudit.css`（仅在复用现有样式不足时新增，并在 `index.html` 引入）

**Interfaces:**
- Consumes: `analyzeTable`, `analyzeSummary` from `./dataaudit-core.js`。
- Produces: `export function mount(root)`，`export function unmount()`（如站点约定需要；参考 `text.js`）。

**UI 结构：**
- 顶部 `panel`：标题「数据验真」+ 固定免责声明（`small muted`）。
- 标签切换（`chips`/`chip` 或 `.gif__tabs` 类似样式，优先复用 `chips`）：`表格数据` / `汇总统计`。
- 表格数据面板：textarea（placeholder 给 CSV 示例）+ 文件选择（`accept=".csv,.tsv,.txt,text/csv,text/plain"`，读取后填入 textarea）+「开始查验」按钮 +「清空」。
- 汇总统计面板：textarea（placeholder 给 `3.33 1.2 30` / `33.3 30` 示例与说明）+「开始查验」。
- 结果区：
  - 表格：整表重复行卡片 + 每个数值列一个分组（列名、样本数），组内每张检查卡片显示标题、风险徽标（`ok` 绿 / `warn` 黄 / `risk` 红 / `na` 灰）、`summary`、关键 metrics、`detail`；被跳过的列以 `small muted` 列出。
  - 汇总：逐行卡片，显示原始行号与每个检查结果。
  - 空输入提示「请先粘贴或上传数据」；无结果/解析失败友好提示。
- 所有用户数据仅本地处理。

- [ ] **Step 1:** 编写 `dataaudit.js`（`mount(root)` 模式，参考 `text.js` 的 `$` 查询与事件绑定；渲染用 `escapeHtml` 防止用户数据注入 HTML）。
- [ ] **Step 2:** 在 `assets/js/app.js` 的 `TOOLS` 中注册：
  ```js
  {
    id: "dataaudit",
    name: "数据验真",
    emoji: "🔎",
    tag: "实用",
    desc: "本地查验表格数据与汇总统计中的异常信号：末位数字、本福特定律、重复值、GRIM / SPRITE 等。",
    load: () => import("./tools/dataaudit.js"),
  },
  ```
- [ ] **Step 3:** `README.md` 工具表新增「🔎 数据验真」一行，说明检查项与“统计信号仅为线索”的定位。
- [ ] **Step 4:** 启动 `python tests/dev_server.py`（或 `python3 -m http.server 5500`），浏览器打开 `#/t/dataaudit`，验证：两个标签渲染正常；粘贴 CSV 示例出结果卡片；上传 `.csv` 文件回填；粘贴汇总示例出 GRIM/SPRITE 结果；空输入提示正常；无控制台报错。
- [ ] **Step 5:** 运行 `node --test tests/dataaudit-core.test.mjs` 确认全部通过。
- [ ] **Step 6:** 提交：`git commit -m "feat(dataaudit): 数据验真工具 UI、路由与文档"`

---

## Self-Review

- Spec 覆盖：两类输入（Task 3–6）、纯函数 core（Task 1–5）、免责声明（Task 6）、`app.js` 注册与 README（Task 6）、单测（Task 1–5）、边界（Review Focus 已对应 Task 1/3/5 测试）。
- 类型/命名一致性：`check` 结构统一；`parseSummaryRows` 的 `decimals` 与 `grimTest/spriteTest/percentTest` 参数一致。
- Review Focus 测试落位：空输入/仅表头 → Task 5；数字边界/科学计数法 → Task 1；混合列 → Task 5；极小样本 → Task 3/4/5；非法汇总行 → Task 4。
