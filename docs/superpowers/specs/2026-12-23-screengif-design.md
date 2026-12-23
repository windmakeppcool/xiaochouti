# 独立新工具「网页 GIF 录屏」简短设计

日期：2026-12-23
分支：`feat/screengif`（基于当前 HEAD `feat/htmlgif-recording` 切出，以保留已完成的 html2gif 增强并直接复用其纯计算模块）

## 目标与非目标

- **目标**：新增一个独立的工具「网页 GIF 录屏」（`id: "screengif"`，emoji 📹，自动出现在顶部「工具」菜单与首页卡片及路由 `#/t/screengif`）。
- **只做两个录制入口**（严格对应 Chrome Capture 弹窗红框两项）：
  1. **当前标签页**：录制当前标签页整个可视区域为 GIF。
  2. **选定区域**：录制后在页面上十字准星拖拽框选区域，录制该区域画面为 GIF。
- **只输出 GIF**。不做 WebM / MP4 视频导出、不录音（GIF 无音轨）、不做「全屏或应用程序窗口」第三个入口、不做编辑画图。
- 保持纯前端、零构建、离线可用（复用本地 `assets/vendor/gifenc.js`，不新增第三方库），所有数据本地处理不上传。

## 浏览器约束与交互流程

- 纯网页无法绕过浏览器原生共享弹窗：点击入口调用 `navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: fps, max: 60 } }, audio: false, preferCurrentTab: true })`（不支持 `preferCurrentTab` 语法的浏览器静默降级标准参数重试）。UI 明确提示「在浏览器弹窗中选择『标签页 → 当前标签页』并点击分享」。
- 非安全上下文或不支持 `getDisplayMedia` 时给出明确错误提示（需在 https 或 localhost 访问）。

### 流程 A：当前标签页
1. 点击「当前标签页」→ 用户确认共享 → 拿到 `MediaStream` 并监听 `videoTrack.onended`（用户点浏览器「停止共享」或按 Esc 时自动进入结束流程）。
2. 若设置了倒计时（0 / 3 秒，默认 3 秒），倒计时结束**后隐藏所有页面内遮罩**，等待约 60ms 再抓第一帧，保证 GIF 里无遮罩文字。
3. 录制中页面保持干净原样，不显示任何会进入画面的浮窗；通过以下三处提供状态与停止手段：
   - 修改 `document.title` 实时显示 `● 录制中 7s · 网页 GIF 录屏`（浏览器标签栏不在标签页画面内，零污染），结束后恢复原 title。
   - **Document Picture-in-Picture**（`window.documentPictureInPicture` 可用时自动开启一个约 280×170 的独立系统悬浮小窗）：内含计时器、已抓帧数、「停止并生成」与「取消」按钮。独立窗口不在标签页视频流内，不会污染 GIF。不支持或用户关闭小窗时静默回退，不影响录制。
   - 键盘 `Escape`（与浏览器停止共享配合，幂等收尾）或浏览器「停止共享」按钮。

### 流程 B：选定区域
1. 点击「选定区域」→ 用户确认共享（优先当前标签页，也可选屏幕其他区域画面，但裁切映射针对**当前标签页视频流视口坐标**——因此提示用户在共享框选「当前标签页」以获得精确选区）。
2. 授权拿到流后，页面立即显示全屏十字准星选区遮罩（`position: fixed; inset: 0; cursor: crosshair;`）：
   - 按住拖拽拉出矩形框，实时显示选框 `宽 × 高`（CSS 像素）与边框高亮，区域外半透明压暗；支持小于 16×16px 视为误触忽略。
   - 提供 `Esc` / 右键取消返回初始面板；也提供「全选整个视口」小按钮在遮罩顶部（松开选框后即移除遮罩）。
3. 确定选区后记录**视口坐标** `{x, y, w, h}`（clientX/clientY 相对视口）。移除选区 DOM 遮罩（画面 100% 干净），进入倒计时 → 开始抓帧。抓帧时按视频流实际分辨率等比换算源矩形：
   `scaleX = video.videoWidth / window.innerWidth`，`scaleY = video.videoHeight / window.innerHeight`，
   `sx = x * scaleX, sy = y * scaleY, sw = w * scaleX, sh = h * scaleY`（并钳制在视频帧边界内）。
   提示：选区对应固定的视口位置，录制中滚动页面会改变该区域显示的内容。

## 抓帧与 GIF 编码

