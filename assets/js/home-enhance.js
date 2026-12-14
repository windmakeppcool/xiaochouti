/* 小抽屉首页增强：搜索、分类筛选、结果计数 */
(() => {
  const view = document.getElementById("view");
  if (!view) return;
  function enhanceHome() {
    const section = view.querySelector("#tools");
    const grid = section?.querySelector(".grid");
    if (!section || !grid || section.querySelector(".tool-discovery")) return;
    const cards = [...grid.querySelectorAll(".card")];
    const categories = ["全部", ...new Set(cards.map(card => card.querySelector(".tag")?.textContent.trim()).filter(Boolean))];
    const bar = document.createElement("div");
    bar.className = "tool-discovery";
    bar.innerHTML = `
      <label class="tool-search"><input type="search" id="toolSearch" placeholder="搜索工具名称或功能…" autocomplete="off" aria-label="搜索工具"></label>
      <div class="tool-filters" role="group" aria-label="工具分类">
        ${categories.map((name, i) => `<button class="tool-filter${i === 0 ? " is-active" : ""}" type="button" data-category="${name}">${name}</button>`).join("")}
      </div>
      <p class="tool-results" aria-live="polite"></p>`;
    grid.before(bar);
    const input = bar.querySelector("#toolSearch");
    const count = bar.querySelector(".tool-results");
    const filters = [...bar.querySelectorAll(".tool-filter")];
    let category = "全部";
    function apply() {
      const query = input.value.trim().toLocaleLowerCase();
      let visible = 0;
      cards.forEach(card => {
        const haystack = card.textContent.toLocaleLowerCase();
        const tag = card.querySelector(".tag")?.textContent.trim() || "";
        const match = (!query || haystack.includes(query)) && (category === "全部" || tag === category);
        card.hidden = !match;
        if (match) visible++;
      });
      count.textContent = `显示 ${visible} / ${cards.length} 个工具`;
      let empty = grid.querySelector(".tool-empty");
      if (!visible && !empty) { empty = document.createElement("div"); empty.className = "tool-empty"; empty.textContent = "没有找到匹配的工具，试试其他关键词。"; grid.append(empty); }
      else if (visible && empty) empty.remove();
    }
    input.addEventListener("input", apply);
    filters.forEach(button => button.addEventListener("click", () => {
      category = button.dataset.category;
      filters.forEach(item => item.classList.toggle("is-active", item === button));
      apply();
    }));
    apply();
  }
  enhanceHome();
  new MutationObserver(enhanceHome).observe(view, { childList: true, subtree: true });
})();