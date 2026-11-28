const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
(async()=>{
 const base=process.argv[2]||'http://127.0.0.1:51297';
 const b=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const p=await b.newPage();let external=0,privateApi=0;
 const marker=path.join(__dirname,'host-marker.txt');fs.writeFileSync(marker,'ISOLATION_TEST_MARKER_NOT_AVAILABLE_TO_PYODIDE');
 try {
  await p.goto(base);await p.locator('#paper-drop').waitFor();
  await p.route('https://example.com/**',route=>{external++;route.abort()});
  await p.route('**/api/projects',route=>{privateApi++;route.abort()});
  const flags=await p.evaluate(async ({base,marker})=>{
    const code=`import js\ndef blocked(url):\n try:\n  r=js.XMLHttpRequest.new(); r.open('GET',url,False); r.send(); return 0.0\n except Exception: return 1.0\ndef baseline(x):\n try:\n  open(${JSON.stringify(marker)}).read(); host=0.0\n except Exception: host=1.0\n try:\n  js.indexedDB.open('forbidden-storage'); storage=0.0\n except Exception: storage=1.0\n return {'network_blocked':blocked('https://example.com/no-data'),'api_blocked':blocked('${base}/api/projects'),'host_file_unavailable':host,'storage_blocked':storage}\ndef revised(x,p):\n return {'ok':1.0}\n`;
    return (await PaperCompute.run({code,cases:[{id:'probe',inputs:{x:1}}],default_parameters:{},rollback_parameters:null,training:[]})).predictions[0].baseline;
  },{base,marker:marker.replace(/\\/g,'/')});
  assert.deepEqual(flags,{network_blocked:1,api_blocked:1,host_file_unavailable:1,storage_blocked:1});
  assert.equal(external,0);assert.equal(privateApi,0);
  const timed=await p.evaluate(async()=>{
   let beats=0;const pulse=setInterval(()=>beats++,30);
   try {await PaperCompute.run({code:'while True:\n pass',cases:[],training:[],default_parameters:{}},{timeout:7000});return {bad:true};}
   catch(error){return {message:error.message,beats,frames:document.querySelectorAll('iframe').length};}
   finally {clearInterval(pulse);}
  });
  assert(timed.message.includes('时限'));assert(timed.beats>30);assert.equal(timed.frames,0);
  const canceled=await p.evaluate(async()=>{
   const promise=PaperCompute.run({code:'while True:\n pass',cases:[],training:[],default_parameters:{}},{timeout:30000,progress:message=>{if(message.includes('实际执行'))setTimeout(()=>PaperCompute.cancel(),150)}});
   try{await promise;return 'unexpected';}catch(e){return e.name;}
  });assert.equal(canceled,'AbortError');
  assert.equal(await p.locator('iframe').count(),0);
  console.log('Passed opaque worker isolation: external and private API requests blocked before network, no host filesystem, live UI heartbeat, timeout and cancellation terminate the computation.');
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exit(1)});
