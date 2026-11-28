"use strict";
const nonce = location.hash.slice(1);
const origin = new URL(location.href).origin;
const base = origin + '/static/compute/';
let started = false;
function send(type, value) { parent.postMessage({ channel: 'academic-compute', nonce, type, ...value }, origin); }
addEventListener('message', async event => {
  if (event.source !== parent || started || event.data?.nonce !== nonce || event.data?.type !== 'run') return;
  started = true;
  try {
    const text = await (await fetch(base + 'worker.js')).text();
    const blob = URL.createObjectURL(new Blob([text], { type: 'application/javascript' }));
    const worker = new Worker(blob);
    worker.onmessage = message => {
      const data = message.data;
      if (data.type === 'progress') send('progress', { message: data.message });
      else if (data.type === 'result') { send('result', { result: data.result }); worker.terminate(); URL.revokeObjectURL(blob); }
      else if (data.type === 'error') { send('error', { message: data.message }); worker.terminate(); URL.revokeObjectURL(blob); }
    };
    worker.onerror = error => { send('error', { message: error.message || 'Python worker failed' }); worker.terminate(); };
    worker.postMessage({ base, job: event.data.job });
  } catch (error) { send('error', { message: String(error.message || error) }); }
});
