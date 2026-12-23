# 网页 GIF 录屏（screengif）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在小抽屉新增独立工具「网页 GIF 录屏」，只提供「当前标签页」「选定区域」两个入口，只输出 GIF。

**Architecture:** 原生 `getDisplayMedia` 获取标签页视频流（`preferCurrentTab`）→ 隐藏 `<video>` 实时解码 → 按目标 FPS 用 `<canvas>` 裁切指定视口区域为 RGBA → Web Worker 中基于本地 `gifenc` 流式增量编码（滞后一帧以真实相邻时间戳差算厘秒延时；全局调色板 + 帧间差分压缩），停止即产出 GIF。纯计算逻辑独立在 `screengif-core.js` 供 Node 单测与 Worker 序列化复用。

**Tech Stack:** 原生 ES Module、`navigator.mediaDevices.getDisplayMedia`、Canvas 2D、Document Picture-in-Picture（渐进增强）、本地 `assets/vendor/gifenc.js`、复用 `htmlgif-core.js` 纯函数、Node `node:test` 单测、零依赖 CDP 无头 Chrome E2E。

**Spec:** `docs/superpowers/specs/2026-12-23-screengif-design.md`

## Global Constraints

- 严格只两个入口：`当前标签页`、`选定区域`；不做「全屏或应用程序窗口」入口、不导出 WebM/MP4、不录音、不做编辑画图。
- 纯静态零构建，不新增 npm 依赖、不添加根目录 `package.json`；只用已有本地 `assets/vendor/gifenc.js` 与已存在的 `./htmlgif-core.js` 导出函数（`quantizeDelaysCs`、`applyBayerDither`、`buildFrameIndices`、`getEncodeFlags`、`formatGifFilename`）。不改动现有 `htmlgif.js` 的行为。
- 所有中文文案使用简体中文；沿用 `:root` 变量与 `panel`/`btn`/`field`/`input`/`select`/`switch` 设计系统类，支持深色模式与 375px 手机端。
- 未经用户明确要求不执行 `git commit` / `git push`。
- 安全边界：抓帧期间必须移除/隐藏全部页面内选框与倒计时 DOM 遮罩，确保 GIF 不含工具 UI；`document.title` 修改必须在所有退出路径恢复原值；Blob URL 在删除历史或组件卸载时 `revokeObjectURL`。

## Review Focus

1. **倒计时/选框 DOM 进入 GIF**：抓帧第一帧必须在所有覆盖层移除且浏览器完成一次以上绘制后再取像素（E2E 像素断言：GIF 画面不含量测色遮罩色块）。
2. **滞后一帧延时与最后一帧**：第 i 帧延时来自 `ts[i+1]-ts[i]` 厘秒误差累积（最小 2cs、钳制时 carry 清零）；只有 1 帧时也用默认间隔（`1000/fps`）写出有效单帧 GIF 而不丢帧或除零；最后一帧用近期平均间隔补齐。单测覆盖 `computeIntervalDelayCs` 与序列组装。
3. **选区坐标缩放映射与非整数 DPR/越界**：`videoWidth` 不等于 `innerWidth`（如 Retina 2× 或浏览器缩放 125%）时，按 `videoWidth/innerWidth` 比例映射并钳制到视频帧边界，宽高至少 1px；小于 16×16 的误触拖拽返回 `null` 不进入录制。单测覆盖。
4. **并发与幂等结束**：用户点浏览器「停止共享」（`track.onended`）、按 `Esc`、点小窗「停止并生成」、到时自动停止在同一时刻先后触发，只执行一次收尾编码，不重复弹结果也不报错；选区拖拽阶段流已被用户停止时也能识别并干净回到初始态。E2E 覆盖。
5. **权限拒绝 / 非安全上下文 / 用户切走路由取消**：拒绝权限时界面回到可用初始态且无未捕获异常；选区拖拽中或录制中切走路由 `cleanup()` 必须关闭 tracks、终止 Worker、移除 body 上的固定遮罩和键盘监听、恢复 title 并回收全部 Blob URL。E2E 覆盖。

