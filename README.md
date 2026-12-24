# 小抽屉 · Toolbox

一个纯前端的小功能聚合网站——把一堆常用小工具收进一个「抽屉」，打开即用，全部在浏览器本地运行，数据不上传服务器。

## 在线体验

开启 GitHub Pages 后访问：https://windmakeppcool.github.io/xiaochouti/

> 也可以本地打开：在项目根目录运行 `python3 -m http.server 5500`，然后访问 http://localhost:5500/

## 内置工具

| 工具 | 说明 |
| --- | --- |
| 🏆 从夯到拉榜单 | 拖拽把图片 / 文字分到不同层级（夯 / 顶级 / 人上人 / NPC / 拉），可编辑档位名、上传图片、套用预设档位，一键导出高清 PNG。参考 [conghangdaola.com](https://conghangdaola.com/) 的交互实现。 |
| 🔐 密码生成器 | 本地生成高强度随机密码，可调长度（4–64）与字符组合，实时评估强度与熵值。 |
| 🎨 颜色工具 | HEX / RGB / HSL 互转，自动生成明暗、互补、类似、三角配色方案。 |
| ✍️ 文本工具 | 字数统计、大小写转换、去重排序、JSON 格式化 / 压缩、Base64 与 URL 编解码。 |
| 📏 单位换算 | 长度、重量、面积、体积、数据、时间、速度、温度等单位换算。 |
| 🔲 二维码生成 | 输入文本 / 链接生成二维码，可调尺寸、容错级别与配色，支持下载 PNG。二维码库本地内置，离线可用。 |
| 🎬 HTML 转 GIF | 写一段 HTML / CSS / JS 动画，逐帧录制成 GIF。参考 Chrome Capture 录制设置，支持帧精确（虚拟时钟无漂移）与实时（真实时间戳计时、手动停止）双模式、3 秒倒计时、光标圆点与点击波纹高亮、最大输出分辨率等比缩放与 2× 超采样、随时「停止并生成」/「取消」、抖动去色带、帧间差分压缩、0.25×–4× 倍速与循环开关；抓帧一次后调整导出参数或点选删帧/抽帧均可免重录重新生成，编码在 Web Worker 中进行（失败自动回退主线程）。纯前端本地运行，支持透明背景。 |
| 📹 网页 GIF 录屏 | 录制真实网页画面并直接生成 GIF，提供「当前标签页」「选定区域」两个入口（参考 Chrome Capture 弹窗）：基于 `getDisplayMedia` 捕获标签页视频流，Canvas 裁切缩放到指定最大宽度与帧率后，由 Web Worker 流式编码为 GIF（全局调色板 + 帧间差分压缩 + 可选抖动），无需安装扩展、不经视频中间格式。支持录制时长、倒计时、十字准星拖拽框选、Document PiP 悬浮控制小窗与标签页标题计时（录制中不叠加遮挡画面的浮层），以及结果预览、下载和会话历史列表。 |
| 🏸 羽毛球穿线法 | 内置 8 大穿线法（SZ / 李宁 / 尤尼克斯 / 威克多 / 张人基础 · 专业 21 横线 · 专业 22 横线 / 中圳法）共 32 种走线图，可拖拽进度逐段查看走线顺序、一键演示走线，支持孔标 / 线向图层开关与缩放平移。走线图整理自 [gguosong.gitlab.io/string](https://gguosong.gitlab.io/string/)，仅供学习参考。 |
| 🔎 数据验真 | 本地查验数据中的异常统计信号：表格数据（CSV / TSV）做末位数字分布、本福特定律、重复值 / 重复行、小数位分布、分布形态检查；汇总统计（均值 / 标准差 / N 或百分比 / N）做 GRIM、SPRITE 与百分比一致性检查。结果按正常 / 可疑 / 高风险分级并附白话解释；仅为线索提示，不等同于造假证据。纯前端本地运行，数据不上传。 |

## 技术特点

- 纯静态站点，**零构建依赖**，开箱即用
- 原生 ES Module + 哈希路由（`#/`、`#/t/<toolId>`），工具按需动态 `import()`
- CSS 设计系统（`:root` 变量），支持深色模式切换
- IntersectionObserver 入场动画
- HTML 转 GIF 采用帧精确录制：向预览 iframe 注入运行时 harness，接管 `performance.now` / `Date.now` / `requestAnimationFrame` / 定时器并逐帧推进虚拟时钟（含固定种子随机数），配合 `getAnimations()` 冻结 CSS 动画，实现无漂移抓帧；实时模式记录每帧真实时间戳，保证成片时长与实际录制一致
- GIF 延时采用厘秒级误差累积分配（避免 24/30fps 取整漂移），帧间差分通过专用透明索引 + `dispose: 1`（透明背景用 `dispose: 2` 防残影）跳过未变化像素，显著减小体积
- 第三方库（qrcodejs、html2canvas、gifenc）本地内置，避免 CDN 依赖，保证离线可用

## 目录结构

```
.
├── index.html              # 站点外壳
├── assets/
│   ├── css/base.css        # 设计系统与样式
│   ├── data/string/        # 羽毛球穿线法走线图数据（32 个 SVG + 清单）
│   ├── img/hero.jpg        # 首页主视觉
│   ├── js/
│   │   ├── app.js          # 路由 / 主题 / 菜单 / 首页
│   │   └── tools/          # 各工具模块
│   │       ├── tierlist.js
│   │       ├── password.js
│   │       ├── color.js
│   │       ├── text.js
│   │       ├── convert.js
│   │       ├── qrcode.js
│   │       ├── htmlgif.js
│   │       └── string.js
│   └── vendor/
│       ├── qrcode.min.js
│       ├── html2canvas.min.js
│       └── gifenc.js
└── .gitignore
```

## 本地开发

无需安装任何依赖，用任意静态服务器托管根目录即可：

```bash
python3 -m http.server 5500
```

> Windows 上若因系统注册表将 `.js` MIME 关联为 `text/plain` 导致 ES Module 加载失败，可使用项目自带的本地服务器（显式设置 JS MIME 并禁用缓存）：
>
> ```bash
> python tests/dev_server.py 5500
> ```

## 测试

HTML 转 GIF 的纯计算核心（帧时间轴与删帧合并、厘秒延时分配、Bayer 抖动、帧间差分与 dispose 规则、输出尺寸、文件名模板）有独立 Node 单元测试（Node 22+，无需安装依赖）：

```bash
node --test tests/htmlgif-core.test.mjs
```

浏览器端到端回归测试（真实驱动本机无头 Chrome，覆盖帧率延时精度、Worker 回退、倒计时鼠标就位、随时停止/取消、透明背景与手机端布局）无需安装任何 npm 包，直接用 Node 运行：

```bash
node tests/htmlgif-e2e.mjs
```

「网页 GIF 录屏」的单元测试与端到端测试（含真实 `getDisplayMedia` 自动授权录制、模拟流框选像素级裁切验证、取消与路由清理、Worker 回退、移动端布局）：

```bash
node --test tests/screengif-core.test.mjs tests/screengif-encoder.test.mjs
node tests/screengif-e2e.mjs
```

## 许可

MIT
