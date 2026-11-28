"use strict";
window.PaperCompute = (() => {
  let current = null;
  function cancel() {
    if (current) current(new DOMException('已停止运行。', 'AbortError'));
  }
  function run(job, { timeout = 120000, progress = () => {} } = {}) {
    cancel();
    return new Promise((resolve, reject) => {
      const nonce = crypto.randomUUID();
      const frame = document.createElement('iframe');
      frame.sandbox = 'allow-scripts'; frame.hidden = true;
      frame.title = '隔离 Python 运行环境';
      frame.src = '/static/compute/frame.html#' + nonce;
      let settled = false;
      const cleanup = () => { clearTimeout(timer); removeEventListener('message', receive); frame.remove(); if (current === finish) current = null; };
      const finish = (error, value) => { if (settled) return; settled = true; cleanup(); error ? reject(error) : resolve(value); };
      const receive = event => {
        const data = event.data;
        if (event.source !== frame.contentWindow || data?.channel !== 'academic-compute' || data.nonce !== nonce) return;
        if (data.type === 'progress') progress(String(data.message).slice(0, 300));
        if (data.type === 'error') finish(new Error(String(data.message).slice(0, 10000)));
        if (data.type === 'result') {
          try { if (JSON.stringify(data.result).length > 2000000) throw Error('计算输出超过 2 MB。'); finish(null, data.result); }
          catch (error) { finish(error); }
        }
      };
      const timer = setTimeout(() => finish(new Error('运行超过时限，计算环境已终止。')), timeout);
      current = finish;
      addEventListener('message', receive);
      frame.onload = () => frame.contentWindow.postMessage({ type: 'run', nonce, job }, '*');
      frame.onerror = () => finish(new Error('无法载入 Python 运行环境。'));
      document.body.append(frame);
    });
  }
  return { run, cancel };
})();
