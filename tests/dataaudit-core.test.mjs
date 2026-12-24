import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTable,
  extractNumeric,
  decimalPlaces,
  lastDigit,
  chiSquareUpperP,
  zTwoSidedP,
  std,
  chiSquareUniform,
  checkTerminalDigits,
  checkBenford,
  checkDuplicates,
  checkDuplicateRows,
  checkDecimalPlaces,
  checkDistribution,
  grimTest,
  spriteTest,
  percentTest,
  parseSummaryRows,
  analyzeTable,
  analyzeSummary,
} from "../assets/js/tools/dataaudit-core.js";

test("parseTable 解析逗号、TSV、分号、引号、BOM 与不等长行", () => {
  assert.deepEqual(parseTable("a,b\n1,2\n3,4"), { headers: ["a", "b"], rows: [["1", "2"], ["3", "4"]] });
  assert.deepEqual(parseTable("a\tb\n1\t2"), { headers: ["a", "b"], rows: [["1", "2"]] });
  assert.deepEqual(parseTable("a;b\n1;2"), { headers: ["a", "b"], rows: [["1", "2"]] });
  assert.deepEqual(parseTable('\uFEFFname,note\n"x, y","say ""hi"""'), {
    headers: ["name", "note"],
    rows: [["x, y", 'say "hi"']],
  });
  assert.deepEqual(parseTable("a,b,c\n1,2"), { headers: ["a", "b", "c"], rows: [["1", "2", ""]] });
  assert.deepEqual(parseTable(""), { headers: [], rows: [] });
  assert.deepEqual(parseTable("   \n  "), { headers: [], rows: [] });
});

test("extractNumeric 识别数值并计算占比", () => {
  const r = extractNumeric(["1", " 2.5 ", "", "abc", "1,000"]);
  assert.deepEqual(r.numbers, [1, 2.5]);
  assert.equal(r.total, 5);
  assert.equal(r.ratio, 0.4);
});

test("decimalPlaces 与 lastDigit 处理负数、小数与科学计数法", () => {
  assert.equal(decimalPlaces(12), 0);
  assert.equal(decimalPlaces(12.5), 1);
  assert.equal(decimalPlaces("0.125"), 3);
  assert.equal(decimalPlaces(1e-5), 5);
  assert.equal(decimalPlaces(1e-7), 6);
  assert.equal(lastDigit(12.34), 4);
  assert.equal(lastDigit(12.3), 3);
  assert.equal(lastDigit(-7), 7);
  assert.equal(lastDigit(100), 0);
  assert.equal(lastDigit(1.5e-5), 5);
  assert.equal(lastDigit(1e-7), 1);
  assert.equal(lastDigit(NaN), null);
});

test("chiSquareUpperP 与 zTwoSidedP 给出正确 p 值", () => {
  assert.ok(Math.abs(chiSquareUpperP(0, 9) - 1) < 1e-9);
  assert.ok(Math.abs(chiSquareUpperP(21.666, 9) - 0.01) < 0.002);
  assert.ok(Math.abs(chiSquareUpperP(16.919, 9) - 0.05) < 0.002);
  assert.ok(Math.abs(zTwoSidedP(0) - 1) < 1e-9);
  assert.ok(Math.abs(zTwoSidedP(1.96) - 0.05) < 0.001);
  assert.ok(Math.abs(zTwoSidedP(-1.96) - 0.05) < 0.001);
});

test("chiSquareUniform 与 std 计算", () => {
  const a = chiSquareUniform([10, 10, 10, 10]);
  assert.equal(a.chi2, 0);
  assert.equal(a.df, 3);
  assert.ok(Math.abs(a.p - 1) < 1e-9);
  const b = chiSquareUniform([40, 10, 10, 10]);
  assert.ok(Math.abs(b.chi2 - 270 / 7) < 1e-9);
  assert.ok(b.p < 0.001);
  assert.equal(std([2, 4, 4, 4, 5, 5, 7, 9]), 2);
});

test("checkTerminalDigits 区分均匀末位与 0/5 偏好，样本不足返回 na", () => {
  const uniform = [];
  for (let i = 0; i < 5; i++) for (let d = 0; d < 10; d++) uniform.push(100 + d);
  assert.equal(checkTerminalDigits(uniform).level, "ok");

  const pref = [];
  for (let i = 0; i < 40; i++) pref.push(100 + (i % 2 === 0 ? 0 : 5));
  assert.equal(checkTerminalDigits(pref).level, "risk");

  assert.equal(checkTerminalDigits([1, 2, 3]).level, "na");
});

test("checkBenford 识别 Benford 分布与均匀首位数字", () => {
  // 按 Benford 理论概率构造 100 个首位数字（1:30 2:18 3:12 4:10 5:8 6:7 7:6 8:5 9:4）
  const counts = [30, 18, 12, 10, 8, 7, 6, 5, 4];
  const nums = [];
  counts.forEach((c, i) => {
    for (let j = 0; j < c; j++) nums.push((i + 1) * 10 + (j % 10));
  });
  const okRes = checkBenford(nums);
  assert.notEqual(okRes.level, "risk");

  const flat = [];
  for (let d = 1; d <= 9; d++) {
    for (let j = 0; j < 20; j++) flat.push(d === 1 ? 10 + j : d * 100 + j);
  }
  assert.equal(checkBenford(flat).level, "risk");

  assert.equal(checkBenford([0, -1, -2]).level, "na");
  assert.equal(checkBenford([1, 2, 3, 4, 5]).level, "na");
});