---

### Task 1: 纯计算模块 `screengif-core.js` 与单测

**Files:**
- Create: `assets/js/tools/screengif-core.js`
- Test: `tests/screengif-core.test.mjs`

**Interfaces:**
- `normalizeSelection(x0, y0, x1, y1, viewW, viewH, minSize = 16)` → `{x, y, w, h} | null`：支持任意方向拖拽（左上/右下/反向），先对坐标做 `Math.round` 并钳制到 `[0, viewW]` / `[0, viewH]`，计算宽高后若 `< minSize` 返回 `null`。
- `computeSourceRect(sel, innerW, innerH, videoW, videoH)` → `{sx, sy, sw, sh}`：`sel` 为 `null` 时取 `{x:0, y:0, w:innerW, h:innerH}`；`scaleX = videoW/innerW`、`scaleY = videoH/innerH`；`sx = clamp(round(sel.x*scaleX), 0, videoW-1)`、`sy = clamp(round(sel.y*scaleY), 0, videoH-1)`、`sw = clamp(round(sel.w*scaleX), 1, videoW - sx)`、`sh = clamp(round(sel.h*scaleY), 1, videoH - sy)`。
- `computeOutSize(srcW, srcH, maxOutWidth)` → `{outW, outH}`：当 `maxOutWidth > 0 && srcW > maxOutWidth` 时 `outW = round(maxOutWidth)` 否则 `round(srcW)`，`outH = max(1, round(srcH * outW / srcW))`，`outW` 最小 1。输入 `srcW/srcH` 取视频源像素宽 `sw` 与高 `sh`。
- `computeIntervalDelayCs(dtMs, carry = 0, minCs = 2)` → `{ cs, carry }`：`safeDt = Number.isFinite(dtMs) && dtMs > 0 ? dtMs : 100`；`raw = safeDt/10 + carry`；`rounded = Math.round(raw)`；若 `rounded < minCs` 返回 `{ cs: minCs, carry: 0 }`，否则返回 `{ cs: rounded, carry: raw - rounded }`。
- `computeLastDelayCs(intervalsMs, fallbackMs, minCs = 2)` → `number`（厘秒整数）：取 `intervalsMs` 最后至多 10 个正数间隔的均值（无有效值时用 `fallbackMs > 0 ? fallbackMs : 100`），`cs = Math.max(minCs, Math.round(avg/10))` 返回。

- [ ] **Step 1: 写失败单测 `tests/screengif-core.test.mjs`**（`node:test` + `assert/strict`）覆盖：
  - `normalizeSelection(300, 200, 100, 50, 800, 600)`（反向拖拽）→ `{x:100, y:50, w:200, h:150}`；越界拖拽 `(-50, -40, 900, 700)` → `{x:0, y:0, w:800, h:600}`；误触 `normalizeSelection(10, 10, 18, 18, 800, 600)`（8×8 < 16）→ `null`。
  - `computeSourceRect({x:100, y:50, w:200, h:120}, 800, 600, 1600, 1200)`（2× DPR）→ `{sx:200, sy:100, sw:400, sh:240}`；`sel=null` 时全幅 `{0,0,1600,1200}`；选区贴近右下越界时 `sx+sw <= videoW` 且 `sw>=1`。
  - `computeOutSize(1600, 1200, 800)` → `{outW:800, outH:600}`；`computeOutSize(400, 300, 800)` → `{outW:400, outH:300}`（只缩不放）；`computeOutSize(333, 222, 150)` → `{outW:150, outH:100}`。
  - `computeIntervalDelayCs`：24fps `1000/24` 连调 60 次累计 `cs` 和为 242cs 或 243cs（总误差 ≤20ms）且每次 `cs>=2`；连续短间隔 `dt=8` 后接 `dt=200` → 前段 `cs=2` 且 `dt=200` 那帧 `cs=20`（不吞时长）。
  - `computeLastDelayCs([40, 42, 40], 66)` → 4cs；`computeLastDelayCs([], 66)` → 7cs（66ms→7cs）；`computeLastDelayCs([], 0)` → 10cs（回退 100ms）。
