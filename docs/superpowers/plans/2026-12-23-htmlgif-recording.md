# html2gif 录制功能优化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 参考 Chrome Capture options.html 完善 html2gif 的录制与 GIF 导出能力（只出 GIF，不做编辑画图）。

**Architecture:** 保留 iframe 渲染 + html2canvas 抓帧与帧精确 harness；将时间轴/延时/抖动/差分/文件名等纯计算抽到无 DOM 依赖的 `htmlgif-core.js` 以便 Node 单测；抓帧像素紧凑缓存于内存，GIF 量化编码放入 Blob Web Worker（失败回退主线程），支持免重录重编码与帧序列取舍。

**Tech Stack:** 原生 ES Module、html2canvas 1.4.1（本地 vendor）、gifenc 1.0.3（本地 vendor）、Web Worker / OffscreenCanvas、Node 25 内置 `node:test` 单测、浏览器预览工具端到端验证。

**Spec:** `docs/superpowers/specs/2026-12-23-htmlgif-recording-design.md`

## Global Constraints

- 纯静态零构建，不新增 npm 依赖，不向仓库根目录添加 `package.json`（Node 25 原生识别 `.js` ESM）。
- 第三方库只用本地已有的 `assets/vendor/html2canvas.min.js` 与 `assets/vendor/gifenc.js`（保留 CDN 兜底仅限 html2canvas/gifenc 现状）。
- 不做任何编辑/画图工具（文字、箭头、画笔、模糊、贴图等）；不导出 WebM/MP4。
- 不执行任何 `git commit` / `git push`（用户未要求提交）。
- 所有中文文案保持简体中文，遵循现有 CSS 变量与设计系统类（支持深色模式与移动端）。

## Review Focus

1. **透明背景 + 帧间差分的残影问题**：`dispose: 2` 会把画布清成透明，此时若跳过未变化像素会留下空洞；反之 `dispose: 1` 跳过变透明的像素会留下鬼影。正确规则：透明背景一律 `dispose: 2` 且不做差分跳过（仅 `alpha < 128` 用透明索引）；非透明背景做差分时用 `dispose: 1` + 第 0 帧全量不透明绘制（保证循环回卷覆盖完整画面）。测试必须覆盖此分支参数。
2. **删帧/抽帧后延时合并与最小 20ms 钳制**：删中间帧时总时长不变、第 1 保留帧显示时长延长；高倍速下 0.25s 总延时经厘秒取整后总误差 ≤10ms 且单帧 ≥2cs。`htmlgif-core.test.mjs` 覆盖。
3. **实时抓帧耗时远高于 1/fps 时的成片速度**：模拟时间戳间隔为 180ms 而目标 fps=20（50ms）时，`buildKeptDurations` 产出的是 ~180ms 而非 50ms，编码延时按 ~180ms 写。`htmlgif-core.test.mjs` 覆盖。
4. **Worker 不可用或本地 file:// 打开限制**：Worker 构造、`importScripts` 或 `OffscreenCanvas` 失败时自动回退到主线程分片编码，且进度条与取消功能仍可用。浏览器验证覆盖。
5. **录制中途切换路由或连续点击录制**：旧循环必须在下一帧检查取消令牌立即退出，且不把结果写进新一次录制的状态。用 `runId` 令牌 + `cancelled` 标志隔离每次录制。

---

### Task 1: 纯计算核心模块 `htmlgif-core.js` 与单元测试

**Files:**
- Create: `assets/js/tools/htmlgif-core.js`
- Test: `tests/htmlgif-core.test.mjs`（新建 `tests/` 目录，仅放测试脚本，不影响静态站点运行）

