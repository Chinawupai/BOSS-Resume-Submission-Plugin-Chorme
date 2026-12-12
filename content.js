(() => {
  'use strict';
  if (document.getElementById('boss-page-helper')) return;
  const defaults = {
    card: '.job-card-box, .job-card-wrap',
    open: '@title',
    title: '.job-name, .job-title',
    company: '.company-name',
    detail: '.job-detail-box, .job-detail-container',
    dialog: '[role="dialog"], .boss-dialog, .dialog-wrap, .dialog-container',
    interval: 4000
  };
  const storageKey = 'boss-page-helper-config-v1';
  let config;
  try { config = { ...defaults, ...JSON.parse(localStorage.getItem(storageKey) || '{}') }; }
  catch { config = { ...defaults }; }
  // 旧版校准只点击外层容器，无法触发绑定在内部标题上的事件。
  // 保留已校准的列表和名称字段，只迁移默认点击目标。
  if (config.open === '@card') config.open = '@title';
  let controller = null;
  const ledger = new Map();
  const host = document.createElement('div');
  host.id = 'boss-page-helper';
  host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647';
  const ui = host.attachShadow({ mode: 'open' });
  ui.innerHTML = `<style>
    :host{all:initial}section{font:13px/1.5 system-ui;color:#172b3a;background:white;border:1px solid #c9dcde;border-radius:12px;width:300px;padding:14px;box-shadow:0 4px 24px #0002}
    strong{font-size:16px}p{margin:8px 0}button{cursor:pointer;padding:6px 10px;margin:3px;border:1px solid #aac4c7;border-radius:6px;background:#e9f8f6;color:#173b3a}button:disabled{opacity:.5;cursor:default}
    label{display:block;margin-top:6px}input{box-sizing:border-box;width:100%;padding:4px}pre{white-space:pre-wrap;max-height:180px;overflow:auto;font:12px/1.5 system-ui}details{margin-top:8px}
    section{max-height:85vh;overflow:auto}#image-preview{max-width:100%;max-height:140px;object-fit:contain}
  </style><section><strong>BOSS 当前页沟通助手 v1.8.1</strong>
  <p>处理启动时已加载的职位，不翻页。刷新后记录清空。</p>
  <label>从第几项开始（已发过第1项可填2）<input id="from" type="number" min="1" step="1" value="1"></label>
  <button id="scan">检查列表</button><button id="start">仅批量沟通</button><button id="stop" disabled>停止</button>
  <button id="calibrate">点选校准（先关弹窗）</button>
  <p>首次选择简历图片后自动保存在本机，重启后可直接启动逐家流程。</p>
  <button id="roundtrip-start">逐家沟通并发图</button><button id="roundtrip-stop" disabled>停止逐家队列</button>
  <details><summary>简历图片发送</summary>
    <p>“逐家沟通并发图”会进入聊天发图，再返回列表处理下一家；“仅批量沟通”只发招呼。</p>
    <label>选择简历照片<input id="resume-image" type="file" accept="image/jpeg,image/png"></label>
    <button id="replace-image">重新上传简历图片</button><button id="delete-image">删除已保存图片</button>
    <p id="image-status">正在检查本机保存的图片；首次使用请选择图片。</p>
    <img id="image-preview" hidden alt="所选简历图片预览">
    <div id="image-actions"></div>
    <button id="export-chat">导出聊天结构（去掉正文）</button>
    <p>在消息页面打开一个会话后导出，用于适配收件人核对和图片上传控件。</p>
  </details>
  <details><summary>页面定位配置</summary><div id="fields"></div><button id="save">保存配置</button></details>
  <pre id="log">先检查列表，确认识别数量及职位名称。</pre></section>`;
  document.documentElement.append(host);
  const $ = id => ui.getElementById(id);
  const log = message => { $('log').textContent = `${message}\n${$('log').textContent}`.slice(0, 8000); };
  let previewURL = null;
  $('resume-image').onchange = () => {
    if (previewURL) URL.revokeObjectURL(previewURL);
    previewURL = null; $('image-preview').hidden = true; $('image-preview').removeAttribute('src');
    const file = $('resume-image').files[0];
    if (!file) { $('image-status').textContent = '尚未选择图片'; return; }
    if (!['image/jpeg','image/png'].includes(file.type)) {
      $('resume-image').value = ''; $('image-status').textContent = '请选择 JPG 或 PNG 图片'; return;
    }
    const url = URL.createObjectURL(file); previewURL = url;
    $('image-preview').onload = () => { if (previewURL === url) $('image-preview').hidden = false; };
    $('image-preview').onerror = () => {
      if (previewURL !== url) return;
      URL.revokeObjectURL(url); previewURL = null; $('resume-image').value = '';
      $('image-status').textContent = '图片无法解码，请重新选择';
    };
    $('image-preview').src = url;
    $('image-status').textContent = `已选择 ${file.name}（${Math.ceil(file.size / 1024)} KB）；仅本地预览，未发送。`;
  };
  globalThis.BossResumeStore?.mount(ui);
  $('export-chat').onclick = () => {
    try {
      if (controller || cancelPicking) throw new Error('请先停止当前操作再导出');
      const data = globalThis.BossChatDiagnostics.collect();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type:'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'boss-chat-structure.json';
      anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      log('已导出 boss-chat-structure.json。文件不包含聊天正文、姓名、图片内容或文件路径。');
    } catch (error) { log(`导出失败：${error.message}`); }
  };
  for (const [key, label] of Object.entries({ card:'左侧每张职位卡片', open:'打开详情的元素（@title 表示职位标题）', title:'卡片内职位名称', company:'卡片内企业名称', detail:'右侧详情容器', dialog:'提示弹窗容器', interval:'每项间隔（毫秒，至少3000）' })) {
    const row = document.createElement('label'); row.textContent = label;
    const input = document.createElement('input'); input.id = key; input.value = config[key];
    row.append(input); $('fields').append(row);
  }
  const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
  const isMetadata = value => !value || /^(?:(?:\d+|[一二三四五六七])\s*(?:天\s*\/\s*周|个月|月|年)|本科|硕士|博士|大专|高中|中专|不限|学历不限|经验不限|应届生|\s|[·/])+$/u.test(value) || /^\d+\s*[-—~]\s*\d+\s*(?:元|[kK])/.test(value);
  const visible = el => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const all = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  const enabled = el => !el.disabled && el.getAttribute('aria-disabled') !== 'true' && !el.classList.contains('disabled');
  function buttons(root, words) {
    // 某些版本的按钮用 div/span 实现；取精确文案的最内层节点，点击可向父级冒泡。
    return all('button,a,[role="button"],.btn,span,div', root).filter(el => words.includes(text(el)) && enabled(el) && !el.closest('[disabled],[aria-disabled="true"],.disabled'))
      .filter(el => ![...el.children].some(child => visible(child) && words.includes(text(child))));
  }
  function unique(list, message) { if (list.length !== 1) throw new Error(message); return list[0]; }
  const leafMatches = selector => all(selector).filter(el => !all(selector, el).length);
  function detail() { return unique(leafMatches(config.detail), '详情容器未找到或不唯一，请调整配置'); }
  function successDialogs() {
    const roots = [];
    for (const button of buttons(document, ['留在此页'])) {
      let root = button.parentElement;
      while (root && root !== document.body && root !== document.documentElement) {
        if (text(root).includes('已向BOSS发送消息')) { roots.push(root); break; }
        root = root.parentElement;
      }
    }
    return [...new Set(roots)];
  }
  function dialogs() {
    const roots = [...new Set([...all(config.dialog), ...successDialogs()])];
    return roots.filter(el => !roots.some(other => other !== el && el.contains(other)));
  }
  function guard() {
    if (controller?.signal.aborted) throw new Error('已停止');
    const warnings = all('[role="dialog"],.boss-dialog,.dialog-wrap,.toast,.tip-text').map(text).join(' ');
    if (/操作频繁|上限|安全验证|滑块|请先登录|账号异常/.test(warnings)) throw new Error('页面出现验证、限制或登录提示，请手动处理');
  }
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function waitFor(fn, reason, timeout = 12000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) { guard(); const result = fn(); if (result) return result; await sleep(150); }
    throw new Error(reason);
  }
  async function delay(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) { guard(); await sleep(Math.min(150, end - Date.now())); }
    guard();
  }
  function snapshot() {
    const seen = new Set();
    const items = leafMatches(config.card).map(card => {
      const link = card.querySelector('a[href*="/job_detail/"]');
      const title = text(card.querySelector(config.title));
      const company = text(card.querySelector(config.company));
      const id = link?.getAttribute('href')?.match(/\/job_detail\/([^/?#.]+)/)?.[1] || card.getAttribute('data-jobid') || `text:${company}|${title}`;
      if (!title || !company) throw new Error(`卡片未读到${!title ? '职位名称' : ''}${!title && !company ? '和' : ''}${!company ? '企业名称' : ''}，请点击“点选校准”。`);
      if (isMetadata(title) || isMetadata(company) || title === company) throw new Error('定位读到了学历、工作时间或重复文字，请重新校准职位名称和企业名称');
      return { id, title, company, label: `${company} · ${title}` };
    }).filter(item => { if (seen.has(item.id)) throw new Error('列表存在重复职位标识，无法可靠区分，请调整卡片配置'); seen.add(item.id); return true; });
    if (!items.length) throw new Error('没有识别到职位卡片，请展开配置调整；当前版本面向求职端职位列表');
    return items;
  }
  function locate(item) {
    return unique(leafMatches(config.card).filter(card => {
      const href = card.querySelector('a[href*="/job_detail/"]')?.getAttribute('href');
      return (href?.match(/\/job_detail\/([^/?#.]+)/)?.[1] || card.getAttribute('data-jobid') || `text:${text(card.querySelector(config.company))}|${text(card.querySelector(config.title))}`) === item.id;
    }), '原职位已离开当前列表，停止处理');
  }
  function matches(item) {
    const root = detail();
    const ids = [...root.querySelectorAll('a[href*="/job_detail/"], [data-jobid]')].map(el => el.getAttribute('data-jobid') || el.getAttribute('href')?.match(/\/job_detail\/([^/?#.]+)/)?.[1]).filter(Boolean);
    if (ids.length && !item.id.startsWith('text:')) return ids.includes(item.id);
    // 无详情ID时同时核对企业及职位；同名同企业的不同职位停止，避免误认。
    if (snapshot().filter(x => x.title === item.title && x.company === item.company).length !== 1) return false;
    const content = text(root);
    return content.includes(item.title) && content.includes(item.company);
  }
  $('save').onclick = () => {
    try {
      const next = {};
      for (const key of Object.keys(defaults)) {
        next[key] = $(key).value.trim();
        if (key !== 'interval') { if (!next[key]) throw new Error('定位配置不能为空'); if (!(key === 'open' && ['@card', '@title'].includes(next[key]))) document.querySelector(next[key]); }
      }
      next.interval = Number(next.interval);
      if (!Number.isFinite(next.interval) || next.interval < 3000) throw new Error('间隔至少为3000毫秒');
      localStorage.setItem(storageKey, JSON.stringify(next)); config = next; log('配置已保存');
    } catch (error) { log(error.message); }
  };
  $('scan').onclick = () => { try { const items = snapshot(); log(`识别 ${items.length} 项：\n${items.map(x => x.label).join('\n')}`); } catch (error) { log(error.message); } };
  let cancelPicking = null;
  // 使用同一卡片内两处实际元素推导共同容器及相对路径，避免猜测网站类名。
  function relativePath(el, ancestor) {
    const parts = [];
    while (el && el !== ancestor) {
      const peers = [...el.parentElement.children].filter(x => x.tagName === el.tagName);
      parts.unshift(`${el.tagName.toLowerCase()}:nth-of-type(${peers.indexOf(el) + 1})`);
      el = el.parentElement;
    }
    if (el !== ancestor || !parts.length) throw new Error('请选择具体的名称文字，不要选择整张卡片');
    return parts.join(' > ');
  }
  function fieldChoices(el, card) {
    const selectors = [...el.classList]
      .filter(name => !/active|selected|hover|current|focus/i.test(name))
      .map(name => '.' + CSS.escape(name));
    selectors.push(':scope > ' + relativePath(el, card));
    return selectors.filter(selector => {
      const found = card.querySelectorAll(selector);
      return found.length === 1 && found[0] === el;
    });
  }
  function inferList(titleElement, companyElement) {
    let common = titleElement.parentElement;
    while (common && !common.contains(companyElement)) common = common.parentElement;
    // 两个文字的最近共同祖先可能只是卡片内部内容层。
    // 逐层向外寻找真正的列表项，并用兄弟项的相同字段结构验证。
    for (let card = common; card && card !== document.body && card !== document.documentElement; card = card.parentElement) {
      if (card.contains(host)) break;
      const parent = card.parentElement;
      const peers = [...parent.children].filter(el => el.tagName === card.tagName && visible(el));
      if (peers.length < 2) continue;
      let best = null;
      for (const title of fieldChoices(titleElement, card)) {
        for (const company of fieldChoices(companyElement, card)) {
          if (title === company) continue;
          const valid = peers.filter(peer => {
            const titles = peer.querySelectorAll(title), companies = peer.querySelectorAll(company);
            if (titles.length !== 1 || companies.length !== 1 || titles[0] === companies[0]) return false;
            const a = text(titles[0]), b = text(companies[0]);
            return visible(titles[0]) && visible(companies[0]) && !isMetadata(a) && !isMetadata(b) && a !== b;
          });
          if (valid.length >= 2 && valid.includes(card) && (!best || valid.length > best.count)) {
            const parentPath = parent === document.documentElement ? 'html' : 'html > ' + relativePath(parent, document.documentElement);
            const hasTitle = title.replace(/^:scope\s*/, '');
            const hasCompany = company.replace(/^:scope\s*/, '');
            // 不带选中卡片的专有类名，也不把某张卡片的索引固化进列表选择器。
            const selector = `${parentPath} > ${card.tagName.toLowerCase()}:has(${hasTitle}):has(${hasCompany})`;
            best = { count:valid.length, card:selector, title, company, open:'@title' };
          }
        }
      }
      if (best) { const { count, ...fields } = best; return fields; }
    }
    throw new Error('未找到包含这两处文字的重复卡片结构；请确认两次点击属于同一张卡片，且列表已加载至少两项');
  }
  $('calibrate').onclick = () => {
    if (controller || cancelPicking) return;
    let titleElement = null;
    const cleanup = () => {
      document.removeEventListener('click', pick, true);
      document.removeEventListener('keydown', keydown, true);
      cancelPicking = null;
      for (const id of ['start','scan','save','calibrate','from']) $(id).disabled = false;
      $('stop').disabled = true;
    };
    const keydown = event => { if (event.key === 'Escape') { cleanup(); log('已取消校准'); } };
    const pick = event => {
      if (event.composedPath().includes(host)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const el = event.target;
      if (!(el instanceof Element) || !text(el)) return;
      if (isMetadata(text(el))) { log('点到了学历或工作条件，请点击职位名称文字（如“AI研发实习生”）或企业名称文字，不要点击“本科”“5天/周”等标签。'); return; }
      if (!titleElement) {
        titleElement = el;
        log(`已选职位：${text(el)}。现在点击同一张左侧卡片底部的企业名称。按 Esc 取消。`);
        return;
      }
      const previous = config;
      try {
        config = { ...config, ...inferList(titleElement, el) };
        const items = snapshot();
        if (items.length < 2) throw new Error('只识别到一项，无法确认是重复的职位卡片。请加载至少两项并点选同一卡片的职位名称、企业名称');
        localStorage.setItem(storageKey, JSON.stringify(config));
        for (const key of Object.keys(defaults)) $(key).value = config[key];
        cleanup();
        log(`校准成功，识别 ${items.length} 项。请核对后再开始：\n${items.map(x => x.label).join('\n')}`);
      } catch (error) { config = previous; cleanup(); log(`校准失败：${error.message}。请重新点选。`); }
    };
    cancelPicking = cleanup;
    for (const id of ['start','scan','save','calibrate','from']) $(id).disabled = true;
    $('stop').disabled = false;
    document.addEventListener('click', pick, true);
    document.addEventListener('keydown', keydown, true);
    log('校准第1步：点击左侧任意一张卡片的职位名称。下一步将点击同一卡片的企业名称。这两次点击不会打开链接或发送消息。');
  };
  $('stop').onclick = () => { cancelPicking?.(); controller?.abort(); log('正在停止；已发出的沟通无法撤回。'); };
  $('start').onclick = async () => {
    if (controller) return;
    controller = new AbortController();
    for (const id of ['start','scan','save','calibrate','from']) $(id).disabled = true;
    $('stop').disabled = false;
    const originalURL = location.href;
    const checkPage = () => { guard(); if (location.href !== originalURL) throw new Error('页面地址发生变化，已停止'); };
    try {
      const allItems = snapshot();
      const first = Number($('from').value);
      if (!Number.isInteger(first) || first < 1 || first > allItems.length) throw new Error(`起始项请填写 1 到 ${allItems.length} 的整数`);
      const items = allItems.slice(first - 1);
      const driver = {
        async open(item) {
          checkPage();
          if (dialogs().length) throw new Error('请先手动关闭当前弹窗');
          const card = locate(item);
          const selector = config.open === '@title' ? config.title : config.open;
          const target = config.open === '@card' ? card : unique(all(selector, card), '卡片内打开详情的元素未找到或不唯一');
          card.scrollIntoView({ block:'center', behavior:'instant' });
          target.click();
          await delay(1200);
          await waitFor(() => { checkPage(); return matches(item); }, `未确认右侧详情已切换到“${item.label}”，已停止且未向该项发送消息`);
          await delay(500);
        },
        async state(item) {
          checkPage(); if (!matches(item)) throw new Error('详情已变化');
          if (buttons(detail(), ['继续沟通','已沟通']).length) return 'already';
          return buttons(detail(), ['立即沟通']).length === 1 ? 'ready' : 'missing';
        },
        async communicate(item) {
          checkPage(); if (!matches(item)) throw new Error('详情已变化');
          unique(buttons(detail(), ['立即沟通']), '立即沟通按钮不唯一').click();
        },
        async confirm(item) {
          const outcome = await waitFor(() => {
            checkPage();
            const stays = successDialogs().flatMap(root => buttons(root, ['留在此页']));
            if (stays.length > 1) throw new Error('留在此页按钮不唯一');
            if (stays.length === 1) return stays[0];
            if (!dialogs().length && matches(item) && buttons(detail(), ['继续沟通','已沟通']).length) return 'changed';
            return false;
          }, '点击后结果不明确，已停止；请手动检查，此项不会自动重试');
          if (outcome !== 'changed') {
            guard(); outcome.click();
            await waitFor(() => !dialogs().length, '留在此页弹窗未关闭');
          }
          checkPage();
          log(`已完成沟通流程：${item.label}`);
          try {
            const queue = JSON.parse(localStorage.getItem('boss-image-targets-v1') || '[]');
            if (!queue.some(job => job.id === item.id)) queue.push({ id:item.id, company:item.company, title:item.title });
            localStorage.setItem('boss-image-targets-v1', JSON.stringify(queue));
          } catch { log('沟通成功，但图片待发送名单保存失败；请在消息页手动勾选。'); }
        },
        async delay() { await delay(config.interval); checkPage(); }
      };
      const result = await globalThis.BossPageRunner.run(items, driver, ledger, controller.signal, log);
      log(`当前列表处理结束：完成 ${result.success} 项，跳过已沟通或已尝试 ${result.skipped} 项。`);
    } catch (error) { log(`停止：${error.message}`); }
    finally { controller = null; for (const id of ['start','scan','save','calibrate','from']) $(id).disabled = false; $('stop').disabled = true; }
  };
  globalThis.BossChatImages?.mount(ui, log);
  globalThis.BossRoundTrip?.mount({
    ui, log, snapshot, getConfig:() => ({ ...config }), setConfig:value => { config = value; },
    hasItem(item) { try { return !!locate(item); } catch { return false; } },
    async open(item, signal) {
      const check = () => { if (signal.aborted) throw new Error('已停止'); guard(); };
      check();
      if (dialogs().length) throw new Error('请先关闭当前弹窗');
      const card = locate(item);
      const selector = config.open === '@title' ? config.title : config.open;
      const target = config.open === '@card' ? card : unique(all(selector,card),'职位标题未找到或不唯一');
      card.scrollIntoView({ block:'center',behavior:'instant' }); target.click();
      await delay(1200);
      await waitFor(() => { check(); return matches(item); },'右侧职位详情没有切换，未发送');
      check();
    },
    state(item) {
      if (!matches(item)) throw new Error('职位详情已变化');
      if (buttons(detail(),['继续沟通']).length === 1) return 'already';
      return buttons(detail(),['立即沟通']).length === 1 ? 'ready' : 'missing';
    },
    greet(item) {
      if (!matches(item)) throw new Error('职位详情已变化');
      unique(buttons(detail(),['立即沟通']),'立即沟通按钮不唯一').click();
    },
    async chatButton(item, state, signal) {
      return await waitFor(() => {
        if (signal.aborted) throw new Error('已停止');
        const candidates = successDialogs().flatMap(root => buttons(root,['继续沟通']));
        if (candidates.length) return unique(candidates,'继续沟通弹窗按钮不唯一');
        if (!dialogs().length && matches(item)) {
          const entries = buttons(detail(),['继续沟通']);
          if (entries.length === 1) return entries[0];
        }
        return null;
      }, '未找到本次沟通的继续沟通入口，已停止');
    }
  });
})();
