const {chromium}=require('playwright');
const path=require('node:path');const fs=require('node:fs');const assert=require('node:assert/strict');
(async()=>{
 const base=process.argv[2]||'http://127.0.0.1:51297';
 const out=path.join(__dirname,'browser-flow');fs.mkdirSync(out,{recursive:true});
 const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const p=await browser.newPage({viewport:{width:1440,height:1080}});const errors=[];p.on('pageerror',e=>errors.push(e.message));
 const current=()=>p.evaluate(async()=>{const a=await(await fetch('/api/projects')).json();const v=a.projects.find(x=>x.kind==='custom');return v?(await fetch('/api/projects/'+v.id)).json():null});
 try {
  await fetch('http://127.0.0.1:51298/reset');
  await p.goto(base);await p.locator('#paper-drop').waitFor();
  assert.equal(await p.locator('input:not([type=file]):visible,textarea:visible,select:visible').count(),0);
  await p.locator('#paper-file').setInputFiles(path.join(__dirname,'long-paper.pdf'));
  await p.locator('.paper-source-bar').waitFor();
  assert.equal(await p.locator('textarea:visible').count(),0);
  await p.locator('[data-paper="start"]').click();
  const dialog=p.locator('#paper-connection-dialog');await dialog.waitFor();
  await dialog.locator('[name=endpoint]').fill('http://127.0.0.1:51298/v1');
  await dialog.locator('[name=model]').fill('repair-fixture');await dialog.locator('[name=api_key]').fill('PRIVATE_SESSION_ONLY_KEY');
  await dialog.getByRole('button',{name:'开始处理文献',exact:true}).click();
  await p.locator('.paper-checks').waitFor({timeout:180000});await p.waitForFunction(()=>!document.querySelector('.paper-spinner'));
  const value=await current();
  assert.equal(value.paper.source.page_count,30);
  assert.equal(value.paper.analysis.processed_chunks,value.paper.source.chunks.length);
  assert(value.paper.analysis.equations.some(r=>r.source.page===25));
  assert(value.paper.analysis.anchors.every(r=>r.source.page===30));
  assert(value.paper.result.checks.every(r=>r.status==='passed'));
  assert(!JSON.stringify(value).includes('PRIVATE_SESSION_ONLY_KEY'));
  const stats=await(await fetch('http://127.0.0.1:51298/')).json();
  assert.deepEqual(stats.pages,Array.from({length:30},(_,i)=>i+1));assert.equal(stats.generations,2);
  fs.writeFileSync(path.join(out,'long-paper-result.json'),JSON.stringify(value,null,2));
  await p.screenshot({path:path.join(out,'full-paper-result.png')});
  const dl=p.waitForEvent('download');await p.locator('a[href$="/paper-project"]').first().click();await(await dl).saveAs(path.join(out,'project.zip'));
  const wd=p.waitForEvent('download');await p.locator('a[href$="/paper-report"]').first().click();await(await wd).saveAs(path.join(out,'validation.docx'));
  await p.locator('[data-paper-tab="summary"]').click();
  assert.equal(await p.locator('textarea:visible').count(),0);
  await p.locator('.paper-review summary').click();assert.equal(await p.locator('textarea:visible').count(),3);
  await p.locator('.paper-review summary').click();
  for(const width of [390,360]){await p.setViewportSize({width,height:850});assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow at '+width);}
  await p.setViewportSize({width:1440,height:1080});
  await p.locator('[data-paper="connection"]').click();await dialog.waitFor();await dialog.locator('[name=model]').fill('wrong-numeric');await dialog.getByRole('button',{name:'保存本次连接',exact:true}).click();
  await p.locator('[data-paper="generate"]').click();await p.waitForFunction(()=>!document.querySelector('.paper-spinner'),{timeout:120000});
  await p.locator('.paper-checks').waitFor();const wrong=await current();
  assert.equal(wrong.paper.result.checks[0].status,'failed');
  const endStats=await(await fetch('http://127.0.0.1:51298/')).json();assert.equal(endStats.generations-stats.generations,1,'Numerical mismatch must not trigger auto-tuning to pass');
  assert.deepEqual(errors,[]);
  assert.deepEqual(await p.evaluate(async()=>({local:localStorage.length,session:sessionStorage.length,cookie:document.cookie,db:await indexedDB.databases()})),{local:0,session:0,cookie:'',db:[]});
  await p.reload();await p.locator('#paper-drop').waitFor();assert.equal(await p.locator('input:not([type=file]):visible,textarea:visible').count(),0);
  console.log('Passed actual upload of 30-page PDF; every page sent in bounded chunks; late equations/anchors retained; model-contract fixture and one runtime repair; real ODE execution; Word/engineering downloads; hidden advanced fields; numerical failure preserved; privacy and responsive UI. Model quality itself was not tested.');
 }catch(e){await p.screenshot({path:path.join(out,'failure.png')});fs.writeFileSync(path.join(out,'failure.html'),await p.content());throw e;}
 finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