- [ ] **Step 2: 运行 `node --test tests/screengif-core.test.mjs` 确认因模块不存在失败。**
- [ ] **Step 3: 实现 `assets/js/tools/screengif-core.js` 上述 5 个纯函数（注意 `computeIntervalDelayCs` 必须自包含不引用外部变量以便 Worker `.toString()`）。**
- [ ] **Step 4: 重跑 `node --test tests/screengif-core.test.mjs` 全部通过。**

### Task 2: 流式 GIF 编码器（Worker 优先 + 主线程同构回退）

**Files:**
- Create: `assets/js/tools/screengif-encoder.js`（独立小模块，封装流式编码会话，供 `screengif.js` 调用）

**Interfaces:**
- `export async function createGifStreamSession(opts, deps)` → `Promise<session>`
  - `opts`：`{ outW, outH, colors, dither, diff, loop, fps, gifencUrl }`（`gifencUrl` 为 `assets/vendor/gifenc.js` 绝对 URL 字符串）。
  - `deps`：`{ loadGifenc }`（主线程兜底时确保 `window.gifenc` 已加载的函数，由调用方传入）。
  - 返回 `session`：
    - `pushFrame(rgbaPixels, tsMs)`：接收 `Uint8ClampedArray`（必须是调用方刚 `getImageData` 得到的新数组）与相对录制起点的毫秒时间戳 `tsMs`；内部复制/直接移交其 buffer（调用方保证不复用该数组），通过 `postMessage` transfer 给 Worker 或主线程直接编码。
    - `finish()` → `Promise<{ bytes: Uint8Array, frames: number, totalMs: number }>`：排空最后一帧、返回完整 GIF 字节、总延时毫秒与实际写入帧数；0 帧时 reject `new Error('录制时间过短，未抓到有效画面帧')`。
    - `cancel()`：立即 `worker.terminate()`（若有）并释放引用，使后续 `pushFrame`/`finish` 安全无操作（`cancel` 后调用 `finish` reject `AbortError`）。
    - `usedWorker`：`boolean`（供 UI 提示/测试判断）。