**Interfaces:**
- `computeSlotDurations(count, mode, fps, timestamps)` → `number[]`：帧精确返回 `count` 个 `1000/fps`；实时用 `timestamps[i+1]-timestamps[i]`（过滤 ≤0 异常值回退中位数间隔），最后一帧用已有正间隔的平均值（无有效间隔时回退 `1000/fps`）。
- `buildKeptDurations(slotMs, keptIndices)` → `number[]`：对 `keptIndices` 升序去重后，以 `B`（`slotMs` 的前缀和边界，`B[0]=0`）计算每个保留帧时长：非最后保留帧为 `B[nextKept] - B[idx]`，最后保留帧为 `B[slotMs.length] - B[idx]`（下限 1ms 保护）。空数组返回 `[]`。
- `quantizeDelaysCs(durationsMs, minCs = 2)` → `number[]`：厘秒误差累积取整 `cs = max(minCs, round(ms/10 + carry))`，`carry += ms/10 - cs`。总时长尽量贴近原时长。
- `computeOutSize(w, h, maxOutWidth)` → `{ outW, outH }`：`maxOutWidth > 0 && w > maxOutWidth` 时等比缩小到 `maxOutWidth`，否则原尺寸；高度 `Math.max(1, Math.round(h * outW / w))`。
- `effectiveCaptureScale(w, h, scale, totalFrames, maxBytes = 450*1024*1024)` → `number`：保证 `w*h*s*s*4*totalFrames <= maxBytes` 的缩放倍率，不低于 `0.25`，最多两位小数。
- `applyBayerDither(rgba, width, height, colorLevels, transparent = false)` → 修改并返回 `rgba`：Bayer 8×8 矩阵阈值映射到 `[-0.5, 0.5)` 乘以 `spread = 255 / colorLevels * 1.1` 加到 R/G/B 上并钳制 `0..255`；`transparent` 时跳过 `alpha < 128` 像素。
- `buildFrameIndices({ rgba, prevRgba, applyPalette, palette, format, transparentIndex, transparentBg, diff, threshold = 16 })` → `Uint8Array`：先用 `applyPalette(rgba, palette, format)` 得索引；若 `transparentBg`：`alpha < 128` → `transparentIndex`（忽略 `prevRgba` 差分，供调用方配 `dispose: 2`）；否则若 `diff && prevRgba`：RGB 三通道差绝对值均 `<= threshold` 的像素 → `transparentIndex`（第 0 帧 `prevRgba` 传 `null` 保证无透明索引）。返回的索引绝不会把真实不透明颜色映射到 `transparentIndex`（`applyPalette` 使用的 `palette` 长度不含透明尾项）。
- `getEncodeFlags({ transparentBg, diff })` → `{ transparent, transparentIndexUsed, disposeFrame(i, total), useDiff }`：集中封装上述 dispose/差分规则，避免主流程和 Worker 分叉。规则：`transparentBg` → `{ transparent: true, useDiff: false, dispose: () => 2 }`；非透明且 `diff` → `{ transparent: true, useDiff: true, dispose: () => 1 }`；非透明无差分 → `{ transparent: false, useDiff: false, dispose: () => 1 }`（`transparentIndexUsed` 为前两者的 true，第三者为 false）。
- `removeEveryOtherIndex(keptIndices)` → 过滤掉奇数位置（保留 `0,2,4…` 下标的元素，至少保留第 1 个）。
- `formatGifFilename(template, now = new Date())` → 支持 `{date}`（YYYYMMDD）、`{time}`（HHmmss）、`{datetime}`（YYYYMMDD-HHmmss），剔除 `[\\/:*?"<>|\x00-\x1f]`，去首尾空格与尾随点，空则回退 `html-gif`，不以 `.gif` 结尾（忽略大小写）则补 `.gif`。

- [ ] **Step 1: 写失败单测 `tests/htmlgif-core.test.mjs`**（`node:test` + `node:assert/strict`）：
  - `computeSlotDurations(3, 'exact', 20, [])` → `[50,50,50]`。
  - 实时 `timestamps=[0, 180, 360]`，`fps=20` → `slot` 约 `[180, 180, 180]` 而非 50。
  - `buildKeptDurations([50,50,50,50], [0, 2])` → `[100, 100]`（总长 200 不变）；`buildKeptDurations([50,50,50,50], [1])` → `[150]`（从第 1 帧起到末尾）。
  - `quantizeDelaysCs`：60 帧 `1000/24` → 每个 `>=2`，`sum*10` 与 2500 差 ≤10；90 帧 `1000/30` → `sum*10` 与 3000 差 ≤10；`[10, 10, 10, 970]`（ms）取整后前三个 clamp 到 2cs 且总和仍接近 1000ms（±30ms 内）。
  - `computeOutSize(1920, 1080, 1280)` → `{outW:1280, outH:720}`；`computeOutSize(600, 400, 1280)` → `{outW:600, outH:400}`。
  - `effectiveCaptureScale(2000, 2000, 2, 400)` → 使总字节 ≤ maxBytes。
  - `applyBayerDither`：构造 `4×4` 纯灰 `(128,128,128,255)` 全帧，颜色数 64 抖动后出现大于 128 和小于 128 的像素且矩阵位置对称可复现；纯黑 `(0,0,0,255)` 不产生负数。
  - `buildFrameIndices` + `getEncodeFlags`：stub `applyPalette` 返回固定 `0`；`transparentBg=true` 且 `diff=true` 时 `useDiff===false`、alpha=0 像素映射为 `transparentIndex`、`dispose(0,5)===2` 且 `dispose(4,5)===2`；`transparentBg=false, diff=true` 时第 0 帧（`prevRgba:null`）无 `transparentIndex` 像素、第 1 帧相同像素变 `transparentIndex` 而差异大的像素保持原索引、`dispose` 恒为 1。
  - `removeEveryOtherIndex([0,1,2,3,4])` → `[0,2,4]`；`formatGifFilename(' 演示/{date}  ') `（固定日期 2026-12-23 15:04:05）→ `演示-...` 不含 `/` 等非法字符且以 `.gif` 结尾，`{datetime}` 展开为 `20261223-150405`。
