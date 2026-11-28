const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const http = require('node:http');

(async () => {
 const qa=__dirname, root=path.resolve(qa,'..'), out=path.join(qa,'browser-results');fs.mkdirSync(out,{recursive:true});
 const command=process.argv[2]?path.resolve(process.argv[2]):(process.env.HARNESS_PYTHON || 'python');
 const args=process.argv[2]?[]:['-B',path.join(root,'software/app.py')];
 const home=path.join(out,'runtime-'+Date.now()), projectDir=path.join(out,'projects-'+Date.now());
 const proc=spawn(command,[...args,'--no-browser','--port','0','--data-dir',projectDir],{env:{...process.env,PYTHONUTF8:'1',HARNESS_HOME:home},windowsHide:true});
 const url=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('app startup timeout')),45000);proc.stdout.on('data',data=>{const m=data.toString().match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0]);}});proc.stderr.on('data',d=>process.stderr.write(d));proc.on('error',reject);});
 const calls=[],postBodies=[];
 let delay=0;
 const model=http.createServer((request,response)=>{let body='';request.on('data',chunk=>body+=chunk);request.on('end',()=>{
  const raw=JSON.parse(body), context=JSON.parse(raw.messages[1].content.split('选文数据 JSON\n')[1]);calls.push({raw,context});
  const s=context.selection;
  let answer={translation_zh:'该方法将预测准确度提高了12% [1]。',vocabulary:[{word:'method',pos:'名词',meaning_zh:'研究所采用的方法',synonyms:[{text:'approach',nuance_zh:'强调解决问题的思路，需结合语境。'},{text:'procedure',nuance_zh:'强调具体的操作步骤。'}]},{word:'improves',pos:'动词',meaning_zh:'使准确度提高',synonyms:[{text:'enhances',nuance_zh:'强调提升质量。'}]}],rewrites:[{text:'Prediction accuracy is improved by 12% using the method [1].',structure_zh:'主动改被动',explanation_zh:'以预测准确度为主语，原结果保持不变。'},{text:'Using the method, prediction accuracy improves by 12% [1].',structure_zh:'方式状语前置',explanation_zh:'先交代方法，再陈述准确度变化。'}],notes:['本例为合成句子；真实文献需核对来源。']};
  if(s.includes('observations'))answer={translation_zh:'这些观察结果仅适用于受测条件。',vocabulary:[{word:'observations',pos:'名词',meaning_zh:'观察结果',synonyms:[{text:'findings',nuance_zh:'更偏向研究所得发现。'}]}],rewrites:[{text:'Only to the tested conditions do these observations apply.',structure_zh:'限定状语前置',explanation_zh:'保留适用范围限制。'}],notes:[]};
  if(raw.model==='bad-rewrite')answer.rewrites[0].text=answer.rewrites[0].text.replace('12%','18%');
  const send=()=>{response.setHeader('Content-Type','application/json');response.end(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)}}]}));};
  if(delay)setTimeout(send,delay);else send();
 });});await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({channel:'msedge',headless:true});
 const page=await browser.newPage({viewport:{width:1600,height:1050},acceptDownloads:true});
 const errors=[],external=[];page.on('pageerror',e=>errors.push(e.message));
 page.on('request',req=>{if(!req.url().startsWith(url)&&!req.url().startsWith('data:')&&!req.url().startsWith('blob:'))external.push(req.url());if(req.method()==='POST')postBodies.push({url:req.url(),body:req.postData()});});
 async function settings(name='reader-mock'){
  await page.getByRole('button',{name:'模型设置',exact:true}).click();
  await page.locator('#dialog input[name=endpoint]').fill(`http://127.0.0.1:${model.address().port}/v1`);
  await page.locator('#dialog input[name=model]').fill(name);
  await page.locator('#dialog input[name=api_key]').fill('READING_TEST_KEY');
  await page.locator('#dialog button[type=submit]').click();
  await page.locator('#dialog').waitFor({state:'hidden'});
 }
 async function drag(locator){
  await locator.scrollIntoViewIfNeeded();const box=await locator.boundingBox();assert(box&&box.width>10);
  await page.mouse.move(box.x+1,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width-1,box.y+box.height/2,{steps:18});await page.mouse.up();
 }
 try{
  await page.goto(url);await page.locator('.overview-copy h1').waitFor();await page.screenshot({path:path.join(out,'overview.png')});await page.getByRole('button',{name:'文献阅读',exact:true}).click();
  await page.getByRole('button',{name:'打开合成示例 PDF',exact:true}).click();
  await page.locator('.textLayer span').first().waitFor();
  assert.equal(await page.locator('#reader-page-count').innerText(),'/ 2');
  await settings();
  const sentence=page.locator('.textLayer span').filter({hasText:/^The method improves prediction accuracy by 12% \[1\]\.$/});
  await drag(sentence);
  await page.locator('.reader-translation p[lang=zh-CN]').waitFor();
  assert.equal(await page.locator('.reader-selected blockquote').innerText(),'The method improves prediction accuracy by 12% [1].');
  assert((await page.locator('.reader-translation').innerText()).includes('12% [1]'));
  assert.equal(await page.locator('.reader-translation .reader-protection.ok').count(),1);
  assert.equal(calls.length,1);assert.deepEqual(Object.keys(calls[0].context).sort(),['protected_terms','selection']);
  assert(!JSON.stringify(calls[0].raw).includes('Reading claims with care'));
  await page.screenshot({path:path.join(out,'reader-translation.png')});
  await page.getByRole('tab',{name:'词语同义词 2',exact:true}).click();
  await page.getByRole('heading',{name:'method',exact:true}).waitFor();
  assert((await page.locator('#reader-result').innerText()).includes('approach'));
  await page.screenshot({path:path.join(out,'reader-synonyms.png')});
  await page.getByRole('tab',{name:'句式改写 2',exact:true}).click();
  assert.equal(await page.locator('.reader-rewrite').count(),2);
  assert.equal(await page.locator('.reader-rewrite .reader-protection.ok').count(),2);
  await page.screenshot({path:path.join(out,'reader-rewrites.png')});
  const download=page.waitForEvent('download');await page.getByRole('button',{name:'导出阅读笔记',exact:true}).click();const saved=await download;await saved.saveAs(path.join(out,'reading-notes.txt'));assert.equal(await saved.failure(),null);
  await page.getByRole('button',{name:'下一页',exact:true}).click();await page.locator('.textLayer span').filter({hasText:/^These observations apply only/}).waitFor();
  await page.locator('#reader-zoom').selectOption('1.25');await page.waitForTimeout(250);
  await drag(page.locator('.textLayer span').filter({hasText:/^These observations apply only to the tested conditions\.$/}));
  await page.locator('.reader-translation p[lang=zh-CN]').filter({hasText:'这些观察结果'}).waitFor();
  assert((await page.locator('.reader-selected').innerText()).includes('第 2 页'));
  await page.getByRole('button',{name:'写作优化',exact:true}).click();await page.getByRole('button',{name:'文献阅读',exact:true}).click();
  await page.locator('.textLayer span').filter({hasText:/^These observations apply only/}).waitFor();
  assert.equal(await page.locator('#reader-page-number').inputValue(),'2');

  await page.locator('#reader-file').setInputFiles(path.join(qa,'fixtures/reading.docx'));
  const wordSentence=page.locator('.reader-word-host').getByText('The method improves prediction accuracy by 12% [1].',{exact:true});
  await wordSentence.waitFor();await drag(wordSentence);
  await page.locator('.reader-translation p[lang=zh-CN]').filter({hasText:'该方法'}).waitFor();
  assert((await page.locator('#reader-document-note').innerText()).includes('DOCX 排版预览'));
  await page.screenshot({path:path.join(out,'reader-docx.png')});
  assert(!JSON.stringify(calls).includes('UNSELECTED_DOCUMENT_CONTENT_MUST_STAY_LOCAL'));
  await page.locator('#reader-file').setInputFiles(path.join(qa,'fixtures/CJK-equation.pdf'));
  await page.locator('.textLayer span').filter({hasText:'反力'}).first().waitFor();
  assert((await page.locator('.textLayer').innerText()).includes('p'));
  await page.screenshot({path:path.join(out,'reader-cjk.png')});
  await page.locator('#reader-file').setInputFiles(path.join(qa,'fixtures/scanned.pdf'));
  await page.getByText('本页没有可选文字，可能为扫描页。',{exact:false}).waitFor();
  assert.equal(await page.locator('.textLayer span').count(),0);
  await page.locator('#reader-file').setInputFiles(path.join(qa,'fixtures/invalid.pdf'));
  await page.getByRole('heading',{name:'未能打开文献',exact:true}).waitFor();

  await page.locator('#reader-file').setInputFiles(path.join(qa,'fixtures/reading.txt'));
  await page.locator('.reader-text-original').waitFor();
  await settings('bad-rewrite');
  await page.locator('.reader-manual summary').click();
  await page.locator('#reader-manual').fill('The method improves prediction accuracy by 12% [1].');
  await page.getByRole('button',{name:'分析这段文字',exact:true}).click();
  await page.getByRole('tab',{name:'句式改写 2',exact:true}).click();
  assert.equal(await page.locator('.reader-rewrite .reader-protection.warn').count(),1);
  assert(await page.locator('.reader-rewrite').first().getByRole('button',{name:'复制改写'}).isDisabled());
  assert(!(await page.locator('.reader-rewrite').nth(1).getByRole('button',{name:'复制改写'}).isDisabled()));

  delay=700;await settings('reader-mock');
  await page.waitForTimeout(100);
  await page.getByRole('button',{name:'取消',exact:true}).click();
  await page.waitForTimeout(850);assert.equal(await page.locator('.reader-translation').count(),0);delay=0;
  await page.getByRole('button',{name:'分析选中文字',exact:true}).click();await page.locator('.reader-translation').waitFor();
  for(const width of [390,360]){await page.setViewportSize({width,height:844});await page.waitForTimeout(250);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));}
  await page.screenshot({path:path.join(out,'reader-mobile.png'),fullPage:true});
  const storage=await page.evaluate(async()=>({local:localStorage.length,session:sessionStorage.length,cookie:document.cookie,db:await indexedDB.databases()}));assert.deepEqual(storage,{local:0,session:0,cookie:'',db:[]});
  assert(!fs.existsSync(projectDir));
  assert(postBodies.every(item=>!item.url.endsWith('/documents')));
  await page.reload();await page.getByRole('button',{name:'文献阅读',exact:true}).click();
  assert.equal(await page.locator('#reader-filename').innerText(),'尚未打开文献');assert.equal(await page.locator('.reader-selected').count(),0);
  await page.getByRole('button',{name:'模型设置',exact:true}).click();assert.equal(await page.locator('#dialog input[name=api_key]').inputValue(),'');
  assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
  const token=await page.locator('meta[name=harness-token]').getAttribute('content');await page.request.post(url+'/api/shutdown',{headers:{'X-Harness-Token':token},data:{}});
  console.log('Passed PDF real mouse drag, selected-only translation/synonyms/rewrites, zoom/page and mode retention, DOCX selection, TXT, image-only/invalid PDF, numeric guards, cancellation, note download, mobile, no upload/storage, refresh clears file/key.');
 }catch(error){console.error('page errors:',errors);console.error('model calls:',calls.length);await page.screenshot({path:path.join(out,'failed.png'),fullPage:true});throw error;}
 finally{model.close();await browser.close();proc.kill();}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