- 实现要点：
  - Worker 代码字符串拼接 `${computeIntervalDelayCs.toString()}` 及从 `htmlgif-core.js` import 来的 `${quantizeDelaysCs}`（可选，若仅用 interval 算法则不需要）、`${applyBayerDither.toString()}`、`${buildFrameIndices.toString()}`、`${getEncodeFlags.toString()}`；脚本内 `self.window = self; importScripts(gifencUrl)`。
  - **无需 OffscreenCanvas**：主线程已经把像素缩放到精确 `outW×outH` 再送 Worker，Worker 只对 `Uint8ClampedArray` 做量化与写帧。
  - Worker 内部状态：`flags = getEncodeFlags({ transparentBg: false, diff: opts.diff })`；首帧（`pending` 尚空且未建 palette 时）用 `quantize` 采样约 32768 像素（步长抽样，透明不存在故全不透明像素 RGB）生成 `colors` 色调色板（`colors` 取 `flags.transparentIndexUsed ? opts.colors - 1 : opts.colors`），`fullPalette = flags.transparentIndexUsed ? base.concat([[0,0,0,0]]) : base`，`transparentIndex = flags.transparentIndexUsed ? fullPalette.length - 1 : 0`，`gif = gifenc.GIFEncoder()`，`prevData = null`，保存 `pending = { data, ts }` 暂不写。
  - 后续 `frame` 消息：`dt = ts - pending.ts`（>0 守卫），`intervals.push(dt)`，`{ cs, carry } = computeIntervalDelayCs(dt, carry)`，`carry` 更新，调用内部 `writePending(cs)` 写 `pending` 帧并更新 `pending = { data, ts }`。`writePending` 中 `work = dither ? data.slice() : data` → `applyBayerDither(work, outW, outH, opts.colors, false)` → `indices = buildFrameIndices({ rgba: work, prevRgba: flags.useDiff ? prevData : null, applyPalette: gifenc.applyPalette, palette: base, format: 'rgb565', transparentIndex, transparentBg: false, transparent: flags.transparent, useDiff: flags.useDiff })` → `prevData = data` → `gif.writeFrame(indices, outW, outH, { palette: written === 0 ? fullPalette : undefined, delay: cs * 10, repeat: opts.loop ? 0 : -1, transparent: flags.transparent, transparentIndex, dispose: 1 })` → `written++`，累计 `totalCs += cs`。
  - `finish` 消息：若 `written === 0 && !pending` → 回传 `{ type: 'error', message: '录制时间过短，未抓到有效画面帧' }`；否则若 `pending` 用 `computeLastDelayCs` 算最后一帧 `cs` 调 `writePending(cs)`，`gif.finish()`，`const bytes = gif.bytes()`，`postMessage({ type: 'done', buffer: bytes.buffer, frames: written, totalMs: totalCs * 10 }, [bytes.buffer])`。
  - 主线程回退：把同一段核心逻辑抽成模块内自包含函数 `createStreamCore(depsGifenc, computeIntervalDelayCsFn, coreFns)` 或直接共享同一个内联工厂函数字符串 —— 推荐在 `screengif-encoder.js` 写一个模块级自包含函数 `function createGifStreamCore(gifenc, fns) { ... return { push(data, ts), finish(), getStats() }; }`（内部不使用模块外部变量，所有依赖通过参数传入：`fns` 含 `computeIntervalDelayCs, applyBayerDither, buildFrameIndices, getEncodeFlags`）。这样：
    - Worker 中调用 `createGifStreamCore(self.gifenc, { computeIntervalDelayCs, applyBayerDither, buildFrameIndices, getEncodeFlags })`。
    - 主线程兜底直接调用 `createGifStreamCore(window.gifenc, { computeIntervalDelayCs, applyBayerDither, buildFrameIndices, getEncodeFlags })`（import 自对应模块），返回对象同步可用（包一层 Promise/queueMicrotask 或同步接口都兼容 `pushFrame`/`async finish`）。一处核心两份执行环境，无重复代码。
  - Worker 失败回退策略：`Worker` 构造失败、`onerror`/`fatal` 在收到首个 `done` 前发生 → 自动丢弃 Worker 会话，用已缓存帧回放？**注意：流式编码帧已 transfer 给 Worker，若 Worker 中途挂掉，已 transfer 的帧在主线程已 detach 无法重放！**
    - **Ruling 方案**：为保证 Worker 中途异常不丢录制内容，主线程在 `pushFrame` 时把每帧数据**保留在内存列表**（或直接不 transfer 而是 structured clone 传递普通 `postMessage`——普通 `postMessage(buf)` 不放进 transfer list 时浏览器会复制 buffer，主线程数组不 detach！）→ 用**结构化克隆 `postMessage({type:'frame', buffer: copy}, /* 不传 transfer list */)`** 传像素副本，Worker 挂了主线程仍有全部原始 `rawFrames` 可以瞬间切到主线程核心重放编码！内存代价与之前 html2gif 全帧缓存相当（15s@15fps=225 帧 × 800×450×4B 上限约 600MB，高码率长录制偏大）。
    - **更省内存的折中**：主线程只在 Worker **未进入稳态**前保留小量帧？过度复杂。简单且稳的方案：**主线程 pushFrame 只保留轻量 rawFrames（`Uint8ClampedArray` 原数组），postMessage 时用 `data.slice()` 的 buffer 做 transfer**（只多复制一份转移，原始 `rawFrames[i]` 不动！）。峰值内存 = 缓存原始帧 + GIF 结果，在 800×450、15fps、15s（225 帧）下约 `225 × 1.44MB ≈ 324MB` 桌面可接受；同时用 `effectiveCaptureScale` 思路限制超大输出总像素（例如 `maxOutW` 默认 800、60s 60fps 时通过内存预算自动提示或降低 `maxOutW`）——在 UI 录制前用 `computeOutSize` 与预计最大帧数估算像素总量，超过约 450MB 自动等比下调本次输出宽度（和 htmlgif 相同策略，用户可见提示）。Worker 失败回退时直接把这批 `rawFrames` 顺序喂给主线程 `createGifStreamCore`（同步快速编码，只在 `finish` 或异常路径触发）并销毁坏掉的 Worker，保证录制成果不丢！

