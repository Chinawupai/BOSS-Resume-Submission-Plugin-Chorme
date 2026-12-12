(() => {
  'use strict';
  let ready = Promise.resolve(), selected = null;
  async function rpc(action, file) {
    const result = await chrome.runtime.sendMessage({ scope:'boss-roundtrip-v1', action, file });
    if (!result?.ok) throw new Error(result?.error || '无法访问简历存储');
    return result.result;
  }
  function mount(ui) {
    const $ = id => ui.getElementById(id), input = $('resume-image');
    const preview = input.onchange;
    const available = !!globalThis.chrome?.runtime?.sendMessage;
    function show(file, text) {
      selected = file;
      const transfer = new DataTransfer(); if (file) transfer.items.add(file);
      input.files = transfer.files; preview();
      $('image-status').textContent = text;
    }
    // 顺序处理恢复、更换和删除，防止慢读覆盖用户刚选的新图片。
    function enqueue(work) {
      ready = ready.catch(() => {}).then(work).catch(error => {
        $('image-status').textContent = `简历保存失败：${error.message}；请重新选择。`;
        throw error;
      });
      ready.catch(() => {});
    }
    if (available) enqueue(async () => {
      const stored = await rpc('resume-get');
      if (!stored) return;
      const bytes = Uint8Array.from(atob(stored.dataURL.split(',')[1]), c => c.charCodeAt(0));
      const file = new File([bytes], stored.name, { type:stored.type });
      show(file, `已恢复本机保存的 ${file.name}；可直接发送，也可重新上传。未发送。`);
    });
    input.onchange = () => {
      const file = input.files[0]; if (!file) return;
      enqueue(async () => {
        if (!['image/jpeg','image/png'].includes(file.type) || file.size > 5 * 1024 * 1024) throw new Error('请选择不超过5MB的 JPG/PNG 图片');
        await new Promise((resolve,reject) => {
          const image = new Image(), url = URL.createObjectURL(file);
          image.onload = () => { URL.revokeObjectURL(url); resolve(); };
          image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片无法解码')); };
          image.src = url;
        });
        const dataURL = await new Promise((resolve,reject) => {
          const reader = new FileReader(); reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('图片读取失败')); reader.readAsDataURL(file);
        });
        if (available) await rpc('resume-save', { name:file.name, type:file.type, dataURL });
        show(file, `已${available ? '保存到本机，重启后可继续使用' : '选择'}：${file.name}。未发送。`);
      });
    };
    $('replace-image').onclick = () => { if (!input.disabled) input.click(); };
    $('delete-image').onclick = () => {
      if (input.disabled) return;
      enqueue(async () => {
        if (available) await rpc('resume-delete');
        show(null, '已删除本机保存的图片。请选择新的简历图片。');
      });
    };
  }
  globalThis.BossResumeStore = { mount, async getFile() { await ready; return selected; } };
})();
