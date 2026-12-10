(function (root) {
  'use strict';
  async function run(items, driver, ledger, signal, report) {
    const check = () => { if (signal.aborted) throw new Error('已停止'); };
    const summary = { success: 0, skipped: 0 };
    for (const [index, item] of items.entries()) {
      check();
      if (ledger.has(item.id)) { summary.skipped++; continue; }
      report(`${index + 1}/${items.length}：${item.label}`);
      await driver.open(item);
      check();
      const state = await driver.state(item);
      if (state === 'already') { ledger.set(item.id, 'already'); summary.skipped++; continue; }
      if (state !== 'ready') throw new Error('当前详情没有唯一可用的立即沟通按钮');
      // 在实际点击前记录尝试；结果不确定也不自动重试，避免重复发送。
      ledger.set(item.id, 'attempted');
      await driver.communicate(item);
      check();
      await driver.confirm(item);
      check();
      ledger.set(item.id, 'success');
      summary.success++;
      await driver.delay();
    }
    return summary;
  }
  if (typeof module !== 'undefined') module.exports = { run };
  else root.BossPageRunner = { run };
})(globalThis);
