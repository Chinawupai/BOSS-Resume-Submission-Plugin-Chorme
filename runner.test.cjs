const { test } = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('./runner.js');
const items = [{ id:'a', label:'A' }, { id:'b', label:'B' }];
function fixture(overrides = {}) {
  const calls = [];
  return { calls, driver: {
    open: async x => { calls.push(`open:${x.id}`); },
    state: async () => 'ready',
    communicate: async x => { calls.push(`send:${x.id}`); },
    confirm: async x => { calls.push(`confirm:${x.id}`); },
    delay: async () => {}, ...overrides
  } };
}
test('按顺序处理固定快照，每项等待确认后才继续', async () => {
  const { calls, driver } = fixture(); const ledger = new Map();
  assert.deepEqual(await run(items, driver, ledger, new AbortController().signal, () => {}), { success:2, skipped:0 });
  assert.deepEqual(calls, ['open:a','send:a','confirm:a','open:b','send:b','confirm:b']);
  assert.equal(ledger.get('b'), 'success');
});
test('已沟通的职位不再次发送', async () => {
  const { calls, driver } = fixture({ state: async () => 'already' });
  const result = await run(items, driver, new Map(), new AbortController().signal, () => {});
  assert.equal(result.skipped, 2); assert.deepEqual(calls, ['open:a','open:b']);
});
test('确认超时立即中断，重新启动也不重发结果不明项', async () => {
  const ledger = new Map(); const { calls, driver } = fixture({ confirm: async () => { throw new Error('timeout'); } });
  await assert.rejects(run(items, driver, ledger, new AbortController().signal, () => {}), /timeout/);
  assert.equal(ledger.get('a'), 'attempted'); assert.deepEqual(calls, ['open:a','send:a']);
  const retry = fixture();
  await run(items, retry.driver, ledger, new AbortController().signal, () => {});
  assert.deepEqual(retry.calls, ['open:b','send:b','confirm:b']);
});
test('停止后不发送下一项', async () => {
  const control = new AbortController();
  const { calls, driver } = fixture({ open: async () => { control.abort(); } });
  await assert.rejects(run(items, driver, new Map(), control.signal, () => {}), /已停止/);
  assert.deepEqual(calls, []);
});
test('缺失按钮不发送且不标记完成', async () => {
  const ledger = new Map(); const { calls, driver } = fixture({ state: async () => 'missing' });
  await assert.rejects(run(items, driver, ledger, new AbortController().signal, () => {}), /按钮/);
  assert.equal(ledger.size, 0); assert.deepEqual(calls, ['open:a']);
});
