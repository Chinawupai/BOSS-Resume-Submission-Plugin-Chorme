(() => {
  'use strict';
  const controls = new Set(['发送','图片','发送图片','上传图片','继续沟通','立即沟通','消息','留在此页','取消','确定','简历','发送简历','已读','未读','发送中','发送失败','重新发送']);
  const ignored = new Set(['SCRIPT','STYLE','NOSCRIPT','SVG','CANVAS','IFRAME','LINK','META']);
  function collect(root = document.body) {
    let count = 0;
    const limit = 16000;
    function walk(el) {
      if (count >= limit || ignored.has(el.tagName) || el.id === 'boss-page-helper') return null;
      count++;
      const record = { tag:el.tagName.toLowerCase() };
      const classes = [...el.classList].filter(value => /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(value)).map(value => value.replace(/\d{5,}/g, 'REDACTED'));
      if (classes.length) record.classes = classes;
      // 只保留操作控件所需的固定属性；不导出链接、图片、ID值、输入内容或data属性值。
      const attrs = {};
      if (el.hasAttribute('id')) attrs.id = '[present]';
      for (const name of ['role','type','accept','multiple','contenteditable','disabled','aria-disabled','aria-selected']) {
        if (!el.hasAttribute(name)) continue;
        const value = el.getAttribute(name);
        const valid = name === 'role' ? /^(?:dialog|button|list|listitem|tab|tabpanel|textbox|img|option|combobox)$/ :
          name === 'type' ? /^(?:file|button|submit|text|hidden|checkbox|radio)$/ :
          name === 'accept' ? /^[a-zA-Z0-9/*.,+\s-]{0,200}$/ : /^(?:true|false|plaintext-only|disabled|multiple|)$/;
        attrs[name] = valid.test(value) ? value : '[redacted]';
      }
      const dataNames = [...el.attributes].map(a => a.name).filter(name => name.startsWith('data-'));
      if (dataNames.length) record.dataAttributeNames = dataNames;
      if (Object.keys(attrs).length) record.attributes = attrs;
      const directText = [...el.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim();
      if (directText) record.text = controls.has(directText) ? directText : '[redacted]';
      record.visible = el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
      const children = [...el.children].map(walk).filter(Boolean);
      if (children.length) record.children = children;
      return record;
    }
    const tree = walk(root);
    return { format:'boss-chat-structure-v1', explanation:'仅网页结构；非固定控件文字均已遮盖；无链接、图片、文件或输入值。', truncated:count >= limit, tree };
  }
  globalThis.BossChatDiagnostics = { collect };
})();