- [ ] **Step 2: 运行 `node --test tests/htmlgif-core.test.mjs` 确认因模块不存在而失败。**
- [ ] **Step 3: 实现 `assets/js/tools/htmlgif-core.js` 上述纯函数。**
- [ ] **Step 4: 重跑 `node --test tests/htmlgif-core.test.mjs` 全部通过。**

### Task 2: htmlgif.js 录制与编码主流程重构

**Files:**
- Modify: `assets/js/tools/htmlgif.js`（重写大部分录制、编码、设置部分；保留示例 `EXAMPLES`、`GL_SHIM`、编辑器 gutter/Tab 逻辑）
- Modify: `assets/css/htmlgif-workspace.css`

**Interfaces:**
- 消费 Task 1 全部导出（通过 `import { ... } from "./htmlgif-core.js"`）。
- UI 新增/调整的 DOM ID（供浏览器验证脚本使用）：
  - 保留：`#gifW #gifH #gifDur #gifFps`（`#gifFps` 改为 `<select>` 档位值仍为数字字符串）、`#gifScale #gifColors #gifBg #gifTransparent #gifLoop #gifMode #gifPresets #gifExamples #gifRecord #gifProgress #gifProgressBar #gifProgressLabel #gifResult #gifResultImg #gifResultSize #gifDownload #gifStrip #gifFrameCount #gifFrame`。
  - 新增：`#gifMaxDur`（15/30/60/120，默认 60）、`#gifManualStop`（checkbox，仅实时模式可用；切到非实时自动取消并禁用）、`#gifMaxOut`（0/640/1280/1920，默认 0）、`#gifCountdown`（0/3，默认 0）、`#gifShowCursor` + `#gifCursorSize`（20/30/40，默认 30）+ `#gifCursorColor`（默认 `#ff4d2e`）、`#gifClickFx`（checkbox，默认 true）+ `#gifClickColor`（默认 `#ffd166`）、`#gifDither`（checkbox）、`#gifDiffOpt`（checkbox，默认 true）、`#gifSpeed`（0.25/0.5/0.75/1/1.5/2/4，默认 1）、`#gifAfterAction`（`preview`/`download`）、`#gifFilename`（text，默认 `html-gif-{date}`）、`#gifStopBtn`（停止并生成，录制中可见可用）、`#gifCancelBtn`（取消录制/编码）、`#gifRegenBtn`（重新生成 GIF，免重录编码，存在缓存帧时可用，有未应用改动时加 `.is-dirty` 高亮）、`#gifOutSizeHint`（显示输出尺寸 `outW × outH`）、`#gifStripToolbar`（含 `#gifDelSelected #gifThinFrames #gifRestoreFrames #gifCloseFramePreview` 按钮）、`#gifFrameOverlay`（舞台内帧预览浮层，内放 canvas 与标签）。

