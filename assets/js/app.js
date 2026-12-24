/* 小抽屉 · 应用外壳：路由 / 主题 / 工具菜单 / 首页 */

const HERO_IMG = "assets/img/hero.jpg";

export const TOOLS = [
  {
    id: "tierlist",
    name: "从夯到拉榜单",
    emoji: "🏆",
    tag: "热门",
    desc: "拖拽即可把图片、文字分到不同层级，一键导出高清榜单图。",
    load: () => import("./tools/tierlist.js"),
  },
  {
    id: "password",
    name: "密码生成器",
    emoji: "🔐",
    tag: "安全",
    desc: "本地生成高强度随机密码，可调长度与字符组合，实时强度评估。",
    load: () => import("./tools/password.js"),
  },
  {
    id: "color",
    name: "颜色工具",
    emoji: "🎨",
    tag: "设计",
    desc: "HEX / RGB / HSL 互转，自动生成明暗与互补配色方案。",
    load: () => import("./tools/color.js"),
  },
  {
    id: "text",
    name: "文本工具",
    emoji: "📝",
    tag: "效率",
    desc: "字数统计、大小写转换、去重排序、JSON 格式化、Base64 编解码。",
    load: () => import("./tools/text.js"),
  },
  {
    id: "convert",
    name: "单位换算",
    emoji: "📐",
    tag: "效率",
    desc: "长度、重量、温度、面积、体积、数据、时间单位即时换算。",
    load: () => import("./tools/convert.js"),
  },
  {
    id: "qrcode",
    name: "二维码生成",
    emoji: "🔳",
    tag: "实用",
    desc: "输入文字或链接即可生成二维码，可调尺寸与容错级别并下载。",
    load: () => import("./tools/qrcode.js"),
  },
  {
    id: "htmlgif",
    name: "HTML 转 GIF",
    emoji: "🎬",
    tag: "创意",
    desc: "写一段 HTML/CSS/JS 动画，逐帧录制成 GIF，可调尺寸、时长与帧率。",
    load: () => import("./tools/htmlgif.js"),
  },
  {
    id: "screengif",
    name: "网页 GIF 录屏",
    emoji: "📹",
    tag: "实用",
    desc: "录制当前标签页或框选选定区域，直接生成 GIF 动图。纯前端本地处理，无需安装插件。",
    load: () => import("./tools/screengif.js"),
  },
  {
    id: "string",
    name: "羽毛球穿线法",
    emoji: "🏸",
    tag: "实用",
    desc: "内置 32 种穿线法走线图，可逐段演示走线顺序、缩放平移放大查看。",
    load: () => import("./tools/string.js"),
  },
  {
    id: "dataaudit",
    name: "数据验真",
    emoji: "🔎",
    tag: "实用",
    desc: "本地查验表格数据与汇总统计中的异常信号：末位数字、本福特定律、重复值、GRIM / SPRITE 等。",
    load: () => import("./tools/dataaudit.js"),
  },
];

const app = {
  view: document.getElementById("view"),
  menu: document.getElementById("toolsMenu"),
  menuBtn: document.getElementById("toolsMenuBtn"),
  cleanup: null,
};

/* ---------- Theme ---------- */
function initTheme() {
  const saved = localStorage.getItem("drawer.theme");
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = saved || (prefersDark ? "dark" : "light");
  document.documentElement.setAttribute("data-theme", theme);
  document.getElementById("themeToggle").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("drawer.theme", next);
  });
}

/* ---------- Tool menu ---------- */
function buildMenu() {
  app.menu.innerHTML = TOOLS.map(
    (t) => `
    <a class="menu__item" role="menuitem" href="#/t/${t.id}">
      <span class="menu__emoji" aria-hidden="true">${t.emoji}</span>
      <span class="menu__meta">
        <span class="menu__name">${t.name}</span>
        <span class="menu__desc">${t.desc}</span>
      </span>
    </a>`
  ).join("");
  app.menuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = app.menu.hidden;
    app.menu.hidden = !open;
    app.menuBtn.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", () => {
    app.menu.hidden = true;
    app.menuBtn.setAttribute("aria-expanded", "false");
  });
}

