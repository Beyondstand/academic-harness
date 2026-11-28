const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const http = require('node:http');

(async () => {
 const qa=__dirname,root=path.resolve(qa,'..'),out=path.join(qa,'browser-results');fs.mkdirSync(out,{recursive:true});
 const command=process.argv[2]?path.resolve(process.argv[2]):(process.env.HARNESS_PYTHON || 'python');
 const args=process.argv[2]?[]:['-B',path.join(root,'software/app.py')];
 const projectDir=path.join(out,'projects-'+Date.now());
 const proc=spawn(command,[...args,'--no-browser','--port','0','--data-dir',projectDir],{env:{...process.env,PYTHONUTF8:'1',HARNESS_HOME:path.join(out,'runtime-'+Date.now())},windowsHide:true});
 const url=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('app start timeout')),45000);proc.stdout.on('data',d=>{const m=d.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});proc.stderr.on('data',d=>process.stderr.write(d));proc.on('error',reject);});
 const modelCalls=[];
 const model=http.createServer((req,res)=>{let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{
  const raw=JSON.parse(body);modelCalls.push(raw);
  const answer={translation_zh:'该方法将预测准确度提高了12% [1]。',vocabulary:[{word:'method',meaning_zh:'采用的方法',pos:'名词',synonyms:[{text:'approach',nuance_zh:'强调处理问题的总体思路。'}]}],rewrites:[{text:'Prediction accuracy is improved by 12% using the method [1].',structure_zh:'主动改被动',explanation_zh:'保留数值与引用。'}],notes:[]};
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)}}]}));
 });});await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({viewport:{width:1600,height:1050},acceptDownloads:true});
 const errors=[],outside=[],posts=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(!r.url().startsWith(url)&&!r.url().startsWith('blob:')&&!r.url().startsWith('data:'))outside.push(r.url());if(r.method()==='POST')posts.push(r.url());});
 const query=()=>page.getByRole('searchbox',{name:'全文搜索关键词',exact:true});
 async function find(text,count){await query().fill(text);await query().press('Enter');await page.waitForFunction(n=>{const s=document.querySelector('#reader-find-status')?.textContent;return n?!!s?.startsWith('1/'+n+' 处'):s==='没有找到匹配文字。'||s?.startsWith('没有可搜索文字');},count,{timeout:60000});}
 async function ready(){await page.locator('.reader-pdf-page[data-ready=true]').waitFor();}
 async function markerAligned(word){
  await page.locator('.reader-find-mark.current').first().waitFor();
  const expected=await page.locator('.textLayer').evaluate((layer,text)=>{const w=document.createTreeWalker(layer,NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode()){const i=n.data.toLowerCase().indexOf(text.toLowerCase());if(i>=0){const r=document.createRange();r.setStart(n,i);r.setEnd(n,i+text.length);const b=r.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height};}}},word);
  const mark=await page.locator('.reader-find-mark.current').first().boundingBox();
  assert(expected&&mark);assert(Math.abs(mark.x-expected.x)<3,JSON.stringify({mark,expected}));assert(Math.abs(mark.y-expected.y)<3,JSON.stringify({mark,expected}));
 }
 try{
  await page.goto(url);await page.getByRole('button',{name:'文献阅读',exact:true}).click();
  await page.getByRole('button',{name:'打开合成示例 PDF',exact:true}).click();await ready();
  await page.getByRole('button',{name:'模型设置',exact:true}).click();
  await page.locator('#dialog input[name=endpoint]').fill(`http://127.0.0.1:${model.address().port}/v1`);await page.locator('#dialog input[name=model]').fill('reader-search-test');await page.locator('#dialog button[type=submit]').click();
  await find('observations',1);assert.equal(await page.locator('#reader-page-number').inputValue(),'2');await markerAligned('observations');
  await page.screenshot({path:path.join(out,'search-pdf.png')});
  await find('method',3);assert.equal(await page.locator('#reader-page-number').inputValue(),'1');
  await page.getByRole('button',{name:'下一处',exact:true}).click();assert((await page.locator('#reader-find-status').innerText()).startsWith('2/3'));
  await page.getByRole('button',{name:'下一处',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#reader-page-number').value==='2');await ready();
  await page.getByRole('button',{name:'下一处',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#reader-page-number').value==='1');await ready();
  await find('METHOD',3);await page.getByLabel('区分大小写',{exact:true}).check();await page.getByText('没有找到匹配文字。',{exact:true}).waitFor();
  await find('method',3);await find('meth',3);await page.getByLabel('英文全词',{exact:true}).check();await page.getByText('没有找到匹配文字。',{exact:true}).waitFor();
  await page.getByLabel('区分大小写',{exact:true}).uncheck();await page.getByLabel('英文全词',{exact:true}).uncheck();
  await find('mouse, then compare',1);assert((await page.locator('.reader-find-mark.current').count())>=2);
  await find('[1]',2);await find('.*',0);
  await query().press('Escape');assert(!(await query().isVisible()));await page.keyboard.press('Control+f');assert(await query().isVisible());assert.equal(await query().evaluate(e=>e===document.activeElement),true);
  await find('method',3);await query().press('Enter');assert((await page.locator('#reader-find-status').innerText()).startsWith('2/3'));await query().press('Shift+Enter');assert((await page.locator('#reader-find-status').innerText()).startsWith('1/3'));

  await page.locator('#reader-file').setInputFiles(path.join(qa,'fixtures/formatted.docx'));await page.locator('.reader-word-host').getByText('Search across formatted words',{exact:true}).waitFor();
  assert.equal(await query().inputValue(),'');await find('method',3);assert((await page.locator('.reader-find-mark.current').count())>=2);
  await page.getByLabel('英文全词',{exact:true}).check();await page.waitForFunction(()=>document.querySelector('#reader-find-status').textContent.startsWith('1/2'));
  await page.locator('#reader-file').setInputFiles(path.join(qa,'fixtures/search.txt'));await page.locator('.reader-text-original').waitFor();await find('方法',2);await find('(x+y)',1);
  assert.equal(modelCalls.length,0,'Search should not trigger any model request');

  await page.getByRole('button',{name:'关闭文献',exact:true}).click();await page.getByRole('button',{name:'打开合成示例 PDF',exact:true}).click();await ready();await find('prediction',1);
  const original=await page.locator('#reader-original-panel').boundingBox(),handle=await page.getByRole('separator',{name:'调整原文与译文宽度'}).boundingBox();
  await page.mouse.move(handle.x+handle.width/2,handle.y+150);await page.mouse.down();await page.mouse.move(handle.x+handle.width/2+95,handle.y+150,{steps:15});await page.mouse.up();await page.waitForTimeout(350);await ready();
  const widened=await page.locator('#reader-original-panel').boundingBox();assert(widened.width-original.width>65,JSON.stringify({widened,original}));assert(!(await page.locator('body').evaluate(e=>e.classList.contains('reader-resizing'))));await markerAligned('prediction');
  const split=page.getByRole('separator',{name:'调整原文与译文宽度'});const current=Number(await split.getAttribute('aria-valuenow'));await split.press('ArrowLeft');assert(Number(await split.getAttribute('aria-valuenow'))<current);await split.press('Home');assert.equal(await split.getAttribute('aria-valuenow'),'61');await split.press('ArrowRight');await split.dblclick();assert.equal(await split.getAttribute('aria-valuenow'),'61');await split.press('ArrowRight');
  await page.getByRole('button',{name:'写作优化',exact:true}).click();await page.getByRole('button',{name:'文献阅读',exact:true}).click();await ready();assert.equal(await split.getAttribute('aria-valuenow'),'63');assert.equal(await query().inputValue(),'prediction');
  await page.screenshot({path:path.join(out,'search-resized.png')});
  const sentence=page.locator('.textLayer span').filter({hasText:/^The method improves prediction accuracy by 12% \[1\]\.$/});await sentence.scrollIntoViewIfNeeded();const box=await sentence.boundingBox();
  await page.mouse.move(box.x+1,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width-1,box.y+box.height/2,{steps:15});await page.mouse.up();await page.locator('.reader-translation').waitFor();assert.equal(modelCalls.length,1);await page.screenshot({path:path.join(out,'reader-search-layout.png')});

  await page.locator('#reader-file').setInputFiles(path.join(qa,'fixtures/long-reading.pdf'));await ready();await query().fill('method');await query().press('Enter');await page.getByRole('button',{name:'停止搜索',exact:true}).click();
  const stopped=await page.locator('#reader-find-status').innerText();assert(stopped.startsWith('已停止'));await page.waitForTimeout(400);assert.equal(await page.locator('#reader-find-status').innerText(),stopped);
  await find('observations',50);assert.equal(await page.locator('#reader-page-number').inputValue(),'2');await page.getByRole('button',{name:'下一处',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#reader-page-number').value==='4');await ready();
  await page.locator('#reader-find-results>summary').click();await page.locator('[data-reader-action=find-result][data-index="49"]').click();await page.waitForFunction(()=>document.querySelector('#reader-page-number').value==='100');await ready();assert((await page.locator('#reader-find-status').innerText()).startsWith('50/50'));
  await page.locator('#reader-file').setInputFiles(path.join(qa,'fixtures/long-reading.pdf'));await ready();await query().fill('accuracy');await query().press('Enter');await page.locator('#reader-file').setInputFiles(path.join(qa,'fixtures/search.txt'));await page.locator('.reader-text-original').waitFor();await page.waitForTimeout(300);assert.equal(await query().inputValue(),'');assert.equal(await page.locator('.reader-find-mark').count(),0);
  await find('方法',2);for(const width of [390,360]){await page.setViewportSize({width,height:844});await page.waitForTimeout(220);assert(!(await split.isVisible()));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));}
  await page.screenshot({path:path.join(out,'search-mobile.png'),fullPage:true});
  assert.equal(modelCalls.length,1);assert.deepEqual(await page.evaluate(async()=>({local:localStorage.length,session:sessionStorage.length,cookie:document.cookie,db:await indexedDB.databases()})),{local:0,session:0,cookie:'',db:[]});assert(!fs.existsSync(projectDir));assert(posts.every(p=>!p.endsWith('/documents')));
  await page.setViewportSize({width:1600,height:1050});await page.reload();await page.getByRole('button',{name:'文献阅读',exact:true}).click();assert.equal(await page.locator('#reader-filename').innerText(),'尚未打开文献');assert.equal(await page.locator('#reader-query').inputValue(),'');assert.equal(await split.getAttribute('aria-valuenow'),'61');
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);const token=await page.locator('meta[name=harness-token]').getAttribute('content');await page.request.post(url+'/api/shutdown',{headers:{'X-Harness-Token':token},data:{}});
  console.log('Passed PDF whole-document search, cross-page/cross-line and literal matches, markers aligned to text, filters and Ctrl+F/Enter, formatted DOCX and Chinese/TXT, 100-page completion/cancel/file-change race, real splitter drag/keyboard/reset, highlight after resize, native translation selection unaffected, mobile and memory-only privacy.');
 }catch(error){console.error('page errors',errors);console.error('find status',await page.locator('#reader-find-status').innerText().catch(()=>''));await page.screenshot({path:path.join(out,'failed.png'),fullPage:true});throw error;}
 finally{model.close();await browser.close();proc.kill();}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