- [ ] **Step 1: 扩展 iframe harness 与文档注入**
  - `harnessRuntime` 增加：固定种子 `mulberry32` 接管 `Math.random`；光标与点击波纹覆盖层状态：`overlay = {x: w/2, y: h/2, visible: false, clicks: []}`，监听 iframe `mousemove`（记录 `clientX/clientY`，坐标对应 CSS 像素，不受外层 `transform: scale()` 影响，因为 iframe 内部 clientX 即内部视口坐标）与 `mousedown`（向 `clicks` push `{x, y, t: vt}`，并裁剪掉 1 秒前的点击）；`window.__setOverlay(opts)` 配置开关、大小与颜色，`window.__updateOverlayDom()` 在每次 `__frameStep` 末尾调用（同时暴露供实时模式 rAF 循环调用）：维护一个 `position:fixed;inset:0;pointer-events:none;z-index:2147483647;overflow:hidden` 的根 div，内含光标圆点 div（`border-radius:50%`，半透明白色内描边 + 彩色背景 + 阴影）和每个有效点击对应的波纹 div（按 `(vt - c.t)` 在 600ms 内插值 scale 0.2→1、opacity 0.85→0，超出 600ms 移除 DOM 节点）。非精确（live）模式也调用简化版 overlay 注入（用真实 `performance.now` 作为 vt 源）。
  - `buildDoc(exact, overlayOpts)`：把 overlay 配置序列化传入（`window.__overlayOpts = ...`），启动 overlay 初始化脚本（在 harness 之后、用户 JS 之前）。透明背景与非透明背景沿用 `state.bg`。
  - `renderPreview(exact)` 后增加 `waitForAssets(win, doc, timeoutMs=2500)`：等待 `doc.fonts?.ready` 与所有 `doc.images` 完成（`img.decode()` 或 `complete` 检查，Promise.race 超时兜底），绝不让外部慢图卡死录制。

- [ ] **Step 2: 实现录制控制与抓帧（带 runId 取消令牌与紧凑像素缓存）**
  - `state` 扩充上述所有新参数；`settingsDirty` 标记导出参数与 `keptIndices` 自上次编码后是否变化（控制 `#gifRegenBtn` 高亮与提示文案）。
  - `let activeRun = null;` 结构 `{ id, phase: 'countdown'|'capture'|'encode', cancelled: false, stopRequested: false, worker: null }`。`isAlive(run)` = `activeRun === run && !run.cancelled`。
  - `record()`（开始录制）：
    1. 若已有 `activeRun` 则先 `cancelActive()` 并 `await` 旧 Promise 收尾（或忽略旧 id）。
    2. `readSettings()`、校验编辑器脚本错误（`win.__errors` 非空时在状态栏提示但继续）。
    3. 倒计时：`state.countdown` 秒，100ms 步进检查 `isAlive(run)`，在 `#gifViewport` 显示大号倒计时数字遮罩（可复用 `#gifFrameOverlay` 之外的专用轻量 div 或状态大字），倒计时中 `#gifCancelBtn` 可取消。
    4. 以 `exact` 模式渲染 iframe（实时模式注入 `exact=false` 但含 overlay 脚本），`await waitForAssets`。
    5. 计算抓帧尺寸：总帧数预估 `total = manualStop ? state.maxDur * state.fps : Math.min(900, Math.max(1, Math.round(state.duration * state.fps)))`（若 maxDur 内手动停止预计最多这么多帧，缓存上限按预估总帧计算），`effScale = effectiveCaptureScale(state.w, state.h, state.scale, estTotal)`，`capW = Math.round(state.w * effScale)`、`capH = Math.round(state.h * effScale)`。复用离屏 scratch canvas（`capW×capH`）承接 `html2canvas` 返回值 → 立即 `getImageData` 拷贝出 `Uint8ClampedArray`（`.slice()` 或 transfer 语义的新数组），同时生成约 120px 宽的缩略图 canvas 存入 `thumbs[i]`，释放原始 html2canvas 引用。
    6. 帧精确循环 `for (let i=0; ...; i++)`：`exact && !manualStop` 跑到 `total`；`stopRequested` 在抓完当前帧后 break；`maxDur`（`i / fps >= state.maxDur`）强制 break 并在 label 提示已达最长上限；每帧 `doc.getAnimations()` 暂停并设 `currentTime = t`、`win.__frameStep(t)`，调 overlay DOM 更新，`await nextPaint()` 后 `grab()`。记录 `timestamps`（精确模式用虚拟 `t` 作为时间轴毫秒戳，实时模式用真实 `performance.now()` 时间戳）。
    7. 实时循环：目标间隔 `1000/state.fps` 作为采样节奏参考（用 `setTimeout` 尽快抓，但每帧记录真实 `performance.now()`），`manualStop` 或到达 `total` 或到达 `maxDur`（实时按 `performance.now() - startReal >= maxDur*1000`）或 `stopRequested` 时结束。
    8. 抓帧 ≥1 帧即缓存到 `cached = { capW, capH, rawCount, rawData: [Uint8ClampedArray...], thumbs, slotMs: computeSlotDurations(rawCount, modeForSlots, fps, timestamps), keptIndices: [0..rawCount-1], selected: new Set() }`；渲染帧序列条。若因取消导致 `<2` 帧且无 `stopRequested`（用户主动取消），清空并恢复预览，不进入编码。

