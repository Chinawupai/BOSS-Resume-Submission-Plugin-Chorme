const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const { chromium } = require('playwright');
const validPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aI3sAAAAASUVORK5CYII=';
async function setup(newTab = false, interrupt = false, local = {}, chooseImage = true) {
  const browser = await chromium.launch({ channel:'chrome',headless:true });
  const context = await browser.newContext();
  const events = [], storage = {}, pages = new Map(); let nextId=1, handler, removed;
  const idFor = page => { for(const [id,p] of pages) if(p===page) return id; const id=nextId++;pages.set(id,page);return id; };
  const chrome = {
    runtime:{onMessage:{addListener:fn=>handler=fn}},
    storage:{local:{get:async key=>({[key]:structuredClone(local[key])}),set:async data=>Object.assign(local,structuredClone(data)),remove:async key=>{delete local[key]}},session:{get:async key=>({[key]:structuredClone(storage[key])}),set:async data=>Object.assign(storage,structuredClone(data))}},
    tabs:{onRemoved:{addListener:fn=>removed=fn}, update:async(id,{url})=>{if(url)await pages.get(id).goto(url);},goBack:async id=>pages.get(id).goBack(),create:async({url})=>{const page=await context.newPage();const id=idFor(page);await page.goto(url);return {id};},remove:async id=>{await pages.get(id).close();removed?.(id);}}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'roundtrip-background.js'),'utf8'), {chrome,crypto:webcrypto,URL,Date,Promise});
  await context.exposeBinding('__rpc', async ({page,frame}, message) => {
    const opener=await page.opener();
    return await new Promise(resolve=>handler(message,{tab:{id:idFor(page),openerTabId:opener?idFor(opener):undefined},url:frame.url(),documentId:frame.url()},resolve));
  });
  await context.exposeBinding('__event', ({page},value)=>{events.push(value);if(interrupt&&value.startsWith('image:'))setTimeout(()=>page.reload().catch(()=>{}),200);});
  const scripts=['runner.js','chat-diagnostics.js','resume-store.js','chat-images.js','list-context.js','roundtrip.js','content.js'].map(file=>fs.readFileSync(path.join(__dirname,file),'utf8')).join('\n');
  await context.addInitScript({content:`window.chrome={runtime:{sendMessage:message=>window.__rpc(message)}};document.addEventListener('DOMContentLoaded',()=>{${scripts}\n});`});
  await context.route('https://www.zhipin.com/**', async route => {
    const url=new URL(route.request().url()), job=url.searchParams.get('job')||'a';
    const body=url.pathname.includes('/chat') ? `
      <div class="chat-container"><div class="chat-user"><div class="friend-content selected"><div class="name-box"><span class="name-text">联系人${job}</span><span>公司${job}</span><span>HR</span></div></div></div>
      <div class="chat-conversation"><div class="top-info-content"><div class="base-info"><div><span class="name-text">联系人${job}</span></div><span>公司${job}</span><span>HR</span></div><span class="position-name">职位${job}</span></div>
      <div class="chat-message"></div><div class="chat-input"></div><div class="btn-sendimg"><input type="file" accept="image/*"></div></div></div>
      <script>document.querySelector('input[type=file]').onchange=()=>{window.__event('image:${job}');${interrupt?'return;':''}const li=document.createElement('li');li.className='message-item item-myself';li.dataset.mid='m-${job}';li.innerHTML='<div class="message-content"><img src="data:image/png;base64,${validPng}"><i class="message-status status-delivery"></i></div>';document.querySelector('.chat-message').append(li);};</script>` : `
      <div class="c-expect-select"><a class="synthesis active" href="javascript:;">推荐</a><div class="expect-list"><a id="backend" class="expect-item" href="javascript:;" onclick="document.querySelector('.synthesis').classList.remove('active');this.classList.add('active');window.board='backend'"><span class="text-content">后端开发(深圳)</span></a></div></div>
      ${['a','b'].map(key=>`<div class="job-card-box" data-jobid="${key}"><span class="job-name">职位${key}</span><span class="company-name">公司${key}</span></div>`).join('')}
      <div class="job-detail-box"></div><script>window.__event('list');for(const card of document.querySelectorAll('.job-card-box'))card.querySelector('.job-name').onclick=()=>{
        if(window.board!=='backend')throw Error('Lost board');const id=card.dataset.jobid,root=document.querySelector('.job-detail-box');root.innerHTML='<h2>职位'+id+'</h2><p>公司'+id+'</p><button>立即沟通</button>';
        root.querySelector('button').onclick=()=>{window.__event('greet:'+id);const dialog=document.createElement('div');dialog.className='boss-dialog';dialog.innerHTML='<h2>已向BOSS发送消息</h2><button>留在此页</button><a ${newTab===true?'target="_blank"':''} href="/web/geek/chat?job='+id+'">继续沟通</a>';document.body.append(dialog);dialog.querySelector('button').onclick=()=>dialog.remove();${newTab==='script'?`const a=dialog.querySelector('a');const chat=a.href;a.href='javascript:;';a.onclick=()=>location.assign(chat);`:''}};
      };</script>`;
    await route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8">'+body});
  });
  const page=await context.newPage();idFor(page);await page.goto('https://www.zhipin.com/web/geek/jobs?query=test');
  await page.locator('#backend').click();
  if(chooseImage) await page.locator('#resume-image').setInputFiles({name:'resume.png',mimeType:'image/png',buffer:Buffer.from(validPng,'base64')});
  return { browser,page,events,storage,local };
}
for(const newTab of [false,true,'script'])test(`逐家完整往返：${newTab==='script'?'无链接脚本跳转，返回重置推荐':newTab?'新聊天标签页':'普通聊天链接'}，两家公司各一张图片`,async()=>{
  const {browser,page,events,storage}=await setup(newTab);
  try{
    await page.locator('#roundtrip-start').click();
    const end=Date.now()+35000;
    while(Date.now()<end&&!['done','stopped'].includes(storage['boss-roundtrip-v1']?.stage))await new Promise(r=>setTimeout(r,200));
    const state=storage['boss-roundtrip-v1'];
    assert.equal(state.stage,'done',state.error);
    assert.deepEqual(events.filter(x=>!x.startsWith('list')),['greet:a','image:a','greet:b','image:b']);
    assert.equal(state.file,undefined);
    assert.match(page.url(),/\/jobs\?query=test/);
    assert.equal(await page.evaluate(()=>window.board),'backend');
    if(newTab!=='script')assert.equal(events.filter(x=>x==='list').length,1,'原列表不能重新加载');
    assert.equal(await page.locator('.expect-item.active').textContent(),'后端开发(深圳)');
    assert.ok(storage['boss-roundtrip-v1']);
  }finally{await browser.close();}
});
test('图片上传时刷新：队列停止且不重发、不继续下一家公司',async()=>{
  const {browser,page,events,storage}=await setup(false,true);
  try{
    await page.locator('#roundtrip-start').click();
    const end=Date.now()+20000;
    while(Date.now()<end&&storage['boss-roundtrip-v1']?.stage!=='stopped')await new Promise(r=>setTimeout(r,200));
    assert.equal(storage['boss-roundtrip-v1'].stage,'stopped');
    assert.deepEqual(events.filter(x=>!x.startsWith('list')),['greet:a','image:a']);
  }finally{await browser.close();}
});

 test('简历跨浏览器实例恢复、更换、删除；不恢复投递队列',async()=>{
  const local={};let run=await setup(false,false,local);
  try{
    await run.page.waitForFunction(()=>document.querySelector('#boss-page-helper').shadowRoot.querySelector('#image-status').textContent.includes('保存到本机'));
    assert.ok(local['boss-saved-resume-v1']);
  }finally{await run.browser.close();}
  run=await setup(false,false,local,false);
  try{
    await run.page.waitForFunction(()=>document.querySelector('#boss-page-helper').shadowRoot.querySelector('#image-status').textContent.includes('已恢复'));
    assert.equal(await run.page.evaluate(async()=>(await BossResumeStore.getFile()).name),'resume.png');
    assert.equal(run.storage['boss-roundtrip-v1'],undefined);
    await run.page.locator('#resume-image').setInputFiles({name:'replacement.png',mimeType:'image/png',buffer:Buffer.from(validPng,'base64')});
    await run.page.waitForFunction(()=>document.querySelector('#boss-page-helper').shadowRoot.querySelector('#image-status').textContent.includes('replacement.png'));
    assert.equal(local['boss-saved-resume-v1'].name,'replacement.png');
    await run.page.locator('summary').filter({hasText:'简历图片发送'}).click();
    await run.page.locator('#delete-image').click();
    await run.page.waitForFunction(()=>document.querySelector('#boss-page-helper').shadowRoot.querySelector('#image-status').textContent.includes('已删除'));
    assert.equal(local['boss-saved-resume-v1'],undefined);
    assert.equal(await run.page.evaluate(()=>BossResumeStore.getFile()),null);
    assert.deepEqual(run.events.filter(x=>x.startsWith('image:')),[]);
  }finally{await run.browser.close();}
});
