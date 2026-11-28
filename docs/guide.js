"use strict";
const tabs = [...document.querySelectorAll('[role="tab"]')];
function activate(tab, focus = false) {
  tabs.forEach(item => {
    const active = item === tab;
    item.setAttribute('aria-selected', String(active)); item.tabIndex = active ? 0 : -1;
    document.getElementById(item.getAttribute('aria-controls')).hidden = !active;
  });
  if (focus) tab.focus();
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activate(tab));
  tab.addEventListener('keydown', event => {
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = tabs.length - 1;
    if (next !== undefined) { event.preventDefault(); activate(tabs[next], true); }
  });
});
const examples = {
  safe: ['The RMSE is 0.12 kN/m [1].', '显式保护项保留', '0.12 与 [1] 保持原样。实际使用时，作者还需核对语义。'],
  number: ['The RMSE is 0.08 kN/m [1].', '数值已改变，应阻止采用', '0.12 变为 0.08，候选稿更改了原有结果。请修正后重新核对。'],
  citation: ['The RMSE is 0.12 kN/m.', '引用已缺失，应阻止采用', '原句的 [1] 已被移除。请恢复引用并核对其支持关系。'],
};
document.querySelectorAll('[data-example]').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('[data-example]').forEach(item => {
    item.classList.toggle('active', item === button); item.setAttribute('aria-pressed', String(item === button));
  });
  const [text, title, note] = examples[button.dataset.example];
  document.getElementById('candidate-text').textContent = text;
  const result = document.getElementById('example-result');
  result.className = 'example-result ' + (button.dataset.example === 'safe' ? 'pass' : 'fail');
  result.querySelector('strong').textContent = title; result.querySelector('span').textContent = note;
}));
const links = [...document.querySelectorAll('.toc>a')];
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    const visible = entries.filter(e => e.isIntersecting).sort((a,b) => a.boundingClientRect.top-b.boundingClientRect.top)[0];
    if (!visible) return;
    links.forEach(link => link.classList.toggle('current', link.hash === '#' + visible.target.id));
  }, { rootMargin: '-12% 0px -65% 0px' });
  document.querySelectorAll('.doc-section').forEach(section => observer.observe(section));
}

document.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', async () => {
  const target = document.getElementById(button.dataset.copy);
  const status = document.getElementById('agent-copy-status');
  if (!target || !status) return;
  const text = target.textContent.trim();
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
    else {
      const range = document.createRange(); range.selectNodeContents(target);
      const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      if (!document.execCommand('copy')) throw new Error('copy unavailable');
      selection.removeAllRanges();
    }
    status.textContent = '提示词已复制。请发送给你的 Agent，由它按当前平台能力执行。';
  } catch {
    const range = document.createRange(); range.selectNodeContents(target);
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    status.textContent = '浏览器未允许自动复制，已选中提示词；请按 Ctrl+C 或长按复制。';
  }
}));