- [ ] **Step 3: 实现编码（Worker 优先 + 主线程回退）与免重录重编码**
  - `getKeptFramesAndDelays()`：从 `cached.keptIndices` 经 `buildKeptDurations(cached.slotMs, kept)` × `1000 / speed`（播放速度倍率：0.5× 表示慢放一倍，时长 = `slotMs / speed`，故乘 `1000`？注意：`slotMs` 单位是毫秒！播放速度 `speed` 倍 → 时长 = `durMs / speed`。不要多乘 1000。统一单位毫秒）→ `durationsMs = rawDurMs.map(d => d / state.speed)` → `delaysCs = quantizeDelaysCs(durationsMs, 2)`。
  - 输出尺寸 `computeOutSize(state.w, state.h, state.maxOut)`（`maxOut=0` 时若用户同时调了超采样，输出尺寸仍为舞台 CSS 像素 `state.w × state.h`；如需更大分辨率可将输出尺寸设为 `min(capW, ...)`——按 spec：输出尺寸基准是舞台逻辑尺寸 `state.w×state.h` 应用 `maxOut` 上限）。
  - Worker 脚本（字符串模板生成 Blob URL）：内部 `self.window = self; self.importScripts(gifencUrl);` 接收 `{ buffers, capW, capH, outW, outH, colors, dither, transparentBg, diff, delaysCs, loop, paletteFormat }`。内部用 `OffscreenCanvas(capW, capH)` 写源帧（`ctx.putImageData`），再 drawImage 到 `OffscreenCanvas(outW, outH)`（`imageSmoothingQuality='high'`）取 RGBA；若 `capW===outW && capH===outH` 直接使用原数组省一次拷贝。
    - 调色板：取首帧或跨帧均匀采样（沿用 `buildSample` 思路，最多 60000 像素）→ `quantize(sample, transparentNeeded ? colors - 1 : colors, { format, oneBitAlpha: transparentBg, clearAlpha: true })`，若 `transparentNeeded`（`transparentBg || diff`）则 push `[0,0,0,0]` 且 `transparentIndex = palette.length - 1`。非透明无差分时 `transparent = false`（不传透明标志，全不透明）。
    - `format`：沿用 `state.transparent ? "rgba4444" : "rgb565"`。
    - 每帧：`applyBayerDither`（若开启）→ `applyPalette`（使用不含尾项的调色板——先把尾项 pop 出来保存，applyPalette 时 palette 长度 `colors-1`，之后把尾项放回不放回均可，只要 `applyPalette` 调用时 palette 长度不含透明尾项）→ `buildFrameIndices`（内部对已算出的 indices 处理 alpha 与 diff 更省：把 `buildFrameIndices` 设计成接受可选预计算 `baseIndices` 或直接接收 `applyPalette` 回调，Worker 内传 `applyPalette` 即可）→ `gif.writeFrame(indices, outW, outH, { palette: i===0 ? fullPalette : undefined, delay: delaysCs[i], repeat: loop ? 0 : -1, transparent: encFlags.transparent, transparentIndex, dispose: encFlags.dispose(i, total) })`。
    - 注意 gifenc 源码细节：`writeFrame` 里 `dispose` 默认 `-1` 会被 `wt` 中 `e>=0` 判断处理，`dispose: 1` 与 `dispose: 2` 均合法；`delay` 参数在 gifenc 内是 `Math.round(_/10)`（厘秒）！**查证 gifenc 源码：`let z=Math.round(_/10); wt(n,p,z,b,w)`——gifenc 的 `delay` 参数单位是毫秒，内部自己除以 10！** 因此传给 `writeFrame` 的 `delay` 必须传 `delaysCs[i] * 10`（毫秒）！否则会慢 10 倍（原代码传 `Math.round(1000/state.fps)` 毫秒正好对上）。计划中明确此点，防止实现出错。
    - 进度 `postMessage({type:'progress', frac, text})`，完成 `postMessage({type:'done', buffer}, [buffer])`。`cancelActive()` 调 `worker.terminate()` 并 reject/resolve 中断 Promise，立即收尾 UI。
    - 主线程回退路径：同一套帧处理逻辑在主线程以普通 `<canvas>` 替代 OffscreenCanvas、每 2 帧 `await raf()` 执行并检查 `isAlive(run)`。
  - `encodeFromCache({ autoDownload })`：共用编码流程；完成后 `showResult(blob, {frames, outW, outH, delaysCs})` 显示帧数、`outW×outH`、总时长 `(sum(delaysCs)*10/1000).toFixed(2)s`、文件大小；按 `state.afterAction === 'download'` 或按钮触发的下载需求自动点击 `#gifDownload`；录制流程结束仅在不改变 `cached` 的情况下保持缓存供后续重新生成；结束后 `renderPreview(false)` 恢复舞台实时动画。

