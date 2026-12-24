# 新工具「数据验真」设计

日期：2026-12-24
分支：`feat/dataaudit`（基于当前 `feat/screengif` 切出）

## 目标与非目标

- **目标**：在「小抽屉」中新增一个本地运行的「数据验真」工具（`id: "dataaudit"`，emoji 🔎），用于对粘贴/上传的数据做常见统计取证检查，给出风险提示。
- **支持两类输入**（按输入形态自动切换，也可手动切换标签）：
  1. **表格数据**：CSV / TSV / 逗号或制表符分隔文本，逐列做分布类检查。
  2. **汇总统计**：逐行粘贴 `均值 标准差 样本量`（或 `百分比 样本量`），做 GRIM / SPRITE / 百分比一致性检查。
- **非目标**：不做图像重复检测、不做 p 值反推、不做联网比对、不给出“造假/没造假”的定性结论。
- 保持纯前端、零构建、离线可用、数据不上传。全部统计逻辑放在纯函数 core 中，可用 `node:test` 脱离浏览器测试。

## 定位与免责声明

页面顶部固定展示声明：统计检验只能提供**线索**，不是造假证据；小样本、量表取整、四舍五入、人工抄录、自然截断都可能造成误报。每个检查同时展示样本量/前提条件是否满足。

## 模块划分

- `assets/js/tools/dataaudit-core.js`：纯函数（无 DOM）：
  - `parseTable(text)`：识别分隔符（逗号/制表符/分号），解析表头与行，返回 `{ headers, rows }`；处理引号包裹字段与 BOM。
  - `classifyColumn(values)`：识别数值列（≥80% 可解析为数字）与数值数组。
  - 检查函数（每个返回统一结构 `{ id, title, level: "ok"|"warn"|"risk"|"na", summary, detail, metrics }`）：
    - `checkTerminalDigits(nums)`：末位数字 0–9 分布 χ² 均匀性检验 + 0/5 偏好（z 检验）；n≥30 启用。
    - `checkBenford(nums)`：首位数字本福特定律 χ² 与 MAD；要求 n≥50 且数据跨至少 2 个数量级、非全负/全零。
    - `checkDuplicates(nums)`：重复值率、最高频值占比、重复行率（整表级）。
    - `checkDecimalPlaces(nums)`：小数位数分布，统计整数、1 位、2 位、>2 位占比，2 位小数集中或整数比例过高时提示。
    - `checkDistribution(nums)`：分箱均匀性 χ²（抓“过于均匀”）、变异系数过低、极差/方差异常。
    - `grimTest(mean, sd, n, decimals)`：检查 `round(mean, decimals) * n` 是否为整数（容差 0.5 个最小单位）；返回通过/失败与最接近的整数。
    - `spriteTest(mean, sd, n)`：给定均值、标准差、整数样本量 n，用贪心/线性规划近似判断是否存在合法整数分布（0..max 量程内）；返回可行/不可行/不确定。
    - `percentTest(pct, n)`：`pct * n / 100` 是否近似整数（容差按 pct 小数位推导）。
    - `parseSummaryRows(text)`：解析每行 `mean sd n [decimals]` 或 `pct n`。
  - 卡方检验的 p 值用正则化不完全伽马函数实现（无外部依赖）；z 检验用 `erfc` 近似。
- `assets/js/tools/dataaudit.js`：UI 模块，`mount(root)`，沿用站点现有 `panel / stack / chip / stat` 样式。
  - 两个标签：「表格数据」「汇总统计」。
  - 表格数据：textarea 粘贴 + `<input type=file>` 读取 `.csv/.tsv/.txt`；点击「开始查验」后逐列渲染检查卡片（列名、样本数、各检查的风险徽标与指标）；整表级重复行结果单列展示。
  - 汇总统计：textarea 粘贴每行数据 + 说明示例；点击「开始查验」后逐行输出 GRIM / SPRITE / 百分比结果。
  - 顶部固定免责声明；空输入/解析失败给出明确提示。
- `assets/js/app.js`：在 `TOOLS` 中注册 `dataaudit`。
- `README.md`：工具表新增一行。
- `tests/dataaudit-core.test.mjs`：`node:test` 覆盖解析、各检查的正常/异常样例与边界（样本不足返回 `na`）。

## 风险分级规则（初版）

- `ok`（正常）：指标落在常规范围。
- `warn`（可疑）：p < 0.05，或指标超过温和阈值。
- `risk`（高风险）：p < 0.01 且效应明显（如末位 0/5 合计占比 > 35%，Benford MAD > 0.015，GRIM 数学上不可能）。
- `na`（不适用）：样本量或前提不足，并说明原因。

## 交互与展示

- 不新增 CSS 文件，优先复用 `base.css` / `refresh.css` 已有类；确有需要时在 `dataaudit.js` 中用少量内联样式或新增 `assets/css/dataaudit.css`（最小化）。
- 结果用卡片列表：每张卡片标题 + 风险徽标（颜色：绿/黄/红/灰），下方列出关键数字和一句白话解释。

## 测试策略

- core 单测覆盖：CSV 解析（引号、TSV、BOM）、末位数字（均匀随机 vs 大量 0/5）、Benford（真实跨量级数据 vs 均匀数）、GRIM（可整除 vs 不可能）、SPRITE、百分比一致性、样本不足返回 `na`。
- 浏览器端用现有 dev_server 手动/脚本验证页面渲染与上传流程。
