(() => {
  const scope = 'boss-roundtrip-v1';
  const norm = text => String(text || '').normalize('NFKC').replace(/[\s\u200B-\u200F\uFEFF]/g, '');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function rpc(action, payload = {}) {
    const response = await chrome.runtime.sendMessage({ scope, action, ...payload });
    if (!response?.ok) throw new Error(response?.error || '扩展队列服务未响应，请重新加载扩展');
    return response.result;
  }
  function mount(api) {
    if (!globalThis.chrome?.runtime?.sendMessage) return;
    const { ui, log } = api, $ = id => ui.getElementById(id);
    let busy = false, control = null, current = null, lastNotice = '', ownedStage = false;
    const blockUser = event => {
      if (event.isTrusted && current && !['done','stopped'].includes(current.stage) && !event.composedPath().includes(ui.host)) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    };
    document.addEventListener('click',blockUser,true); document.addEventListener('keydown',blockUser,true);
    function lock(value) {
      for (const id of ['start','scan','save','calibrate','from','roundtrip-start','resume-image','send-images','scan-chats','select-chats']) if ($(id)) $(id).disabled = value;
      $('roundtrip-stop').disabled = !value;
    }
    async function stop(error) {
      control?.abort();
      if (current) await rpc('stop', { runId:current.runId, error });
      lock(false); log(`逐家队列停止：${error}`);
    }
    async function start() {
      if (busy) return;
      busy = true;
      try {
        if ($('start').disabled) throw new Error('请先停止其他操作');
        const file = globalThis.BossResumeStore ? await BossResumeStore.getFile() : $('resume-image').files[0];
        if (!file || !['image/jpeg','image/png'].includes(file.type) || file.size > 5 * 1024 * 1024) throw new Error('请先选择不超过5MB的 JPG/PNG 简历图片');
        const items = api.snapshot(), first = Number($('from').value);
        if (!Number.isInteger(first) || first < 1 || first > items.length) throw new Error('起始项不在当前列表范围内');
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))].map(x => x.toString(16).padStart(2,'0')).join('');
        const dataURL = await new Promise((resolve,reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
        const listContext = BossListContext.capture();
        current = await rpc('start', { payload:{ items:items.slice(first-1), config:api.getConfig(), listURL:location.href, listContext, imageHash:hash, file:{ name:file.name,type:file.type,dataURL,hash } } });
        if (listContext) log(`已记录返回板块：${listContext.label}`);
        log(`逐家队列已保存，共 ${current.items.length} 项；发图成功后自动回到此列表。`);
      } catch (error) { log(error.message); }
      finally { busy = false; }
      await tick();
    }
    async function tick() {
      if (busy) return;
      busy = true;
      try {
        current = await rpc('get');
        if (!current) return;
        const notice = `${current.runId}:${current.stage}:${current.index}`;
        if (['done','stopped'].includes(current.stage)) {
          lock(false);
          if (lastNotice !== notice) log(current.stage === 'done' ? '逐家沟通并发图队列已完成。' : `逐家队列已停止：${current.error}`);
          lastNotice = notice; return;
        }
        lock(true);
        if (current.stage === 'restoring') {
          if (current.viewer !== current.owner || location.href !== current.listURL) return;
          if (!BossListContext.restore(current.listContext, `${current.runId}:${current.index}`)) {
            if (Date.now() - current.updated > 20000) await stop(`返回后未能恢复原板块：${current.listContext?.label || '原列表'}`);
            return;
          }
          log(`已恢复原板块：${current.listContext?.label || '原列表'}`);
          await rpc('restored', { runId:current.runId });
          return;
        }
        const item = current.items[current.index];
        if (lastNotice !== notice) log(`逐家 ${current.index+1}/${current.items.length}：${item.label}（${current.stage}）`);
        lastNotice = notice;
        if (['greeting','uploading'].includes(current.stage)) {
          // 刷新发生在有副作用的阶段时，不盲目恢复上传或打招呼。
          if (current.claimedTab === current.viewer && !ownedStage) await stop('页面在发送过程中重新载入，结果可能已发生；请核对后从下一项开始');
          return;
        }
        if (current.stage === 'list') {
          if (location.href !== current.listURL) return;
          if (!BossListContext.restore(current.listContext, `${current.runId}:${current.index}`)) {
            if (Date.now() - current.updated > 20000) await stop('当前板块与启动时不一致，未继续投递');
            return;
          }
          api.setConfig(current.config);
          if (!api.hasItem(item)) {
            if (Date.now() - current.updated > 20000) await stop('返回列表后未找到原职位；请恢复原搜索条件并加载列表');
            return;
          }
          const claimed = await rpc('claim', { runId:current.runId, expected:'list' });
          if (!claimed) return;
          current = claimed; ownedStage = true; control = new AbortController();
          const key = item.id + '|' + current.imageHash;
          if (current.history[key]) { log(`跳过已完成或已尝试项：${item.label}`); await rpc('next', { runId:current.runId,expected:'greeting' }); ownedStage = false; return; }
          await api.open(item, control.signal);
          const state = api.state(item);
          if (!['ready','already'].includes(state)) throw new Error('当前职位没有可用的沟通入口');
          await rpc('mark', { runId:current.runId,value:'greet-attempted' });
          if (state === 'ready') api.greet(item);
          const button = await api.chatButton(item, state, control.signal);
          await rpc('chat', { runId:current.runId });
          if (control.signal.aborted) throw new Error('已停止');
          // 直接点击这次沟通的继续沟通按钮，保留网站原本的路由/新标签页行为。
          const link = button.closest('a[href]') || button.querySelector('a[href]');
          let chatURL;
          try { const url = new URL(link?.href); if (url.origin === location.origin && /\/chat(?:[/?#]|$)/.test(url.pathname)) chatURL = url.href; } catch { /* 网站按钮没有直接链接 */ }
          if (chatURL) {
            await rpc('open-chat', { runId:current.runId, url:chatURL });
            // 关闭成功提示，原列表仍留在原板块。
            const stay = [...document.querySelectorAll('button,a')].find(el => norm(el.textContent) === '留在此页' && el.getClientRects().length);
            stay?.click();
          } else button.click();
          ownedStage = false;
        } else if (current.stage === 'await-chat') {
          const active = document.querySelectorAll('.chat-user .friend-content.selected');
          if (active.length !== 1 || !document.querySelector('.chat-conversation .btn-sendimg input[type=file]')) {
            if (Date.now() - current.updated > 30000) await stop('继续沟通后未进入可核对的聊天窗口');
            return;
          }
          const recipient = BossChatImages.identity(active[0]);
          if (!recipient.parts.slice(1).includes(norm(item.company)) || norm(document.querySelector('.chat-conversation .position-name')?.textContent) !== norm(item.title)) {
            if (Date.now() - current.updated > 15000) await stop('聊天窗口公司或职位与当前投递目标不一致，未发送图片');
            return;
          }
          recipient.jobTitle = item.title;
          const claimed = await rpc('claim', { runId:current.runId,expected:'await-chat' });
          if (!claimed) return;
          current = claimed; ownedStage = true; control = new AbortController();
          const bytes = Uint8Array.from(atob(current.file.dataURL.split(',')[1]), c => c.charCodeAt(0));
          const file = new File([bytes], current.file.name, { type:current.file.type });
          await BossChatImages.sendOne(recipient,file,async () => {
            await rpc('mark', { runId:current.runId,value:'image-attempted' });
          },control.signal,log);
          log(`已确认图片发送成功，返回职位列表：${item.label}`);
          await sleep(1500);
          if (control.signal.aborted) throw new Error('已停止');
          await rpc('return', { runId:current.runId }); ownedStage = false;
        }
      } catch (error) {
        if (current) { try { await stop(error.message); } catch { log(error.message); } }
        else log(error.message);
      } finally { busy = false; }
    }
    $('roundtrip-start').onclick = start;
    $('roundtrip-stop').onclick = () => { stop('用户停止').catch(error => log(error.message)); };
    setInterval(() => { tick(); }, 800);
    tick();
  }
  globalThis.BossRoundTrip = { mount };
})();
