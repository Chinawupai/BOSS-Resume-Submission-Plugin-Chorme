const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aI3sAAAAASUVORK5CYII=';
async function fixture(mode = 'normal') {
  const browser = await chromium.launch({ channel:'chrome', headless:true });
  const page = await browser.newPage();
  await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:`<!doctype html><meta charset="utf-8">
  <div class="chat-container"><div class="chat-user">${['甲','乙'].map(name => `<div class="friend-content" data-test="${name}"><div class="name-box"><span class="name-text">联系人${name}</span><span>公司${name}</span><i></i><span>招聘经理</span></div><div class="last-msg">会变动的消息</div></div>`).join('')}</div>
  <div class="chat-conversation"><div class="top-info-content"><div class="base-info"><div><span class="name-text"></span></div><span class="company"></span><span class="base-title">招聘经理</span></div><span class="position-name">岗位</span></div>
  <div class="chat-message"></div><div class="chat-input" contenteditable="true"></div><div class="btn-sendimg"><input type="file" accept="image/*"></div></div></div>
  <script>
    window.uploads=[];window.mid=0;
    function openRow(row){document.querySelectorAll('.friend-content').forEach(x=>x.classList.remove('selected'));row.classList.add('selected');document.querySelector('.base-info .name-text').textContent=row.querySelector('.name-text').textContent;document.querySelector('.base-info .company').textContent='公司'+row.dataset.test;document.querySelector('.chat-message').replaceChildren();}
    for(const row of document.querySelectorAll('.friend-content'))row.onclick=()=>openRow(row);
    document.querySelector('input[type=file]').onchange=()=>{
      const row=document.querySelector('.friend-content.selected');window.uploads.push(row.dataset.test);
      if('${mode}'==='switch'){openRow(document.querySelector('[data-test="乙"]'));return;}
      // 新消息导致会话重排，但不改变当前收件人。
      document.querySelector('.chat-user').prepend(document.querySelector('[data-test="乙"]'));
      const li=document.createElement('li');li.className='message-item item-myself';li.dataset.mid='new-'+(++window.mid);
      li.innerHTML='<div class="message-content"><img src="data:image/png;base64,${png}"><i class="message-status status-delivery"></i></div>';
      document.querySelector('.chat-message').append(li);
    };
    openRow(document.querySelector('.friend-content'));
  </script>` }));
  await page.goto('https://fixture.test');
  for (const file of ['runner.js','chat-diagnostics.js','chat-images.js','content.js']) await page.addScriptTag({ path:path.join(__dirname,file) });
  return { browser, page };
}
test('消息重排仍向固定名单逐个发图，刷新后的尝试记录防止重发', async () => {
  const { browser, page } = await fixture();
  try {
    await page.getByText('简历图片发送', { exact:true }).click();
    const file = { name:'resume.png', mimeType:'image/png', buffer:Buffer.from(png,'base64') };
    await page.locator('#resume-image').setInputFiles(file);
    await page.locator('#scan-chats').click(); await page.locator('#select-chats').click(); await page.locator('#send-images').click();
    await page.waitForFunction(() => document.querySelector('#boss-page-helper').shadowRoot.querySelector('#log').textContent.includes('图片队列完成：成功 2'), {}, { timeout:16000 });
    assert.deepEqual(await page.evaluate(() => window.uploads), ['甲','乙']);
    await page.reload();
    for (const name of ['runner.js','chat-diagnostics.js','chat-images.js','content.js']) await page.addScriptTag({ path:path.join(__dirname,name) });
    await page.getByText('简历图片发送', { exact:true }).click();
    await page.locator('#resume-image').setInputFiles(file);
    await page.locator('#scan-chats').click(); await page.locator('#select-chats').click(); await page.locator('#send-images').click();
    await page.waitForFunction(() => document.querySelector('#boss-page-helper').shadowRoot.querySelector('#log').textContent.includes('图片队列完成：成功 0'));
    assert.deepEqual(await page.evaluate(() => window.uploads), []);
  } finally { await browser.close(); }
});
test('上传时会话切换则停止，不向后续会话继续发图', async () => {
  const { browser, page } = await fixture('switch');
  try {
    await page.getByText('简历图片发送', { exact:true }).click();
    await page.locator('#resume-image').setInputFiles({ name:'resume.png', mimeType:'image/png', buffer:Buffer.from(png,'base64') });
    await page.locator('#scan-chats').click(); await page.locator('#select-chats').click(); await page.locator('#send-images').click();
    await page.waitForFunction(() => document.querySelector('#boss-page-helper').shadowRoot.querySelector('#log').textContent.includes('发图停止：'), {}, { timeout:10000 });
    assert.deepEqual(await page.evaluate(() => window.uploads), ['甲']);
    const history = await page.evaluate(() => JSON.parse(sessionStorage.getItem('boss-image-attempts-v1')));
    assert.equal(Object.values(history)[0].state, 'attempted');
  } finally { await browser.close(); }
});
test('同身份的重复会话禁用，不按第一条匹配猜测收件人', async () => {
  const { browser, page } = await fixture();
  try {
    await page.evaluate(() => { const row=document.querySelector('.friend-content');row.parentElement.append(row.cloneNode(true)); });
    await page.getByText('简历图片发送', { exact:true }).click(); await page.locator('#scan-chats').click();
    assert.equal(await page.locator('#chat-targets input:disabled').count(), 2);
    assert.equal(await page.locator('#chat-targets input:not(:disabled)').count(), 1);
  } finally { await browser.close(); }
});
test('已选中会话不重复点击；嵌套字段、零宽字符及保存记录时的重绘不误判', async () => {
  const { browser, page } = await fixture();
  try {
    const result = await page.evaluate(async () => {
      const row = document.querySelector('.friend-content.selected');
      let clicks = 0; row.addEventListener('click', () => clicks++);
      const item = BossChatImages.identity(row);
      const base = document.querySelector('.base-info');
      const company = base.querySelector('.company');
      const wrapper = document.createElement('div'); company.replaceWith(wrapper); wrapper.append(company);
      base.querySelector('.name-text').textContent = '联系人\u200b甲';
      const result = await BossChatImages.sendOne(item,new File(['image'],'resume.png',{type:'image/png'}),async () => {
        company.remove();
        setTimeout(() => wrapper.append(company), 350);
      },new AbortController().signal,()=>{});
      return { clicks, result, uploads:window.uploads };
    });
    assert.equal(result.clicks, 0); assert.equal(result.result, 'new-1');
    assert.deepEqual(result.uploads, ['甲']);
  } finally { await browser.close(); }
});
test('聊天顶部是真正的另一家公司时不上传', async () => {
  const { browser, page } = await fixture();
  try {
    const uploaded = await page.evaluate(async () => {
      const item = BossChatImages.identity(document.querySelector('.friend-content.selected'));
      document.querySelector('.base-info .company').textContent = '另一家公司';
      const control = new AbortController(); setTimeout(() => control.abort(), 1200);
      try { await BossChatImages.sendOne(item,new File(['image'],'resume.png',{type:'image/png'}),()=>{},control.signal,()=>{}); } catch {}
      return window.uploads;
    });
    assert.deepEqual(uploaded, []);
  } finally { await browser.close(); }
});