- [ ] **Step 1: 写 Node 单测覆盖 `createGifStreamCore`（`tests/screengif-encoder.test.mjs`）**：用 Node 直接加载本地 `assets/vendor/gifenc.js`（读取文件文本后在 `vm` 沙箱或设置 `globalThis.window = globalThis` 后 `import` 执行获得 `window.gifenc`）作为真实编码器依赖（非 mock！），结合真实纯函数 `computeIntervalDelayCs / applyBayerDither / buildFrameIndices / getEncodeFlags` 实例化 `createGifStreamCore`：
  - 生成 5 帧 40×30 纯红/纯蓝交替 RGBA（`ts = 0, 40, 80, 120, 160`），`push` 后 `finish()` → 返回 `Uint8Array`，开头 `GIF89a`，解析 GCE 延时与 Image Descriptor 块断言 `frames = 5`、宽高 `40×30`、延时均为 4cs 左右且总时长 `200ms ±10ms`、`loop` 开关对应 NETSCAPE 块有无。单帧（只 push 1 帧 ts=0）也能 `finish` 出 1 帧合法 GIF；0 帧 `finish` 抛错。
- [ ] **Step 2: 运行单测确认 `createGifStreamCore` 未定义失败。**
- [ ] **Step 3: 实现 `assets/js/tools/screengif-encoder.js`（自包含核心工厂 + Worker 包装会话 + 失败自动用主线程保留帧重放）。**
- [ ] **Step 4: 重跑单测与全部已有单测（`node --test tests/*.test.mjs`）通过。**

### Task 3: `screengif.js` 工具界面、选区与录制流程 + CSS + 注册

**Files:**
- Create: `assets/js/tools/screengif.js`
- Create: `assets/css/screengif.css`
- Modify: `index.html`（`<head>` 添加 `<link rel="stylesheet" href="assets/css/screengif.css" />`）
- Modify: `assets/js/app.js`（`TOOLS` 数组在 `htmlgif` 后注册 `screengif`）

