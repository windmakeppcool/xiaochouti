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
| 🎬 HTML 转 GIF | 写一段 HTML / CSS / JS 动画，逐帧录制成 GIF，可调尺寸、时长、帧率、清晰度与配色，支持透明背景与循环。参考 Chrome 网页捕获，纯前端「渲染 → 光栅化 → 量化 → 编码」。 |
| 🏸 羽毛球穿线法 | 内置 8 大穿线法（SZ / 李宁 / 尤尼克斯 / 威克多 / 张人基础 · 专业 21 横线 · 专业 22 横线 / 中圳法）共 32 种走线图，可拖拽进度逐段查看走线顺序、一键演示走线，支持孔标 / 线向图层开关与缩放平移。走线图整理自 [gguosong.gitlab.io/string](https://gguosong.gitlab.io/string/)，仅供学习参考。 |

## 技术特点

- 纯静态站点，**零构建依赖**，开箱即用
- 原生 ES Module + 哈希路由（`#/`、`#/t/<toolId>`），工具按需动态 `import()`
- CSS 设计系统（`:root` 变量），支持深色模式切换
- IntersectionObserver 入场动画
- HTML 转 GIF 采用帧精确录制：向预览 iframe 注入运行时 harness，接管 `performance.now` / `Date.now` / `requestAnimationFrame` / 定时器并逐帧推进虚拟时钟，配合 `getAnimations()` 冻结 CSS 动画，实现无漂移抓帧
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

## 许可

MIT
