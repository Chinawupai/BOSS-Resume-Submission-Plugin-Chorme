(() => {
  'use strict';
  const norm = value => String(value || '').normalize('NFKC').replace(/[\s\u200B-\u200F\uFEFF]/g, '').trim();
  const visible = el => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const rows = () => [...document.querySelectorAll('.chat-user .friend-content')].filter(visible);
  function identity(row) {
    const box = row.querySelector('.name-box');
    const parts = box ? [...box.children].filter(el => el.tagName === 'SPAN').map(el => norm(el.textContent)).filter(Boolean) : [];
    if (parts.length < 2 || !norm(row.querySelector('.name-text')?.textContent)) throw new Error('会话缺少联系人或公司信息');
    return { key:JSON.stringify(parts), parts, label:parts.join(' · ') };
  }
  function locate(item) {
    const found = rows().filter(row => identity(row).key === item.key);
    if (found.length !== 1) throw new Error(`会话不存在或身份重复：${item.label}`);
    return found[0];
  }
  function checkedPane(item) {
    const selected = rows().filter(row => row.classList.contains('selected'));
    if (selected.length !== 1 || identity(selected[0]).key !== item.key) throw new Error('选中的联系人发生变化，已停止');
    const panes = [...document.querySelectorAll('.chat-conversation')].filter(visible);
    if (panes.length !== 1) throw new Error('聊天窗口不唯一');
    const pane = panes[0];
    const base = pane.querySelector('.top-info-content .base-info');
    const headerName = norm(base?.querySelector('.name-text')?.textContent);
    // 公司/职称可能多包一层 div/span；仍要求完整字段相等，不做包含式匹配。
    const headerParts = base ? [...base.querySelectorAll('span')].filter(visible).map(el => norm(el.textContent)) : [];
    if (base) {
      const walker = document.createTreeWalker(base, NodeFilter.SHOW_TEXT);
      let node; while ((node = walker.nextNode())) if (visible(node.parentElement)) headerParts.push(norm(node.textContent));
    }
    if (headerName !== item.parts[0]) throw new Error(`聊天联系人未匹配：目标“${item.parts[0]}”，页面“${headerName || '加载中'}”`);
    const missing = item.parts.slice(1).filter(value => !headerParts.includes(value));
    if (missing.length) throw new Error(`聊天顶部字段未匹配：${missing.join('、')}；页面字段：${[...new Set(headerParts)].filter(Boolean).join(' / ') || '加载中'}`);
    if (item.jobTitle && norm(pane.querySelector('.position-name')?.textContent) !== norm(item.jobTitle)) throw new Error('聊天职位与沟通记录不一致');
    return pane;
  }
  function ownMessages(pane) { return [...pane.querySelectorAll('.chat-message .message-item.item-myself[data-mid]')]; }
  async function sendOne(item, file, markAttempt, signal, report) {
    const check = () => { if (signal.aborted) throw new Error('已停止'); };
    async function wait(fn, reason, timeout = 20000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) { check(); const result = fn(); if (result) return result; await new Promise(resolve => setTimeout(resolve, 150)); }
      throw new Error(reason);
    }
    check();
    const target = locate(item);
    // 逐家流程已由“继续沟通”选中目标，再点一次会触发二次加载。
    if (!target.classList.contains('selected')) target.click();
    async function stablePane() {
      let since = 0, lastError = '', found;
      try {
        return await wait(() => {
          try {
            const next = checkedPane(item);
            if (next !== found) { found = next; since = 0; }
            if (!since) since = Date.now();
            return Date.now() - since >= 700 ? next : null;
          } catch (error) { since = 0; found = null; lastError = error.message; return null; }
        }, '身份信息未稳定', 15000);
      } catch (error) { check(); throw new Error(lastError || error.message); }
    }
    let pane = await stablePane();
    if (norm(pane.querySelector('.chat-input')?.textContent)) throw new Error('当前聊天有未发送草稿，请先处理草稿');
    let inputs = [...pane.querySelectorAll('.btn-sendimg input[type="file"]')];
    if (inputs.length !== 1 || inputs[0].disabled) throw new Error('图片上传入口未找到或不可用');
    // 保存“尝试过”后才触发上传；刷新、超时也不会自动重发同一图片。
    await markAttempt(); check();
    pane = await stablePane();
    inputs = [...pane.querySelectorAll('.btn-sendimg input[type="file"]')];
    if (inputs.length !== 1 || inputs[0].disabled) throw new Error('图片入口在加载后发生变化，未上传');
    if (norm(pane.querySelector('.chat-input')?.textContent)) throw new Error('当前聊天出现未发送草稿，未上传');
    const before = new Set(ownMessages(pane).map(el => el.getAttribute('data-mid')));
    let changed = false;
    const observer = new MutationObserver(() => { try { checkedPane(item); } catch { changed = true; } });
    observer.observe(document.querySelector('.chat-container') || document.body, { subtree:true, childList:true, attributes:true, characterData:true });
    try {
      const transfer = new DataTransfer(); transfer.items.add(file);
      inputs[0].value = ''; inputs[0].files = transfer.files;
      check(); checkedPane(item);
      inputs[0].dispatchEvent(new Event('change', { bubbles:true }));
      report('图片已交给网站上传，等待新图片消息显示发送成功…');
      return await wait(() => {
        if (changed) throw new Error('上传过程中会话身份发生变化，已停止；请检查刚才的发送结果');
        checkedPane(item);
        const fresh = ownMessages(pane).filter(el => !before.has(el.getAttribute('data-mid')));
        if (fresh.some(el => el.querySelector('.status-fail,.status-error') || /发送失败/.test(el.textContent))) throw new Error('网站提示发送失败；不会自动重发');
        const images = fresh.filter(el => [...el.querySelectorAll('.message-content img')].some(img => !img.classList.contains('image-circle') && img.complete && img.naturalWidth > 0));
        if (images.length > 1) throw new Error('出现多条新图片消息，无法唯一确认发送结果');
        const sent = images.find(el => el.querySelector('.message-status.status-delivery,.message-status.status-read'));
        return sent ? sent.getAttribute('data-mid') : null;
      }, '未确认图片发送成功，已停止且不会重发。若网站弹出图片预览，请手动处理后核对结果', 30000);
    } finally { observer.disconnect(); }
  }
  function mount(ui, log) {
    const section = ui.getElementById('image-actions'); if (!section) return;
    section.innerHTML = `<p>在消息页选择图片，检查名单后勾选收件人。按身份匹配，不按消息行号发送。</p>
      <button id="scan-chats">检查消息列表</button><button id="select-chats">勾选当前名单</button>
      <div id="chat-targets" style="max-height:160px;overflow:auto"></div>
      <button id="send-images">向勾选会话发图</button><button id="stop-images" disabled>停止发图</button>
      <p>仅处理当前已加载的会话；重名会话不发送。发送期间不要切换会话或手动发消息。</p>`;
    const $ = id => ui.getElementById(id);
    let targets = [], controller = null, busy = false;
    const historyKey = 'boss-image-attempts-v1';
    $('scan-chats').onclick = () => {
      try {
        const counts = new Map(); targets = rows().map(identity);
        targets.forEach(item => counts.set(item.key, (counts.get(item.key) || 0) + 1));
        if (!targets.length) throw new Error('请进入 BOSS 消息页并打开一个会话');
        let queued = []; try { queued = JSON.parse(localStorage.getItem('boss-image-targets-v1') || '[]'); } catch { /* 没有历史队列 */ }
        const list = $('chat-targets'); list.replaceChildren();
        targets.forEach((item, index) => {
          const row = document.createElement('label'), box = document.createElement('input');
          box.type = 'checkbox'; box.style.width = 'auto'; box.dataset.index = index;
          box.disabled = counts.get(item.key) !== 1;
          const matches = queued.filter(job => item.parts.slice(1).includes(norm(job.company)));
          if (matches.length === 1 && !box.disabled) { box.checked = true; item.jobTitle = matches[0].title; }
          row.append(box, document.createTextNode(item.label + (box.disabled ? '（身份重复，禁用）' : ''))); list.append(row);
        });
        log(`识别 ${targets.length} 个已加载会话。自动勾选的是能唯一匹配本工具沟通记录的公司；请核对名单。`);
      } catch (error) { log(error.message); }
    };
    $('select-chats').onclick = () => { for (const el of $('chat-targets').querySelectorAll('input:not(:disabled)')) el.checked = true; };
    $('stop-images').onclick = () => controller?.abort();
    $('send-images').onclick = async () => {
      if (busy) return;
      busy = true;
      let locked = false;
      const blockClicks = event => { if (!event.composedPath().includes(ui.host)) { event.preventDefault(); event.stopImmediatePropagation(); } };
      // 仅拦截真实鼠标/键盘操作；脚本按身份定位的点击仍然可执行。
      const blockUser = event => { if (event.isTrusted) blockClicks(event); };
      try {
        if ($('start').disabled) throw new Error('请先停止职位沟通或校准');
        const file = globalThis.BossResumeStore ? await BossResumeStore.getFile() : $('resume-image').files[0];
        if (!file || !['image/jpeg','image/png'].includes(file.type)) throw new Error('请先选择 JPG/PNG 简历图片');
        const selected = [...$('chat-targets').querySelectorAll('input:checked:not(:disabled)')].map(el => ({ ...targets[Number(el.dataset.index)] }));
        if (!selected.length) throw new Error('请先检查消息列表并勾选收件人');
        const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(x => x.toString(16).padStart(2,'0')).join('');
        let history = JSON.parse(sessionStorage.getItem(historyKey) || '{}');
        if (!history || typeof history !== 'object' || Array.isArray(history)) throw new Error('发送记录格式异常');
        controller = new AbortController(); locked = true;
        for (const id of ['scan-chats','select-chats','send-images','resume-image','start','scan','save','calibrate','from']) $(id).disabled = true;
        for (const el of $('chat-targets').querySelectorAll('input')) el.disabled = true;
        $('stop-images').disabled = false;
        document.addEventListener('click', blockUser, true); document.addEventListener('keydown', blockUser, true);
        let success = 0, skipped = 0;
        for (const item of selected) {
          if (controller.signal.aborted) throw new Error('已停止');
          const key = JSON.stringify([item.key, digest]);
          if (history[key]) { skipped++; log(`跳过已尝试的图片：${item.label}`); continue; }
          log(`准备发图：${item.label}`);
          const mid = await sendOne(item, file, () => { history[key] = { state:'attempted', at:Date.now() }; sessionStorage.setItem(historyKey, JSON.stringify(history)); }, controller.signal, log);
          history[key] = { state:'sent', mid, at:Date.now() }; sessionStorage.setItem(historyKey, JSON.stringify(history));
          success++; log(`图片发送成功：${item.label}`);
          await new Promise(resolve => setTimeout(resolve, 3000));
        }
        log(`图片队列完成：成功 ${success}，跳过已尝试 ${skipped}。`);
      } catch (error) { log(`发图停止：${error.message}`); }
      finally {
        controller = null; busy = false;
        document.removeEventListener('click', blockUser, true); document.removeEventListener('keydown', blockUser, true);
        if (locked) {
          for (const id of ['scan-chats','select-chats','send-images','resume-image','start','scan','save','calibrate','from']) $(id).disabled = false;
          $('stop-images').disabled = true;
          // 重新检查后才能更改名单，防止发送过程中列表变化影响勾选映射。
        }
      }
    };
  }
  globalThis.BossChatImages = { mount, identity, sendOne };
})();