**Interfaces / DOM IDs（供 E2E 使用）：**
- 工具 id：`screengif`（`name: "网页 GIF 录屏"`, `emoji: "📹"`, `tag: "实用"`，`desc: "录制当前标签页或框选选定区域，直接生成 GIF 动图。纯前端本地处理，无需安装插件。"`）。
- 入口按钮：`#sgRecordTab`（当前标签页）、`#sgRecordRegion`（选定区域）——两张并排大卡片按钮（`button`），各含图标、标题、一句话说明。非 `getDisplayMedia` 环境下按钮不隐藏，点击给明确错误提示（也可在引导条提示需 https/localhost）。
- 参数控件：`#sgDur`（5/10/15/30/60，默认 15）、`#sgFps`（10/15/20/24/30，默认 15）、`#sgMaxW`（480/640/800/0，默认 800）、`#sgCountdown`（0/3，默认 3）、`#sgColors`（64/128/256，默认 256）、`#sgDither`、`#sgDiffOpt`（默认 checked）、`#sgLoop`（默认 checked）、`#sgFilename`（text，默认 `screengif-{datetime}`）。
- 状态与提示：`#sgStatus`（`data-state="idle|selecting|countdown|recording|encoding|done|error"`）与 `#sgStatusText`、`#sgMsg`（引导与错误提示区）。
- 状态面板（录制中仅在选择区外或不污染时——按设计采用干净页策略，页面主体保留面板但**当选区覆盖面板时用户可看到提示**；为保证 GIF 画面干净，录制中我们在页面左上角/原面板处显示的状态卡片在抓帧期间**移出或隐藏**？按 spec 流程 A 第 3 点：录制中页面保持干净原样不显示可见浮窗——因此录制中把 `#sgLivePanel` 以 `visibility:hidden`？不可见按钮用户没法点——按设计：录制状态只显示在 `document.title` 与 Document PiP 小窗；页面原面板处显示**静态提示卡片**（如果用户录的是整个当前标签页且当前页面静止，静态提示卡片会一直留在录制画面里——同样会进 GIF！）。**正确结论**：当共享流就是当前标签页时，页面上任何新出现的 DOM 卡片都会进 GIF！所以进入 `recording` 阶段时工具区只显示**录制前就已存在的静态内容**？录制前工具卡片本来就存在于工具页面 DOM 里！如果用户选「当前标签页」共享了整个工具页，那录出来的 GIF 本来就是工具页面本身（就像 Chrome Capture 录当前标签页录下的是标签页上的网页一样）！关键在于**不额外叠加半透明遮罩、十字框、倒计时大字**，保持普通网页正常排版即可（工具页的录制中状态卡片作为普通流内元素显示计时与「停止并生成」按钮，用户看到状态同时它就在页面排版里——当用户在录制中切到别的标签页时更是完全不在画面内）。补充：选区模式下流内状态面板可能被选区包含，可把状态条用 `position: fixed` 放在**选区外**（计算上下左右哪侧空间 ≥64px 放哪侧，空间都不够则放右下角并 `pointer-events:auto`，且给「隐藏状态条（画面最干净）」切换？不必复杂——统一放选区外侧第一条，若放不开则用 Document PiP 承担按钮、页内隐藏状态条）。简化实现：页内 `#sgLivePanel` 默认显示在流内结果/状态区位置（文档流元素，非遮罩），录制期间展示计时、「停止并生成」「取消」按钮；文档说明「录制当前标签页时，页面上的可见控件会入镜；想录制纯净网页画面可切换到要演示的标签页，或配合悬浮小窗/隐藏状态开关」。再加一个 checkbox 参数「录制时隐藏页内状态条（画面更干净，用悬浮小窗或浏览器停止按钮控制）」默认勾选（默认最干净！用户勾掉即可看到页内停止按钮）——这样默认体验零污染且把选择权交给用户。默认勾选时抓帧阶段 `#sgLivePanel` 用 `hidden` 隐藏，页面完全保持录制前正常外观，计时走 `document.title` + Document PiP。
- 选区遮罩（`document.body` 下）：`#sgRegionOverlay`（含拖拽框 `#sgRegionBox` 与尺寸标签 `#sgRegionSizeLabel`、顶部工具条含 `#sgRegionFullBtn`「框选整个视口」与 `#sgRegionCancelBtn`「取消 (Esc)」）。注意 `mousedown` 在顶部工具条按钮上 `stopPropagation` 避免触发拖拽；拖拽中 `mousemove`/`mouseup` 绑在 `window`（`pointerdown`/`pointermove`/`pointerup` + `setPointerCapture` 或 window 监听均可，统一用 Pointer Events `pointerdown/pointermove/pointerup` 处理鼠标触控）。右键 `contextmenu` 取消。
- 倒计时遮罩（`document.body` 下）：`#sgCountdownOverlay`（大数字居中，无边框装饰）。开始抓帧前移除并从 DOM `remove()`，`await sleep(90)` 后再开始抓帧。
- Document PiP 小窗（非页面 DOM，不进画面）：`window.documentPictureInPicture?.requestWindow({ width: 300, height: 180 })` → 在小窗 document body 内注入内联样式与按钮「停止并生成」「取消」与计时文本；监听小窗 `pagehide`（用户手动关掉小窗不中断录制，只不再更新小窗 UI）；主流程结束时 `pipWindow.close()`。
- 结果区：`#sgResult`（默认 `hidden`）含 `<img id="sgResultImg">`、`#sgResultMeta`（尺寸/帧数/时长/大小）、`<a id="sgDownload" download>`、「再来一次」按钮 `#sgAgainTab` / 或直接 `#sgRetry` 按上次模式重录、`#sgCopyTip` 不需要；历史列表 `#sgHistory`（每次成功录制 push 一项 `{id, url, blob, name, meta, modeLabel, timeText}`，最多保留 12 项超出 shift 并 revoke，可点击切换当前预览、单独删除按钮）。
- 流程与状态机（关键函数）：
  - `let active = null`：`{ mode, phase: 'preparing'|'selecting'|'countdown'|'recording'|'encoding', cancelled, stopRequested, stream, video, track, session, canvas, ctx, timerId, titleOriginal, pipWin, pipEls, rafTimer, outW, outH, frameCount, startPerf, nameSnapshot }`。
  - `stopAndEncode(reason)`：幂等守卫 `if (!active || active.finalizing) return; active.finalizing = true;` → 清理采集调度 timer、关闭 tracks、停 video、清遮罩、关 PiP、恢复 `document.title` → 若 `cancelled` 或 `frames === 0` 且非提前停止：走取消清理回 idle（提示文案区分「已取消」与「共享已结束但未抓到画面」）→ 否则 `phase='encoding'` 调 `session.finish()` → 成功 push 历史、显示 `#sgResult`、设 `#sgDownload` href/download 文件名（用 `formatGifFilename` 从 `htmlgif-core.js` 导入）、状态 `done`；异常则状态 `error` + `#sgMsg` 展示原因；最后 `active = null` 并刷新按钮可用态。
  - `cancelRecording()`：置 `active.cancelled = true` 后调 `stopAndEncode('cancel')` 立即收尾（编码阶段取消则 `session.cancel()` 终止 Worker 丢弃）。
  - `keydown` 全局监听：`Escape` → 若在选区阶段取消选区（reject 选区 Promise `null`）；若在倒计时/录制阶段调 `cancelRecording()` 还是 `stopAndEncode()`？**Esc 用户体验预期**：Chrome 按 Esc 是「停止共享」，应触发**停止并生成**而不是丢弃！所以约定：选区阶段 Esc = 取消选区回面板；倒计时阶段 Esc = 取消倒计时回面板（未录帧无产出）；录制阶段 Esc = **停止并生成**（与浏览器停止共享一致）；取消丢弃通过按钮「取消」（页内状态面板开启时或 PiP 小窗内）触发。文档里写清。全局键盘监听在 cleanup 移除；只在 `active` 存在时响应，避免抢占页面其他输入 Esc。
  - 抓帧调度循环：自排 `setTimeout` 按 `interval = 1000 / fps` 以 `nextAt = startPerf + frameCount * interval` 对齐节奏；每帧检查 `!active || active.cancelled || active.finalizing || video.readyState < 2`（视频未就绪跳过本次计数仍推进 nextAt？若跳过不计入帧数并短延迟 16ms 重试）。抓帧用 `drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH)`；推入 `session.pushFrame(pixels, nowRel)`（`pushFrame` 内可能因 Worker 传输有界队列积压——Worker 同步处理很快，15-30fps 每帧量化一帧几十毫秒，一般跟得上；若积压超 15 帧可丢当前非关键帧？直接顺序 push 保证时间戳连续即可）。更新 title 计时与 PiP 文本；若 `nowRel >= state.duration * 1000` 调 `stopAndEncode('time')`。
  - 组件 `cleanup()`：`cancelled` 标记立即终止 session、关闭 stream tracks、清空 video srcObject、关 PiP、移除 body 下 `#sgRegionOverlay` 与 `#sgCountdownOverlay`、移除 `keydown`、恢复 `document.title`、revoke 所有历史与当前 Blob URL。