- [ ] **Step 4: 帧序列条与舞台帧预览**
  - `renderStrip()` 按 `cached.keptIndices` 重排缩略图节点，标注「原帧号」与选中态 `.is-selected`；点击单选并 `showFrameOverlay(origIdx)`，Ctrl/Cmd 切换多选、Shift 范围选；`#gifFrameCount` 显示保留帧数（如 `58 / 60` 当删过帧时，否则 `60`）。
  - `showFrameOverlay(origIdx)`：把 `cached.rawData[origIdx]` 按 `capW×capH` 放进 overlay canvas，在舞台视口内等比居中展示，角标显示帧号；提供关闭按钮恢复 iframe 实时预览。删帧后若无选中帧则自动关闭浮层。
  - 「删除选中」（至少留 1 帧，删到 0 时拦截并提示）、「每隔一帧删一帧」（`removeEveryOtherIndex`）、「恢复全部帧」均只改 `keptIndices` 并刷新 strip 与 `#gifRegenBtn` 高亮；此时可顺手用已缓存帧自动更新预览但不强制自动重编码（保持用户点击「重新生成 GIF」或自动 debounce 600ms 重编码？为避免用户删帧后还得点两次按钮，删帧操作后若有 ≥1 帧自动触发 `encodeFromCache`（防抖 500ms），同时「重新生成 GIF」按钮随时可手动点。设计文档强调“可直接重新生成”，自动防抖重编码体验更好且无需重抓帧，进度条可见。采用：删帧/抽帧后自动防抖 600ms 重编码；导出下拉参数变更只标记高亮不自动跑，避免改一项卡一次）。

- [ ] **Step 5: 更新 `htmlgif-workspace.css`**
  - 用显式语义分区类（`.gif__group`、`.gif__group--source`、`.gif__group--visual`、`.gif__group--export`、`.gif__actions` 等）替代 `nth-of-type` 与脆弱 `:has()` 定位；控制区桌面 3 列等宽分组卡片式布局（小标题 + 控件），底部通栏操作按钮行（开始录制主按钮 + 停止并生成 + 取消 + 重新生成 GIF）与进度条、结果区。
  - 帧缩略图 `.gif__thumb` 支持点击（cursor pointer）、边框高亮 `.is-selected`（品牌强调色），缩略图包裹 `.gif__thumbitem` 方便放帧号角标；透明/深色下可读。
  - 响应式：≤900px 单列、≤680px 分组内部两列/整行、≤420px 单列；按钮 flex-wrap，结果区窄屏单列。确保 375px 无横向滚动。

- [ ] **Step 6: 静态语法检查**
  - `node --check` 检查模块语法（ESM 用 `node --input-type=module --check < file` 或复制 `.mjs` 临时检查）与 `node --test tests/htmlgif-core.test.mjs` 通过。

### Task 3: 浏览器端到端验证与 README 更新

**Files:**
- Modify: `README.md`（更新工具表格中 HTML 转 GIF 说明与技术特点）
- 验证工具：本地 HTTP 服务器 + 浏览器预览工具（`preview_start` 或 Python `http.server` + Playwright/浏览器 MCP）

- [ ] **Step 1: 启动本地静态服务并用浏览器打开 `#/t/htmlgif`（tool id 需先从 `assets/js/app.js` 确认）。**
- [ ] **Step 2: 逐项验证设计文档「验收方式」1–7**（在页面上下文读取 `#gifDownload.href` 的 Blob，解析 GIF 字节里的 GCE delay 块、Image Descriptor 宽高、NETSCAPE2.0 循环块，断言 24fps/30fps 总延时误差 <1 帧、宽高比正确、循环标志正确；测试停止并生成、取消、实时手动+倒计时+点击高亮、删帧后重编码帧数与总时长、抖动+压缩、透明背景 dispose=2、深色模式与 375px 无横向溢出）。
- [ ] **Step 3: 修复验证发现的问题并回归。**
- [ ] **Step 4: 更新 README，查看 `git diff --stat` 确认改动范围整洁（不 commit）。**