- 隐藏 `<video muted playsinline autoplay>` 播放共享流。按目标 FPS（`10 / 15 / 20 / 24 / 30`，默认 `15`）用 `setTimeout` 节奏抓取：将 `<video>` 对应源矩形绘制到离屏 `<canvas>`（目标输出尺寸 = 选区或视口尺寸按最大输出宽度等比缩小）。
- **最大输出宽度**档位：`480 / 640 / 800（默认）/ 原始`（只缩小不放大，锁宽高比）。
- 颜色与画质选项：颜色数 `64 / 128 / 256`（默认 128，录屏文字多 128 兼顾体积与清晰度，或默认 256 更清晰——取 **256 默认**）、抖动开关（Bayer 8×8 有序抖动，默认关）、帧间差分压缩开关（默认开）、循环播放开关（默认开）。
- **Web Worker 流式增量编码**（内存恒定，停止后毫秒级完成，无需长时等待编码进度条）：
  - 复用 `htmlgif-core.js` 中纯函数（`quantizeDelaysCs`、`applyBayerDither`、`buildFrameIndices`、`getEncodeFlags`）序列化进 Blob Worker 执行。
  - 抓第 0 帧时先用其缩放后的像素通过 `gifenc.quantize`（`colors - 1` 色，末尾 push `[0,0,0,0]` 作 `transparentIndex`）生成全局调色板，保证所有帧共用全局色表（非 2 次幂由 gifenc 自动补齐 GCT）。
  - 每抓一帧记录时间戳 `ts` 并把像素 `ArrayBuffer`（新分配的拷贝）transfer 给 Worker；Worker **滞后一帧写入**：拿到第 `i+1` 帧时，用 `t[i+1] - t[i]` 经厘秒换算函数计算第 `i` 帧真实延时并 `writeFrame`；收到 `finish` 消息时用最近帧平均间隔写入最后一帧并 `finish()` 输出完整 GIF 字节回传主线程。
  - Worker 不可用或报错时自动回退主线程增量编码（同样逻辑在主线程执行，每帧 yield `setTimeout` 防卡顿；取消时可立即丢弃）。
  - 记录真实时间戳差使录制中途页面卡顿也不会导致成片速度漂移；延时最小 2cs（20ms）。

## 时长、停止与取消语义

- **录制时长**下拉档位：`5s / 10s / 15s（默认）/ 30s / 60s`。到达设定时长自动停止并生成 GIF；用户也可通过悬浮小窗按钮、Esc 或浏览器「停止共享」随时提前停止（已抓 ≥1 帧即生成，不足 2 帧自动补齐最小延时时长或提示至少录到 2 帧）。
- **取消**：悬浮小窗「取消」或切走当前工具路由触发 `cleanup()`：立即停止 `<video>`、关闭所有 video/audio tracks、终止 Worker、恢复 `document.title`、移除所有选区遮罩与键盘监听，不生成结果。
- 所有 `finish` / `onended` / Esc / 按钮停止路径都汇聚到幂等的 `stopAndEncode()`（用布尔锁 `finalizing` 保证只执行一次）。

## 结果区与会话历史

- 结果卡片：GIF 实时预览图（`<img>`）、尺寸 `宽×高`、帧数、总时长（秒）、文件大小；「⬇ 下载 GIF」（文件名模板输入框，默认 `screengif-{datetime}`，复用/共享文件名格式化逻辑或本地实现简化版支持 `{date}`/`{datetime}`）、「再来一次」（保留当前参数直接重新进入同一入口录制）。
- 会话历史：本次页面访问内保留最近录制结果列表（最多 12 条，超出丢弃最旧并 `revokeObjectURL`），每条可点击切换预览、单独下载、删除；组件卸载时释放全部 Blob URL。
- 同一时刻只允许一个录制流；开始新录制前若已有进行中的录制先取消。

## 文件与集成

- 新建 `assets/js/tools/screengif.js`（UI、getDisplayMedia 流管理、十字选区遮罩、Document PiP 控制窗、抓帧调度、Worker/主线程编码调用、结果与历史）。
- 新建 `assets/css/screengif.css`（两张大入口卡片、设置区、十字选区遮罩、结果与历史列表，遵循 `:root` CSS 变量支持深色模式与手机端；在 `index.html` `<head>` 中引入）。
- 修改 `assets/js/app.js`：在 `TOOLS` 数组注册 `{ id: "screengif", name: "网页 GIF 录屏", emoji: "📹", tag: "实用", desc: ..., load: () => import("./tools/screengif.js") }`（`htmlgif` 条目后也保留现有 html2gif 不变）。
- 为便于单测与 Worker 复用，可在 `assets/js/tools/` 新建或扩展纯函数小模块（如时间戳→厘秒延时序列 `delaysFromTimestamps`：输入毫秒时间戳数组，输出每个间隔厘秒整数（最小 2cs、误差累积），最后一帧用前序平均间隔，兼容单帧默认 100ms）。函数不依赖 DOM，配 Node 单测。
- 更新 `README.md` 工具表格增加「网页 GIF 录屏」说明。

## 自动化测试可行性

- 无头 Chrome 启动加 `--use-fake-ui-for-media-stream` 与 `--auto-select-desktop-capture-source=<标签页标题>` 可免手动弹窗自动批准 `getDisplayMedia` 标签页流。
- 用现有 `tests/` 下零依赖 CDP 测试模式扩展独立脚本 `tests/screengif-e2e.mjs`：验证两个入口录制出合法 `GIF89a`、当前标签页全幅宽高与设定最大宽度匹配、选定区域裁切后 GIF 像素与源画面特征色块位置对应（裁切准确）、时长秒数与帧延时不漂移、取消/清理无泄漏。单元测试跑纯延时/几何映射/文件名函数。
