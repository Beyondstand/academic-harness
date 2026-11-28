const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const http = require('node:http');

(async () => {
  const root = path.resolve(__dirname, '..');
  const qa = path.join(__dirname, 'browser-results');
  fs.mkdirSync(qa, { recursive: true });
  const command = process.argv[2] ? path.resolve(process.argv[2]) : (process.env.HARNESS_PYTHON || 'python');
  const args = process.argv[2] ? [] : [path.join(root, 'software/app.py')];
  const proc = spawn(command, [...args, '--no-browser', '--port', '0', '--data-dir', path.join(qa, 'projects-' + Date.now())], { env: { ...process.env, PYTHONUTF8: '1', HARNESS_HOME: path.join(qa, 'runtime') }, windowsHide: true });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('app start timeout')), 45000);
    proc.stdout.on('data', data => {
      const match = data.toString().match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    proc.on('error', reject);
    proc.stderr.on('data', data => process.stderr.write(data));
  });
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const errors = [];
  const model = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const payload = JSON.parse(body);
      const context = JSON.parse(payload.messages[1].content.split('材料 JSON\n')[1]);
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        revised_text: context.source.replace('It is worth noting that ', ''),
        changes: [{ location: '段 1', pattern: '套话', before: 'It is worth noting that', after: '', reason: '直接表达。' }],
        evidence_notes: ['核对显著性统计。'], voice_notes: '保留技术名词。',
      }) } }] }));
    });
  });
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(url);
    await page.locator('.overview-copy h1').waitFor();
    await page.screenshot({ path: path.join(qa, 'overview.png') });
    await page.getByRole('button', { name: '数值复现', exact: true }).click();
    await page.getByRole('heading', { name: '双曲线 p–y 弹簧', exact: true }).waitFor();
    await page.getByRole('button', { name: '写作优化', exact: true }).click();
    await page.getByRole('button', { name: '载入合成示例', exact: true }).click();
    await page.getByLabel('原稿', { exact: true }).filter({ visible: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('#studio-source').value.includes('0.12'));
    await page.getByRole('button', { name: '本地审查', exact: true }).click();
    await page.getByText('2 个段落', { exact: false }).waitFor();
    const original = await page.getByLabel('原稿', { exact: true }).inputValue();
    await page.getByRole('button', { name: '请求模型改写', exact: true }).click();
    await page.locator('#dialog input[name="endpoint"]').fill(`http://127.0.0.1:${model.address().port}/v1`);
    await page.locator('#dialog input[name="model"]').fill('test-rewriter');
    await page.getByRole('button', { name: '发送并生成', exact: true }).click();
    await page.locator('#dialog').waitFor({ state: 'hidden' });
    await page.getByText('核对显著性统计。', { exact: true }).waitFor();
    await page.getByLabel('编辑并对照改写', { exact: true }).fill(original.replace('It is worth noting that ', ''));
    await page.getByRole('button', { name: '核对保护项', exact: true }).click();
    await page.getByText('保护检查通过，请作者核对语义', { exact: true }).waitFor();
    await page.getByRole('button', { name: '核对后采用', exact: true }).click();
    await page.getByRole('heading', { name: '已采用的改写稿', exact: true }).waitFor();
    await page.screenshot({ path: path.join(qa, 'writing.png'), fullPage: true });
    const writingDownload = page.waitForEvent('download');
    await page.getByRole('link', { name: '导出优化报告', exact: true }).click();
    const wd = await writingDownload;
    await wd.saveAs(path.join(qa, 'ui-writing.docx'));
    assert.equal(await wd.failure(), null);

    await page.getByRole('button', { name: '研究与文献', exact: true }).click();
    await page.getByLabel('研究问题', { exact: true }).fill('单调 p-y 模型在哪些工况上可复现？');
    await page.getByText('系统综述筛选规则', { exact: true }).click();
    await page.getByLabel('纳入条件', { exact: true }).fill('含单调反力数值');
    await page.getByLabel('排除条件', { exact: true }).fill('纯循环无单调数据');
    await page.getByRole('button', { name: '确认本次筛选规则', exact: true }).click();
    await page.getByText('当前规则已确认。', { exact: false }).waitFor();
    const ris = path.join(qa, 'trial.ris');
    fs.writeFileSync(ris, 'TY  - JOUR\nTI  - Synthetic monotonic study\nAU  - Test, A\nPY  - 2024\nAB  - Monotonic numeric fixture.\nER  -\n');
    await page.locator('input[data-studio-file="literature"]').setInputFiles(ris);
    await page.getByText('Synthetic monotonic study', { exact: true }).waitFor();
    await page.locator('.studio-source > summary').first().click();
    await page.getByRole('button', { name: '记录筛选决定', exact: true }).click();
    await page.locator('#dialog').waitFor({ state: 'visible' });
    await page.getByLabel('决定', { exact: true }).selectOption('include');
    await page.getByLabel('依据及排除代码', { exact: true }).fill('提供单调数值');
    await page.getByRole('button', { name: '确认筛选记录', exact: true }).click();
    await page.locator('#dialog').waitFor({ state: 'hidden' });
    await page.screenshot({ path: path.join(qa, 'research.png'), fullPage: true });

    await page.getByRole('button', { name: '评审与修订', exact: true }).click();
    await page.getByRole('button', { name: '从采用的改写或研究草稿载入', exact: true }).click();
    assert.equal(await page.getByLabel('待审稿件', { exact: true }).inputValue(), original.replace('It is worth noting that ', ''));
    await page.getByRole('button', { name: '添加修订意见', exact: true }).click();
    await page.locator('[data-column="comment"]').fill('请核对表2');
    await page.locator('[data-column="action"]').fill('补充资料位置');
    await page.locator('[data-column="evidence"]').fill('稿件 p.2 表2');
    await page.locator('[data-column="status"]').selectOption('addressed');
    await page.getByRole('button', { name: '更新稿件与修订', exact: true }).click();
    await page.getByText('记录已更新至本次会话', { exact: true }).waitFor();
    await page.locator('.studio-checkpoints').getByRole('button', { name: '记录确认', exact: true }).first().click();
    await page.getByLabel('确认依据或跳过原因', { exact: true }).fill('核对 RQ 和筛选规则');
    await page.getByRole('button', { name: '确认检查点', exact: true }).click();
    await page.getByText('已确认', { exact: true }).waitFor();
    await page.screenshot({ path: path.join(qa, 'peer.png'), fullPage: true });

    await page.getByRole('button', { name: '数值复现', exact: true }).click();
    await page.getByRole('button', { name: '确认并配置模型', exact: false }).click();
    await page.getByRole('button', { name: '确认模型与验收条件', exact: false }).click();
    await page.getByRole('button', { name: '开始运行验证', exact: false }).click();
    await page.getByRole('heading', { name: '写作审查与导出', exact: true }).waitFor();
    await page.screenshot({ path: path.join(qa, 'numeric.png'), fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: '写作优化', exact: true }).click();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2));
    await page.screenshot({ path: path.join(qa, 'mobile.png'), fullPage: true });
    const storage = await page.evaluate(async () => ({ local: localStorage.length, session: sessionStorage.length, cookies: document.cookie, db: await indexedDB.databases() }));
    assert.deepEqual(storage, { local: 0, session: 0, cookies: '', db: [] });
    const oldId = await page.evaluate(() => state.active.id);
    await page.reload();
    await page.locator('.overview-copy h1').waitFor();
    assert.notEqual(await page.evaluate(() => state.active.id), oldId);
    await page.getByRole('button', { name: '写作优化', exact: true }).click();
    assert.equal(await page.getByLabel('原稿', { exact: true }).inputValue(), '');
    const closedId = await page.evaluate(() => state.active.id);
    const privacyContext = await browser.newContext();
    const privacyPage = await privacyContext.newPage();
    await privacyPage.goto(url);
    await privacyPage.locator('.overview-copy h1').waitFor();
    await privacyPage.close();
    await privacyContext.close();
    await new Promise(resolve => setTimeout(resolve, 500));
    assert.equal((await (await page.request.get(url + '/api/projects')).json()).projects.length, 0);
    assert.equal((await page.request.get(url + '/api/projects/' + closedId)).status(), 404);
    assert.deepEqual(errors, []);
    const authToken = await page.locator('meta[name="harness-token"]').getAttribute('content');
    await page.request.post(url + '/api/shutdown', { headers: { 'X-Harness-Token': authToken }, data: {} });
    console.log('Browser passed writing audit/conservation/adoption/Word, protocol/RIS/screening, revision/checkpoint, original numeric workflow, mobile and JS runtime.');
  } catch (error) {
    console.error('page errors:', errors);
    console.error((await page.locator('#dialog').innerText()).slice(0, 3000));
    await page.screenshot({ path: path.join(qa, 'failed.png'), fullPage: true });
    throw error;
  } finally {
    model.close();
    await browser.close();
    proc.kill();
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
