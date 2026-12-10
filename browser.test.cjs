// 可选的模拟页面测试，需要环境中已安装 playwright 和 Chrome。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

test('聊天结构导出去掉正文、收件人、链接和文件内容，图片仅本地预览', async () => {
  const browser = await chromium.launch({ channel:'chrome', headless:true });
  try {
    const page = await browser.newPage();
    const outgoing = [];
    page.on('request', req => { if (req.method() !== 'GET') outgoing.push(req.url()); });
    await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8">
      <section class="chat-pane" data-boss-id="PRIVATE-BOSS-ID"><h1>PRIVATE-NAME</h1><div class="chat-body">PRIVATE-MESSAGE</div>
      <input type="file" accept="image/*" /><input value="PRIVATE-INPUT"><a href="https://example.test/PRIVATE-URL">PRIVATE-LINK</a>
      <button>发送</button><script>const secret='PRIVATE-SCRIPT';</script></section>` }));
    await page.goto('https://fixture.test/');
    for (const file of ['runner.js','chat-diagnostics.js','content.js']) await page.addScriptTag({ path:path.join(__dirname,file) });
    const result = await page.evaluate(() => JSON.stringify(BossChatDiagnostics.collect()));
    assert.doesNotMatch(result, /PRIVATE-|boss-page-helper/);
    assert.match(result, /chat-pane/); assert.match(result, /data-boss-id/); assert.match(result, /发送/);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aI3sAAAAASUVORK5CYII=', 'base64');
    await page.locator('#resume-image').setInputFiles({ name:'resume-test.png', mimeType:'image/png', buffer:png });
    await page.waitForFunction(() => !document.querySelector('#boss-page-helper').shadowRoot.querySelector('#image-preview').hidden);
    assert.match(await page.locator('#image-status').textContent(), /未发送/);
    const after = await page.evaluate(() => JSON.stringify(BossChatDiagnostics.collect()));
    assert.doesNotMatch(after, /resume-test|base64|blob:/);
    assert.deepEqual(outgoing, []);
  } finally { await browser.close(); }
});

test('多层卡片和单项专有类名：从中间卡片校准全部条目，刷新后仍有效', async () => {
  const browser = await chromium.launch({ channel:'chrome', headless:true });
  try {
    const page = await browser.newPage();
    const rows = ['甲','乙','丙'].map((name, index) => `<article class="row row-${index}" data-jobid="${index}"><div class="extra-wrapper"><div class="content unique-${index}"><header><span class="headline">岗位${name}</span></header><footer><img alt="" src="data:," /><span class="brand">企业${name}</span></footer></div></div></article>`).join('');
    await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8"><main><section id="list">${rows}<article>广告</article></section></main>` }));
    await page.goto('https://fixture.test/');
    async function inject() {
      await page.addScriptTag({ path:path.join(__dirname,'runner.js') });
      await page.addScriptTag({ path:path.join(__dirname,'content.js') });
    }
    await inject();
    await page.locator('#calibrate').click();
    await page.locator('.headline').nth(1).click();
    await page.locator('.brand').nth(1).click();
    assert.match(await page.locator('#log').textContent(), /^校准成功，识别 3 项/);
    assert.match(await page.locator('#log').textContent(), /企业丙 · 岗位丙/);
    // 全部外层类名改变也不会仅锁定被校准的那一张卡片。
    await page.locator('article').evaluateAll(rows => rows.forEach(row => row.className = 'changed'));
    await page.locator('#scan').click();
    assert.match(await page.locator('#log').textContent(), /^识别 3 项/);
    await page.reload(); await inject(); await page.locator('#scan').click();
    assert.match(await page.locator('#log').textContent(), /^识别 3 项/);
    // 跨卡片点选应被拒绝，且保留之前有效的配置。
    await page.locator('#calibrate').click();
    await page.locator('.headline').first().click();
    await page.locator('.brand').last().click();
    assert.match(await page.locator('#log').textContent(), /^校准失败/);
    await page.locator('#scan').click();
    assert.match(await page.locator('#log').textContent(), /^识别 3 项/);
  } finally { await browser.close(); }
});