test("checkDuplicates 与 checkDuplicateRows", () => {
  assert.equal(checkDuplicates([1, 1, 1, 1, 2, 3, 4, 5, 6, 7]).level, "risk");
  assert.equal(checkDuplicates([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).level, "ok");
  assert.equal(checkDuplicates([1, 2]).level, "na");

  const dupRows = [["a", "1"], ["a", "1"], ["b", "2"], ["c", "3"], ["d", "4"], ["e", "5"]];
  assert.equal(checkDuplicateRows(dupRows).level, "warn");
  assert.equal(
    checkDuplicateRows([["a", "1"], ["b", "2"], ["c", "3"]]).level,
    "ok"
  );
  assert.equal(checkDuplicateRows([["a", "1"]]).level, "na");
});

test("checkDecimalPlaces 识别过度集中两位小数", () => {
  const twoDp = Array.from({ length: 20 }, (_, i) => 1 + i * 0.01);
  assert.equal(checkDecimalPlaces(twoDp).level, "risk");
  const mixed = [1, 2.5, 3.14, 4.125, 5, 6.7, 7.89, 8.001, 9, 10.25];
  assert.equal(checkDecimalPlaces(mixed).level, "ok");
  assert.equal(checkDecimalPlaces([1, 2, 3]).level, "na");
});

test("checkDistribution 识别全同值与均匀分布", () => {
  const same = Array.from({ length: 40 }, () => 5);
  assert.notEqual(checkDistribution(same).level, "ok");
  const uniform = Array.from({ length: 100 }, (_, i) => i);
  const r = checkDistribution(uniform);
  assert.notEqual(r.level, "ok"); // 过于均匀应被标记
  assert.equal(checkDistribution([1, 2, 3]).level, "na");
});

test("grimTest 判定均值与 N 是否相容", () => {
  assert.equal(grimTest(3.33, 1.2, 30).level, "ok");
  assert.equal(grimTest(3.33, 1.2, 20).level, "risk");
  assert.equal(grimTest(2.5, null, 10).level, "ok");
  assert.equal(grimTest(NaN, 1, 10).level, "na");
  assert.equal(grimTest(2.5, 1, 0).level, "na");
});

test("percentTest 判定百分比与 N 是否相容", () => {
  assert.equal(percentTest(33.3, 30).level, "ok");
  assert.equal(percentTest(33.3, 10).level, "risk");
  assert.equal(percentTest(50, 0).level, "na");
});

test("spriteTest 检查整数型量表一致性", () => {
  assert.equal(spriteTest(3.33, 1.2, 20).level, "risk");
  assert.equal(spriteTest(2.5, 0.5, 10).level, "ok");
  assert.equal(spriteTest(2.5, 0.001, 10).level, "risk");
  assert.equal(spriteTest(2.5, NaN, 10).level, "na");
});

test("parseSummaryRows 解析汇总行并跳过非法行", () => {
  const r = parseSummaryRows("3.33 1.2 30\n33.3 30\n# 注释\nbad line\n\n2.5 0.5 10 1");
  assert.equal(r.rows.length, 3);
  assert.equal(r.rows[0].type, "summary");
  assert.equal(r.rows[0].decimals, 2);
  assert.equal(r.rows[1].type, "percent");
  assert.equal(r.rows[1].decimals, 1);
  assert.equal(r.rows[2].decimals, 1);
  assert.equal(r.skipped.length, 1);
  assert.equal(r.skipped[0].text, "bad line");
});

test("analyzeTable 跳过非数值列并聚合检查", () => {
  const lines = ["name,score"];
  for (let i = 0; i < 10; i++) lines.push(`s${i},${i + 1}`);
  const r = analyzeTable(lines.join("\n"));
  assert.equal(r.rowCount, 10);
  assert.deepEqual(r.skippedNonNumeric, ["name"]);
  assert.equal(r.columns.length, 1);
  assert.equal(r.columns[0].checks.length, 5);
  assert.equal(r.duplicateRows.id, "dup-rows");

  const empty = analyzeTable("");
  assert.equal(empty.rowCount, 0);
  assert.equal(empty.columns.length, 0);

  const tiny = analyzeTable("a,b\n1,2");
  assert.equal(tiny.columns.length, 0);
  assert.deepEqual(tiny.skippedNonNumeric, ["a", "b"]);
});

test("analyzeSummary 逐行聚合 GRIM/SPRITE/百分比结果", () => {
  const r = analyzeSummary("3.33 1.2 20\n33.3 10");
  assert.equal(r.results.length, 2);
  assert.equal(r.results[0].checks[0].id, "grim");
  assert.equal(r.results[0].checks[0].level, "risk");
  assert.equal(r.results[1].checks[0].id, "percent");
  assert.equal(r.results[1].checks[0].level, "risk");
});
