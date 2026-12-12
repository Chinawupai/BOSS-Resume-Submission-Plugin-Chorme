(() => {
  const norm = value => String(value || '').normalize('NFKC').replace(/\s+/g, '');
  const root = () => document.querySelector('.c-expect-select');
  const entries = () => [...(root()?.querySelectorAll('.synthesis,.expect-item') || [])];
  const label = el => norm(el.querySelector('.text-content')?.textContent || el.textContent);
  function capture() {
    if (!root()) return null; // 搜索结果页可以没有求职意向栏。
    const selected = entries().filter(el => el.classList.contains('active'));
    if (selected.length !== 1) throw new Error('未能唯一识别当前求职板块，请等待页面加载后再启动');
    return { label:label(selected[0]), kind:selected[0].classList.contains('synthesis') ? 'recommend' : 'expect' };
  }
  let attemptKey = '', attempts = 0, clickedAt = 0, stableAt = 0;
  function restore(saved, key) {
    if (!saved) return true;
    if (attemptKey !== key) { attemptKey = key; attempts = 0; clickedAt = 0; stableAt = 0; }
    const candidates = entries().filter(el => label(el) === saved.label && el.classList.contains(saved.kind === 'recommend' ? 'synthesis' : 'expect-item'));
    if (candidates.length > 1) throw new Error(`原板块名称重复，无法安全恢复：${saved.label}`);
    if (!candidates.length) { stableAt = 0; return false; }
    const target = candidates[0], active = entries().filter(el => el.classList.contains('active'));
    if (active.length === 1 && active[0] === target) {
      if (!stableAt) stableAt = Date.now();
      return Date.now() - stableAt >= 800;
    }
    stableAt = 0;
    if (Date.now() - clickedAt < 2500) return false;
    if (attempts >= 3) throw new Error(`未能恢复原板块：${saved.label}；已停止，未继续投递`);
    // 使用页面的真实按钮，触发其职位列表和筛选刷新逻辑。
    target.click(); clickedAt = Date.now(); attempts++;
    return false;
  }
  globalThis.BossListContext = { capture, restore };
})();