test('未知类名：点选同一卡片两处名称后识别列表且不触发网站点击', async () => {
  const browser = await chromium.launch({ channel:'chrome', headless:true });
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8"><main><ul>
      <li class="new-card active"><header><span class="unknown-title">岗位甲</span></header><aside id="education">本科</aside><footer><span class="brand-label">企业甲</span></footer></li>
      <li class="new-card"><header><span class="unknown-title">岗位乙</span></header><footer><span class="brand-label">企业乙</span></footer></li>
      </ul></main><script>window.clicks=0;document.querySelector('main').onclick=()=>window.clicks++;</script>` }));
    await page.goto('https://fixture.test/');
    await page.addScriptTag({ path:path.join(__dirname,'runner.js') });
    await page.addScriptTag({ path:path.join(__dirname,'content.js') });
    await page.locator('#calibrate').click();
    await page.locator('#education').click();
    assert.match(await page.locator('#log').textContent(), /^点到了学历或工作条件/);
    await page.locator('.unknown-title').first().click();
    await page.locator('.brand-label').first().click();
    assert.match(await page.locator('#log').textContent(), /校准成功，识别 2 项/);
    assert.match(await page.locator('#log').textContent(), /企业乙 · 岗位乙/);
    assert.equal(await page.evaluate(() => window.clicks), 0);
    await page.locator('#scan').click();
    assert.match(await page.locator('#log').textContent(), /^识别 2 项/);
    // 已选中状态消失不会改变卡片定位。
    await page.locator('.active').evaluate(el => el.classList.remove('active'));
    await page.locator('#scan').click();
    assert.match(await page.locator('#log').textContent(), /^识别 2 项/);
  } finally { await browser.close(); }
});

test('仅标题响应点击：迁移旧配置，第一项发送后切换第二项，重启不重发', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    // 全部请求由本地内容应答，不访问 BOSS，也不发送真实消息。
    await page.route('**/*', route => route.fulfill({ contentType:'text/html', body: `<!doctype html><meta charset="utf-8">
      <div class="job-card-box" data-jobid="a"><span class="job-name">职位A</span><span class="company-name">企业A</span></div>
      <div class="job-card-box" data-jobid="b"><span class="job-name">职位B</span><span class="company-name">企业B</span></div>
      <div class="job-detail-box"></div>
      <script>
        window.sent = []; window.stayed = []; window.opened = [];
        for (const card of document.querySelectorAll('.job-card-box')) card.querySelector('.job-name').onclick = () => {
          window.opened.push(card.dataset.jobid);
          const detail = document.querySelector('.job-detail-box');
          detail.replaceChildren();
          const heading = document.createElement('p'); heading.textContent = card.textContent; detail.append(heading);
          const btn = document.createElement('button'); btn.textContent = '立即沟通'; detail.append(btn);
          btn.onclick = () => {
            window.sent.push(card.dataset.jobid);
            const modal = document.createElement('div'); modal.className = 'unknown-modal-version';
            modal.innerHTML = '<h2>已向BOSS发送消息</h2><div class="stay-action"><span>留在此页</span></div><button>继续沟通</button>';
            modal.querySelector('.stay-action').onclick = () => { window.stayed.push(card.dataset.jobid); modal.remove(); btn.textContent = '继续沟通'; };
            document.body.append(modal);
          };
        };
        document.querySelector('.job-name').click();
        window.opened = [];
      </script>` }));
    await page.goto('https://fixture.test/');
    await page.evaluate(() => localStorage.setItem('boss-page-helper-config-v1', JSON.stringify({ open:'@card' })));
    await page.addScriptTag({ path:path.join(__dirname, 'runner.js') });
    await page.addScriptTag({ path:path.join(__dirname, 'content.js') });
    await page.locator('#scan').click();
    assert.match(await page.locator('#log').textContent(), /识别 2 项/);
    await page.locator('#start').click();
    await page.waitForFunction(() => document.querySelector('#boss-page-helper').shadowRoot.querySelector('#log').textContent.includes('当前列表处理结束'), { }, { timeout:25000 });
    assert.deepEqual(await page.evaluate(() => ({ sent:window.sent, stayed:window.stayed })), { sent:['a','b'], stayed:['a','b'] });
    assert.deepEqual(await page.evaluate(() => window.opened), ['a','b']);
    await page.locator('#start').click();
    await page.waitForFunction(() => document.querySelector('#boss-page-helper').shadowRoot.querySelector('#log').textContent.startsWith('当前列表处理结束：完成 0 项'));
    assert.deepEqual(await page.evaluate(() => window.sent), ['a','b']);
    // 更新扩展需要刷新；可明确从第二项开始，避免重新发送第一项。
    await page.reload();
    await page.addScriptTag({ path:path.join(__dirname, 'runner.js') });
    await page.addScriptTag({ path:path.join(__dirname, 'content.js') });
    await page.locator('#from').fill('2');
    await page.locator('#start').click();
    await page.waitForFunction(() => document.querySelector('#boss-page-helper').shadowRoot.querySelector('#log').textContent.includes('当前列表处理结束'), {}, { timeout:15000 });
    assert.deepEqual(await page.evaluate(() => window.sent), ['b']);
    assert.deepEqual(await page.evaluate(() => window.opened), ['b']);
  } finally { await browser.close(); }
});