- [ ] **Step 1: 实现 `screengif.js` 与 `screengif.css`**（界面清爽：顶部两张大入口卡片并排带图标与说明、紧凑 4 列参数网格、引导提示条、状态/录制控制区、结果预览与历史卡片网格；移动端单列、深色模式正常、375px 无横向溢出）。注册 `index.html` CSS 与 `app.js` TOOLS。
- [ ] **Step 2: 运行 `node --check`（ESM 语法检查）与全部 Node 单测确认无回归。**

### Task 4: 真实无头 Chrome E2E（自动批准屏幕共享）与 README 更新

**Files:**
- Create: `tests/screengif-e2e.mjs`
- Modify: `README.md`（新增工具行与测试命令说明）

- [ ] **Step 1: 编写 `tests/screengif-e2e.mjs`**（沿用 `tests/htmlgif-e2e.mjs` 内置静态服务器 + CDP 客户端模式，额外启动参数加 `--use-fake-ui-for-media-stream` 与 `--auto-select-desktop-capture-source=<标签页标题关键字>`，以自动授权 `getDisplayMedia`）：
  - 验证 `getDisplayMedia` 能否在无头 Chrome 自动拿到流（若 `--auto-select-desktop-capture-source` 在无头模式只支持 screen/monitor，则记录实际 `displaySurface` 并据实断言工具流程——工具两个入口本身不限制流 surface，只按视口裁切；E2E 用真实 `videoWidth/innerWidth` 换算断言像素映射正确即可，并对用户手工运行时写明共享框优先选「当前标签页」）。
  - 用例 1：**当前标签页录制**：设时长 2s、fps 10、倒计时 0、最大宽 480、隐藏状态条默认开 → 点击 `#sgRecordTab` → 等状态 `done` → 解析 GIF：合法 `GIF89a`、宽度 ≤ 480（全幅视口时宽=预期值，比例锁正确）、帧数 ≥ 10、非空大小、标题恢复原值、无残留遮罩 DOM。
  - 用例 2：**选定区域裁切准确**：先在页面注入一块固定视口坐标的鲜明纯色测试源（例如左上半屏纯绿 `#00ff00`、右下半屏纯品红 `#ff00ff` 的 fixed 测试块——录制完成后立即移除该测试块以免污染后续），框选其中一个象限区域（用 CDP `Input.dispatchMouseEvent` 真实鼠标按下-移动-松开在页面上拉出矩形，验证十字选区真实可用！）→ 录制该选区 → 等 GIF 生成 → 解码 GIF 首帧 canvas 统计主色调像素：90% 以上像素应为所选象限的目标颜色（证明裁切坐标与视频流映射准确，且框选遮罩未入镜！）。注意选区鼠标拖拽发生在遮罩上、倒计时 0、抓帧前移除测试块会改变画面——所以测试色块应在录制期间保留，录完再移除，同时断言 GIF 中不含选框边框颜色（选框边框设为与测试色不同的青色 `#00ffff`，断言 GIF 像素里几乎无 `#00ffff` 色像素即可证明框线未入镜！）。
  - 用例 3：**Esc 停止并生成 & 切走路由清理**：录制中触发 `track.stop()`（模拟浏览器停止共享）→ 自动生成结果不报错；再次录制中导航到 `#/` 首页 → 等待 1s → 确认所有 tracks `readyState === 'ended'`、无残留 `#sgRegionOverlay`、返回 `#/t/screengif` 可正常初始化。
  - 用例 4：375px 移动端布局无横向溢出 + 深色模式渲染。
- [ ] **Step 2: 运行 `node tests/screengif-e2e.mjs` 直至全过；同时跑 `node --test tests/*.test.mjs` 确认全仓库单测不回归。**
- [ ] **Step 3: 更新 `README.md` 并核对 `git status` 改动整洁（不 commit）。**
