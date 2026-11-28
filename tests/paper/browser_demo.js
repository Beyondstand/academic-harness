const {chromium}=require('playwright');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
(async()=>{
 const base=process.argv[2]||'http://127.0.0.1:51296';
 const out=path.join(__dirname,'browser-demo');fs.mkdirSync(out,{recursive:true});
 const b=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const p=await b.newPage({viewport:{width:1440,height:1080}});const errors=[],outside=[];
 p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(!r.url().startsWith(base)&&!r.url().startsWith('blob:')&&!r.url().startsWith('data:'))outside.push(r.url())});
 try {
  await p.goto(base);await p.locator('#paper-drop').waitFor();
  assert.equal(await p.locator('input:not([type=file]):visible,textarea:visible,select:visible').count(),0);
  await p.screenshot({path:path.join(out,'upload-first.png')});
  await p.getByRole('button',{name:'试用合成示例',exact:true}).click();
  await p.locator('.paper-checks').waitFor({timeout:120000});
  await p.waitForFunction(()=>!document.querySelector('.paper-spinner'),{timeout:120000});
  const detail=await p.evaluate(async()=>{const a=await(await fetch('/api/projects')).json();const v=a.projects.find(x=>x.kind==='custom');return (await fetch('/api/projects/'+v.id)).json()});
  assert.equal(detail.paper.result.checks.length,4);assert(detail.paper.result.checks.every(c=>c.status==='passed'));
  assert.equal(Object.keys(detail.paper.result.parameters).length,2);
  assert(Math.abs(detail.paper.result.parameters.amplitude_scale-1.15)<1e-5);
  assert.equal(detail.paper.result.rows.length,13);
  assert.equal(await p.locator('textarea:visible').count(),0);
  fs.writeFileSync(path.join(out,'project-result.json'),JSON.stringify(detail,null,2));
  await p.screenshot({path:path.join(out,'verified-results.png')});
  const download=p.waitForEvent('download');await p.locator('a[href$="/paper-project"]').first().click();await(await download).saveAs(path.join(out,'project.zip'));
  await p.locator('[data-paper-tab="code"]').click();await p.locator('.paper-section details').first().locator('summary').click();
  assert((await p.locator('.paper-code').first().textContent()).includes('solve_ivp'));
  await p.screenshot({path:path.join(out,'generated-code.png')});
  for(const width of [390,360]) {
   await p.setViewportSize({width,height:850});
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow at '+width);
  }
  await p.setViewportSize({width:1440,height:1080});
  await p.locator('#paper-source-details summary').click();await p.locator('[data-paper="read-original"]').click();
  await p.locator('#reader-document canvas').first().waitFor({timeout:20000});
  await p.locator('[data-studio-mode="paper"]').click();await p.locator('[data-paper-tab="results"]').click();await p.locator('.paper-checks').waitFor();
  assert.equal(await p.locator('.paper-checks .passed').count(),4);
  assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
  assert.deepEqual(await p.evaluate(async()=>({local:localStorage.length,session:sessionStorage.length,cookies:document.cookie,db:await indexedDB.databases()})),{local:0,session:0,cookies:'',db:[]});
  await p.reload();await p.locator('#paper-drop').waitFor();
  assert.equal(await p.locator('input:not([type=file]):visible,textarea:visible').count(),0);
  console.log('Passed upload-first with zero initial fields, true ODE/two-parameter fit, 13 anchors/holdout/rollback, code/engineering download, single-upload reader handoff, mobile and memory-only reset.');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)});