/* ---------- Home ---------- */
function homeHTML() {
  const cards = TOOLS.map(
    (t) => `
    <a class="card reveal" href="#/t/${t.id}">
      <div class="card__top">
        <span class="card__emoji" aria-hidden="true">${t.emoji}</span>
        <span class="tag ${t.tag === "热门" ? "tag--hot" : ""}">${t.tag}</span>
      </div>
      <h3 class="card__name">${t.name}</h3>
      <p class="card__desc">${t.desc}</p>
      <span class="card__go">打开工具
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
      </span>
    </a>`
  ).join("");

  return `
  <section class="hero">
    <div class="hero__grid">
      <div class="hero__copy">
        <span class="section-label reveal" style="--d:0ms">小抽屉 · Toolbox</span>
        <h1 class="hero__title reveal" style="--d:60ms">把一堆好用的小工具，<br>收进一个<em>抽屉</em>里。</h1>
        <p class="hero__lead reveal" style="--d:120ms">从夯到拉的榜单制作、密码、配色、文本处理、单位换算、二维码——打开即用，全部在本地运行。</p>
        <div class="hero__cta reveal" style="--d:180ms">
          <a class="btn btn--primary" href="#/t/tierlist">试试榜单工具</a>
          <a class="btn btn--ghost" href="#tools">浏览全部 ${TOOLS.length} 个工具</a>
        </div>
        <div class="hero__stats reveal" style="--d:240ms">
          <div class="hero__stat"><b>${TOOLS.length}</b><span>个小工具</span></div>
          <div class="hero__stat"><b>0</b><span>次数据上传</span></div>
          <div class="hero__stat"><b>纯前端</b><span>打开即用</span></div>
        </div>
      </div>
      <div class="hero__media reveal" style="--d:140ms">
        <div class="hero__frame">
          <img src="${HERO_IMG}" alt="抽屉里整齐摆放的日常小工具" loading="eager" />
          <span class="hero__badge"><span class="dot"></span>浏览器本地运行</span>
        </div>
      </div>
    </div>
  </section>

  <section class="tools" id="tools">
    <div class="section-head">
      <div>
        <span class="section-label">All tools</span>
        <h2>全部工具</h2>
      </div>
      <p>挑一个，直接开用。</p>
    </div>
    <div class="grid">${cards}</div>
  </section>
  `;
}

/* ---------- Tool page ---------- */
async function renderTool(meta) {
  app.view.innerHTML = `
    <div class="view-inner view--enter">
      <div class="toolhead">
        <span class="toolhead__emoji" aria-hidden="true">${meta.emoji}</span>
        <div>
          <h1 class="toolhead__title">${meta.name}</h1>
          <p class="toolhead__desc">${meta.desc}</p>
        </div>
      </div>
      <div class="toolbody" id="toolMount"></div>
    </div>`;
  const mount = document.getElementById("toolMount");
  try {
    const mod = await meta.load();
    if (typeof app.cleanup === "function") app.cleanup();
    app.cleanup = mod.mount(mount) || null;
  } catch (err) {
    console.error(err);
    mount.innerHTML = `<div class="panel"><p class="muted">工具加载失败：${err.message}</p></div>`;
  }
}

/* ---------- Router ---------- */
function setActiveNav(hash) {
  const isHome = hash === "" || hash === "#/" || hash === "#/home";
  document.querySelectorAll('[data-nav="home"]').forEach((el) => el.classList.toggle("is-active", isHome));
  document.querySelectorAll(".menu__item").forEach((el) => {
    el.style.background = hash === el.getAttribute("href") ? "var(--surface-2)" : "";
  });
}

async function router() {
  const hash = location.hash || "#/";
  if (app.cleanup) {
    try { app.cleanup(); } catch { /* noop */ }
    app.cleanup = null;
  }
  setActiveNav(hash);

  if (hash === "#tools") {
    // 首页锚点，仍渲染首页并滚动
    app.view.innerHTML = homeHTML();
    observeReveal();
    requestAnimationFrame(() => document.getElementById("tools")?.scrollIntoView({ block: "start" }));
    return;
  }

  const m = hash.match(/^#\/t\/([\w-]+)/);
  if (m) {
    const meta = TOOLS.find((t) => t.id === m[1]);
    if (meta) return renderTool(meta);
  }

  app.view.innerHTML = homeHTML();
  observeReveal();
  window.scrollTo({ top: 0, behavior: "auto" });
}

function observeReveal() {
  const els = app.view.querySelectorAll(".reveal");
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
      });
    },
    { threshold: 0.12 }
  );
  els.forEach((el) => io.observe(el));
  // 兜底：无论是否触发滚动，稍后都确保内容可见
  setTimeout(() => els.forEach((el) => el.classList.add("in")), 1200);
}

/* ---------- Boot ---------- */
initTheme();
buildMenu();
window.addEventListener("hashchange", router);
router();
