// 浏览器会话内保存队列和图片，不把图片写入网站存储或磁盘。
const KEY = 'boss-roundtrip-v1';
let serial = Promise.resolve();
const publicState = state => { if (!state) return null; const { file, ...rest } = state; return rest; };
const isBoss = url => { try { const u = new URL(url); return u.origin === 'https://www.zhipin.com'; } catch { return false; } };
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.scope !== KEY) return;
  const operation = serial.then(async () => {
    if (!sender.tab || !isBoss(sender.url)) throw new Error('仅支持 BOSS 页面');
    let state = (await chrome.storage.session.get(KEY))[KEY];
    const save = () => chrome.storage.session.set({ [KEY]:state });
    if (message.action === 'start') {
      if (state && !['done','stopped'].includes(state.stage)) throw new Error('另一个逐家发图队列正在运行，请先停止');
      const p = message.payload;
      if (!isBoss(p.listURL) || !Array.isArray(p.items) || !p.items.length || !p.file?.dataURL?.startsWith('data:image/') || p.file.dataURL.length > 7500000) throw new Error('队列或图片无效（图片最大5MB）');
      state = { ...p, owner:sender.tab.id, child:null, stage:'list', index:0, runId:crypto.randomUUID(), updated:Date.now(), history:state?.history || {} };
      await save(); return publicState(state);
    }
    if (!state) return null;
    // 只接续本队列标签页，或它刚打开的聊天子标签页。
    if (sender.tab.id !== state.owner && sender.tab.id !== state.child) {
      if (message.action === 'get' && state.stage === 'await-chat' && !state.child && sender.tab.openerTabId === state.owner && /\/chat(?:[/?#]|$)/.test(new URL(sender.url).pathname) && Date.now() - state.updated < 30000) {
        state.child = sender.tab.id; await save();
      } else return null;
    }
    if (message.action === 'get') return { ...publicState(state), viewer:sender.tab.id };
    if (message.runId !== state.runId) throw new Error('队列已变化');
    if (message.action === 'stop') { state.stage = 'stopped'; state.error = message.error || '用户停止'; delete state.file; await save(); return publicState(state); }
    if (message.action === 'claim') {
      if (state.stage !== message.expected) return null;
      if (message.expected === 'list' && sender.tab.id !== state.owner) return null;
      if (message.expected === 'await-chat' && state.child && sender.tab.id !== state.child) return null;
      const next = { list:'greeting', 'await-chat':'uploading' }[message.expected];
      if (!next) throw new Error('无效阶段');
      state.stage = next; state.updated = Date.now(); state.claimDocument = sender.documentId; state.claimedTab = sender.tab.id;
      await save(); return { ...publicState(state), ...(next === 'uploading' ? { file:state.file } : {}) };
    }
    if (message.action === 'mark') {
      if (!['greeting','uploading'].includes(state.stage)) throw new Error('当前队列已停止');
      const key = state.items[state.index].id + '|' + state.file.hash;
      state.history[key] = message.value; await save(); return true;
    }
    if (message.action === 'next') {
      if (state.stage !== message.expected) throw new Error('队列已停止或阶段已改变');
      state.index++; state.stage = state.index >= state.items.length ? 'done' : 'list';
      state.updated = Date.now(); if (state.stage === 'done') delete state.file;
      await save(); return publicState(state);
    }
    if (message.action === 'chat') {
      if (state.stage !== 'greeting') throw new Error('队列已停止');
      state.stage = 'await-chat'; state.updated = Date.now(); await save(); return publicState(state);
    }
    if (message.action === 'return') {
      if (state.stage !== 'uploading') throw new Error('队列已停止');
      state.history[state.items[state.index].id + '|' + state.file.hash] = 'complete';
      const child = state.child;
      state.index++; state.stage = state.index >= state.items.length ? 'done' : 'list'; state.child = null; state.updated = Date.now();
      if (state.stage === 'done') delete state.file;
      await save();
      await chrome.tabs.update(state.owner, { url:state.listURL, active:true });
      if (child && child !== state.owner) await chrome.tabs.remove(child);
      return publicState(state);
    }
    throw new Error('未知队列操作');
  });
  serial = operation.catch(() => {});
  operation.then(result => reply({ ok:true, result }), error => reply({ ok:false, error:error.message }));
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => {
  serial = serial.then(async () => {
    const state = (await chrome.storage.session.get(KEY))[KEY];
    if (state && [state.owner,state.child].includes(tabId) && !['done','stopped'].includes(state.stage)) {
      state.stage = 'stopped'; state.error = '队列标签页已关闭'; delete state.file;
      await chrome.storage.session.set({ [KEY]:state });
    }
  }).catch(() => {});
});
