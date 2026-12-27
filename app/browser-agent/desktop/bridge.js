'use strict';

(() => {
  const host = window.chrome.webview;
  const pending = new Map();
  let onProgress, onLoginChanged, onRemoved;

  function invoke(method, payload, file) {
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      pending.set(id, {resolve, reject});
      try {
        const request = {id, method, payload};
        if (file) host.postMessageWithAdditionalObjects(request, [file]);
        else host.postMessage(request);
      } catch {
        pending.delete(id);
        reject(new Error('工作台通信失败，请检查 WebView2 运行时。'));
      }
    });
  }

  host.addEventListener('message', ({data}) => {
    if (data.event === 'progress') return onProgress?.(data.data);
    if (data.event === 'removed') return onRemoved?.(data.data.taskId);
    if (data.event === 'login-list') return onLoginChanged?.();
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if (data.error) request.reject(new Error(data.error));
    else request.resolve(data.result);
  });

  window.desk = Object.freeze(location.pathname === '/login.html' ? {
    reminder: (action, id) => invoke('reminder', {action, id}),
    loginChanged: callback => { onLoginChanged = callback; }
  } : {
    request: payload => invoke('desk', payload),
    importResume: (file, payload) => invoke('resume', payload, file),
    progress: callback => { onProgress = callback; },
    removed: callback => { onRemoved = callback; },
    supplementAttachment: (taskId, slot, key, file) => invoke('supplement', {taskId, slot, key}, file)
  });
})();
