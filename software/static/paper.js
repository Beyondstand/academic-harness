"use strict";
window.PaperUI = (() => {
  const S = { root: null, ctx: null, settings: null, bytes: null, pdf: null, sourceId: null,
    sequence: 0, busy: false, progress: '', error: '', controller: null, projectId: null, tab: 'summary', auto: true };
  const esc = value => String(value ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
  const label = value => ({ passed:'通过', failed:'未通过', pending:'待核/未运行', 'text-located':'原文文字已定位', 'image-needs-review':'图像定位待核', unlocated:'待核定位', 'user-confirmed':'已由作者核对' }[value] || value);
  const fmt = value => value == null ? '—' : typeof value === 'number' ? Number(value.toPrecision(7)).toString() : String(value);
  const project = () => S.ctx?.getProject();
  const paper = () => project()?.paper;
  const api = (id, action, body, signal) => S.ctx.request(`/api/projects/${id}/paper/${action}`, body, { signal });
  function apply(p) { if (p.id === project()?.id) S.ctx.adopt(p); paint(); }
  function assertCurrent(sequence) { if (sequence !== S.sequence) throw new DOMException('已停止。','AbortError'); }
  function updateProgress(message) { S.progress = message; const node = S.root?.querySelector('#paper-progress-text'); if (node) node.textContent = message; }
  function links(p) {
    const base = `/api/projects/${p.id}/export/`;
    return `<div class="paper-downloads"><a class="button ghost" href="${base}paper-assessment">拆解 Word</a>${p.paper?.program ? `<a class="button primary" href="${base}paper-project">下载完整复现工程</a>` : ''}${p.paper?.result ? `<a class="button ghost" href="${base}paper-report">验证 Word</a>` : ''}</div>`;
  }
  function emptyMarkup() {
    return `<section class="paper-intro"><p class="eyebrow">PAPER TO REPRODUCIBLE RESEARCH</p><h1 id="scene-heading" tabindex="-1">先放入文献，<br>再开始你的研究。</h1><p>全文拆解、模型代码和验证结果，按步骤呈现。<br>不必先填写公式、参数或数据表。</p></section>
      <section class="paper-upload" id="paper-drop" role="group" aria-label="上传研究文献"><div class="paper-file-glyph" aria-hidden="true">≡</div><h2>拖入一篇文献</h2><p>PDF、Word、TXT 或 Markdown · 最多 25 MB</p><button type="button" class="button primary" data-paper="choose">选择文献文件</button><input type="file" id="paper-file" accept=".pdf,.docx,.txt,.md" hidden><span class="paper-upload-note">先读取全文。需要模型服务时，上传后再连接。</span></section>
      <div class="paper-entry-foot"><button type="button" class="paper-text-button" data-paper="demo">试用合成示例</button><span>示例使用明确标注的预置模型，计算会真实运行。</span></div>`;
  }
  function sourceMarkup(q) {
    const source = q.source;
    const imageCount = source.needs_ocr.length;
    return `<section class="paper-source-bar"><span class="paper-source-icon">▤</span><div><strong>${esc(source.name)}</strong><p>${source.page_count} ${esc(source.locator_kind)} · 全文 ${source.text_chars.toLocaleString()} 字符 · ${source.chunks.length} 个分段${imageCount ? ` · ${imageCount} 个位置需图像识别` : ''}</p></div><button class="button ghost tiny" type="button" data-paper="choose" ${S.busy?'disabled':''}>更换文献</button><input type="file" id="paper-file" accept=".pdf,.docx,.txt,.md" hidden></section>`;
  }
  function progressMarkup(q) {
    const stages = [!!q.source, q.status !== 'imported' && !!q.analysis && q.analysis.processed_chunks === q.analysis.total_chunks, !!q.program, !!q.result];
    return `<ol class="paper-stages" aria-label="文献复现进度">${['读取全文','拆解与定位','生成工程','运行与验收'].map((v,i)=>`<li class="${stages[i]?'done':''}"><span>${stages[i]?'✓':i+1}</span>${v}</li>`).join('')}</ol>
      <div class="paper-progress" role="status" aria-live="polite"><span class="${S.busy?'paper-spinner':''}" aria-hidden="true"></span><span id="paper-progress-text">${esc(S.progress || (q.result?'已取得实际运行结果，请核对证据和验收状态。':q.program?'工程已生成，可以运行并导出。':q.analysis?`已完成 ${q.analysis.processed_chunks}/${q.analysis.total_chunks} 个分段。`:'全文已读取，可以开始拆解。'))}</span>${S.busy?'<button type="button" class="paper-text-button" data-paper="cancel">停止</button>':''}</div>`;
  }
  function summaryMarkup(q) {
    if (!q.analysis) {
      const candidates = q.source.preview;
      return `<div class="paper-next"><h2>文献已准备好。</h2><p>将逐段整理公式、单位、初边界条件与原文数值，再按可用证据生成工程并运行。缺少的数据会保留为缺口。</p><button type="button" class="button primary" data-paper="start" ${S.busy?'disabled':''}>${S.settings?'开始全文拆解与复现':'连接模型并开始'}</button><p class="paper-muted">${S.settings?'使用本次会话的模型配置。':'完整文献会分段发送到你配置的模型服务；密钥只保留在本次内存中。'}</p><details><summary>查看本地提取候选</summary><p>${candidates.equations.length} 条公式候选、${candidates.parameters.length} 条参数候选、${candidates.figures.length} 条图表标题。候选未经语义核对，以下先展示前 20 条。</p>${candidates.equations.slice(0,20).map(r=>`<p class="paper-reference">第 ${r.page} ${esc(q.source.locator_kind)}：${esc(r.text)}</p>`).join('')}</details></div>`;
    }
    const a=q.analysis;
    return `<div class="paper-counts">${[['公式',a.equations.length],['参数',a.parameters.length],['原文锚点',a.anchors.length],['待补事项',a.gaps.length]].map(([k,v])=>`<div><strong>${v}</strong><span>${k}</span></div>`).join('')}</div>
      <section class="paper-section"><h2>${esc(a.title)}</h2>${a.summaries.slice(0,3).map(r=>`<p>${esc(r.text)}</p>`).join('')}${a.summaries.length>3?`<details><summary>查看其他 ${a.summaries.length-3} 个分段摘要</summary>${a.summaries.slice(3).map(r=>`<p><b>${esc(r.pages.join(', '))} ${esc(q.source.locator_kind)}</b> ${esc(r.text)}</p>`).join('')}</details>`:''}</section>
      <section class="paper-section"><h2>模型、公式与原文定位</h2>${a.equations.length?a.equations.map(r=>`<article class="paper-evidence"><p class="paper-equation">${esc(r.text)}</p><p>${esc(r.role)}</p>${reference(r.source,q)}</article>`).join(''):'<p>本次没有取得可定位的公式，不能凭空补造模型。</p>'}</section>
      <details class="paper-section"><summary>参数、条件与求解过程</summary><div class="paper-table-wrap"><table><thead><tr><th>参数</th><th>原文值</th><th>单位</th><th>定位</th></tr></thead><tbody>${a.parameters.map(r=>`<tr><td>${esc(r.name)}</td><td>${esc(r.value)}</td><td>${esc(r.unit)}</td><td>${reference(r.source,q)}</td></tr>`).join('')}</tbody></table></div>${a.conditions.concat(a.algorithm).map(r=>`<p>${esc(r.text)}</p>${reference(r.source,q)}`).join('')}</details>
      <section class="paper-section"><h2>可验证的改进与缺口</h2>${a.directions.map(r=>`<article class="paper-evidence"><strong>${esc(r.title)}</strong><p>${esc(r.mechanism)}</p><p>${esc(r.test)}</p></article>`).join('')}${a.gaps.length?`<ul class="paper-gaps">${a.gaps.map(r=>`<li>${esc(r)}</li>`).join('')}</ul>`:'<p>模型未列出额外缺口；仍需作者核对公式、数据及研究有效性。</p>'}</section>`;
  }
  function reference(r,q) { return `<div class="paper-reference"><button type="button" class="paper-text-button" data-paper-page="${r.page}">第 ${r.page} ${esc(q.source.locator_kind)} ${esc(r.locator)}</button><span class="paper-source-status">${esc(label(r.status))}</span>${r.quote?`<blockquote>${esc(r.quote)}</blockquote>`:''}</div>`; }
  function anchorsMarkup(q) {
    const anchors=q.analysis?.anchors||[];
    return `<section class="paper-section"><h2>原文工况与验收锚点</h2><p>参考值、工况、出处与逐项容差保留在一起。图像估读与未核对的来源不会自动标成通过。</p>${anchors.map(a=>`<article class="paper-evidence"><strong>${esc(a.label)}</strong><span class="paper-tag">${esc(a.role)} · ${esc(a.kind)} 级</span><p>工况 <code>${esc(JSON.stringify(a.inputs))}</code></p><p>参考输出 <code>${esc(JSON.stringify(a.expected))}</code> · 单位 ${esc(JSON.stringify(a.output_units||{}))}</p>${Object.entries(a.tolerances).map(([key,t])=>`<p>${esc(key)}：${t?`绝对容差 ${esc(fmt(t.absolute))}，相对 ${esc(fmt(t.relative))}<br><span class="paper-muted">${esc(t.basis)}</span>`:'容差待补充'}</p>`).join('')}${reference(a.source,q)}</article>`).join('')||'<p>尚无可用锚点；不能自动生成参考结果代替原文。</p>'}</section>`;
  }
  function resultsMarkup(q) {
    if (!q.result) return `<section class="paper-section"><h2>${q.program?'代码已生成，等待实际运行。':'先完成拆解与工程生成。'}</h2><p>Word 与项目会保留真实状态，不把生成代码当成运行通过。</p>${q.program?'<button type="button" class="button primary" data-paper="run">运行当前工程</button>':''}</section>`;
    const r=q.result;
    return `<section class="paper-section"><h2>实际运行与验收</h2><p>Python ${esc(r.runtime?.python)} · NumPy ${esc(r.runtime?.numpy)} · SciPy ${esc(r.runtime?.scipy)} · ${esc(fmt(r.elapsed_seconds))} 秒</p><div class="paper-checks">${r.checks.map(c=>`<article class="paper-check ${esc(c.status)}"><strong>${esc(c.name)}</strong><span>${esc(label(c.status))}</span><p>${esc(c.detail)}</p></article>`).join('')}</div><div class="paper-table-wrap"><table><thead><tr><th>锚点 / 输出</th><th>原文</th><th>计算</th><th>绝对误差</th><th>允许误差</th><th>状态</th></tr></thead><tbody>${r.rows.map(row=>`<tr><td>${esc(row.case_id)} / ${esc(row.output)}<br><small>${esc(row.unit||'未标注')}</small></td><td>${esc(fmt(row.expected))}</td><td>${esc(fmt(row.observed))}</td><td>${esc(fmt(row.absolute_error))}</td><td>${esc(fmt(row.allowed_error))}</td><td>${esc(label(row.status))}</td></tr>`).join('')}</tbody></table></div></section><section class="paper-section"><h2>改进对照与退化</h2>${Object.entries(r.metrics).map(([key,m])=>`<p>${esc(key)} 留出 RMSE：${esc(fmt(m.baseline_rmse))} → ${esc(fmt(m.revised_rmse))}</p>`).join('')||'<p>没有独立验证数据，本次不宣称改进准确度已获证明。</p>'}${r.rollbacks.length?`<p>关闭新机制后，${r.rollbacks.filter(v=>v.status==='passed').length}/${r.rollbacks.length} 个输出通过退化对照。</p>`:'<p>尚未定义可执行的关闭机制参数。</p>'}<p class="paper-muted">原文 SHA256：${esc(r.source_sha256)}<br>代码 SHA256：${esc(r.code_sha256)}</p></section>${links(project())}`;
  }
  function codeMarkup(q) { return q.program ? `<section class="paper-section"><h2>可复跑代码工程</h2><p>${esc(q.program.description)}</p><p class="paper-muted">Python 代码在隔离的浏览器环境运行，不能读取本机文件。${q.program.matlab_status==='not-generated'?'本次尚未生成 MATLAB 函数。':'MATLAB 工程可导出，尚未由工作台执行。'}</p><div class="paper-downloads"><button type="button" class="button primary" data-paper="run" ${S.busy?'disabled':''}>运行 Python 工程</button>${links(project())}</div><details><summary>查看 model.py</summary><pre class="paper-code">${esc(q.program.code)}</pre></details><details><summary>查看模型参数与复跑命令</summary><pre class="paper-code">${esc(JSON.stringify(q.program.default_parameters,null,2))}
python -m pip install -r requirements.txt
python run.py
python verify.py</pre></details>${q.program.notes.map(x=>`<p>${esc(x)}</p>`).join('')}</section>` : '<section class="paper-section"><p>完成全文拆解后，按原文和改进方向生成代码。尚无代码时不会显示运行结果。</p></section>'; }
  function reviewMarkup(q) {
    if (!q.analysis) return '';
    return `<details class="paper-section paper-review"><summary>核对与补充：改进方向、原文锚点及容差</summary><p>只有文献导入并拆解后才需要这些配置。保留原文定位，修改后将清除旧代码与验收结果。</p><form id="paper-review-form"><label>本次改进方向<textarea name="direction" rows="2">${esc(q.direction || [q.analysis.directions[0]?.title,q.analysis.directions[0]?.mechanism,q.analysis.directions[0]?.test].filter(Boolean).join('\n'))}</textarea></label><label>作者补充（缺少的公式、参数、条件或数据说明）<textarea name="user_notes" rows="3">${esc(q.user_notes||'')}</textarea></label><label>原文锚点（JSON，可补充缺少的工况/目标/逐项容差）<textarea name="anchors" rows="12" spellcheck="false" class="paper-code">${esc(JSON.stringify(q.analysis.anchors,null,2))}</textarea></label><label class="paper-checkbox"><input type="checkbox" name="confirm_sources">我已对照原文核对这些锚点、数据映射与容差</label><button class="button ghost" type="submit" ${S.busy?'disabled':''}>应用核对</button></form></details>`;
  }
  function sourcePreview(q) {
    return `<details class="paper-section" id="paper-source-details"><summary>核对全文摘录与页码</summary><div class="paper-source-controls"><label>原文定位<select id="paper-source-page">${q.source.pages.map(p=>`<option value="${p.page}">第 ${p.page} ${esc(q.source.locator_kind)}</option>`).join('')}</select></label><button class="button ghost tiny" type="button" data-paper="read-original">在文献阅读器打开</button></div><pre id="paper-source-text" class="paper-source-text">${esc(q.source.pages[0]?.text || '本页需要图像识别或 OCR。')}</pre></details>`;
  }
  function markup() {
    const q=paper();
    if (!q?.source) return emptyMarkup();
    return `<div class="paper-title-row"><div><p class="eyebrow">LITERATURE REPRODUCTION</p><h1 id="scene-heading" tabindex="-1">从原文，到可复跑工程。</h1></div><button class="paper-text-button" data-paper="connection" type="button" ${S.busy?'disabled':''}>${S.settings?'本次模型设置':'连接模型服务'}</button></div>${sourceMarkup(q)}${(q.source.warnings||[]).map(w=>`<p class="paper-muted">${esc(w)}</p>`).join('')}${progressMarkup(q)}${S.error?`<div class="paper-error" role="alert"><strong>当前步骤未完成</strong><p>${esc(S.error)}</p><button class="button ghost tiny" type="button" data-paper="start">从已完成处分段继续</button></div>`:''}
      ${q.analysis?`<nav class="paper-tabs" aria-label="文献处理结果">${[['summary','文献拆解'],['anchors','原文锚点'],['code','代码工程'],['results','运行结果']].map(([key,name])=>`<button type="button" data-paper-tab="${key}" aria-pressed="${S.tab===key}">${name}</button>`).join('')}</nav>`:''}
      ${S.tab==='anchors'?anchorsMarkup(q):S.tab==='code'?codeMarkup(q):S.tab==='results'?resultsMarkup(q):summaryMarkup(q)}
      ${q.analysis&&!S.busy?`<div class="paper-bottom-actions"><button type="button" class="button primary" data-paper="${q.analysis.processed_chunks<q.analysis.total_chunks?'start':'generate'}">${q.analysis.processed_chunks<q.analysis.total_chunks?'继续全文拆解':q.program?'按当前方向重新生成':'生成工程并运行'}</button>${links(project())}</div>`:''}${reviewMarkup(q)}${sourcePreview(q)}
      <p class="paper-muted paper-bottom-note">所有输入、代码和结果只在本次会话内存中保留。需要保留时，主动下载工程或报告。</p>`;
  }
  function paint() {
    if (!S.root?.isConnected) return;
    const open=[...S.root.querySelectorAll('details[open]')].map(n=>n.id).filter(Boolean);
    const page=S.root.querySelector('#paper-source-page')?.value;
    S.root.innerHTML=markup();
    for(const id of open) {const node=S.root.querySelector('#'+id);if(node)node.open=true;}
    if(page&&S.root.querySelector('#paper-source-page')) {S.root.querySelector('#paper-source-page').value=page;showPage(page);}
  }
  function showPage(page) { const q=paper();const node=S.root?.querySelector('#paper-source-text');if(node)node.textContent=q?.source.pages[Number(page)-1]?.text || '本位置需页面图像/OCR 核对。'; }
  async function sourceBytes() {
    const q=paper(); if(S.bytes&&S.sourceId===q.source.id)return S.bytes;
    const response=await fetch(`/api/projects/${project().id}/documents/${q.source.id}/download`);
    if(!response.ok)throw Error('原文已不在本次会话中。');
    S.bytes=await response.arrayBuffer();S.sourceId=q.source.id;return S.bytes;
  }
  async function pageImages(chunk,sequence) {
    if(!S.settings?.vision||!paper().source.name.toLowerCase().endsWith('.pdf'))return [];
    const wanted=chunk.pages.filter(n=>paper().source.pages[n-1].needs_image);
    if(!wanted.length)return [];
    if(!S.pdf) {
      const pdfjs=await import('/static/vendor/pdfjs/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc='/static/vendor/pdfjs/pdf.worker.mjs';
      S.pdf=await pdfjs.getDocument({data:new Uint8Array((await sourceBytes()).slice(0)),isEvalSupported:false,useSystemFonts:true,cMapUrl:'/static/vendor/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/static/vendor/pdfjs/standard_fonts/',wasmUrl:'/static/vendor/pdfjs/wasm/'}).promise;
    }
    const images=[];
    for(const n of wanted) {
      assertCurrent(sequence);
      const page=await S.pdf.getPage(n);const first=page.getViewport({scale:1});const vp=page.getViewport({scale:Math.min(1.7,1500/Math.max(first.width,first.height))});
      const canvas=document.createElement('canvas');canvas.width=Math.ceil(vp.width);canvas.height=Math.ceil(vp.height);
      await page.render({canvasContext:canvas.getContext('2d'),viewport:vp}).promise;
      const data=canvas.toDataURL('image/jpeg',0.82);canvas.width=canvas.height=0;
      if(data.length>3000000)throw Error('单页图像过大，请降低页面尺寸后重试。');
      images.push({page:n,data_url:data});
    }
    return images;
  }
  async function toBase64(file) {const bytes=new Uint8Array(await file.arrayBuffer());let result='';for(let i=0;i<bytes.length;i+=32768)result+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(result);}
  async function importFile(file,{demo=false}={}) {
    if(!file)return;
    await cancel(false);
    const sequence=++S.sequence;S.busy=true;S.error='';S.progress='正在读取完整文献…';paint();
    try {
      if(file.size>25*1024*1024)throw Error('文献不能超过 25 MB。');
      let p=project();
      S.projectId=p?.id;
      if(!p||p.kind==='demo'){
        p=await S.ctx.request('/api/projects',{kind:'custom',title:file.name.replace(/\.[^.]+$/,'').slice(0,100)});
        assertCurrent(sequence);S.ctx.adopt(p);
      }
      assertCurrent(sequence);S.projectId=p.id;
      const sourceData=await file.arrayBuffer();
      const value=await api(p.id,'import',{name:file.name,content_base64:await toBase64(file)});
      assertCurrent(sequence);S.bytes=sourceData;S.pdf?.destroy();S.pdf=null;S.sourceId=value.paper.source.id;S.tab='summary';apply(value);
      if(demo) {
        updateProgress('正在载入明确标注的合成示例模型…');
        const seeded=await api(p.id,'demo',{});assertCurrent(sequence);apply(seeded);
        await runGenerated(sequence,p.id);return;
      }
      S.busy=false;S.progress='全文已读取。下一步将整理原文证据并生成工程。';paint();
      if(S.settings&&S.auto)await start();
    } catch(error) {if(sequence===S.sequence&&error.name!=='AbortError'){S.error=error.message;S.ctx.notify(error.message,'error');} }
    finally {if(sequence===S.sequence){S.busy=false;paint();}}
  }
  async function runGenerated(sequence,id) {
    updateProgress('准备隔离运行环境…');
    const {job}=await api(id,'job',{});assertCurrent(sequence);
    const result=await PaperCompute.run(job,{progress:updateProgress});assertCurrent(sequence);
    const value=await api(id,'result',{ticket:job.ticket,code_sha256:job.code_sha256,result});assertCurrent(sequence);
    apply(value);S.tab='results';S.progress='已实际执行并完成逐锚点比较；未获证据的项保留待核。';paint();
  }
  async function generate({existingSequence=null,repairError=''}={}) {
    if(!S.settings&&!repairError){connection(()=>generate());return;}
    const sequence=existingSequence??++S.sequence;const id=project().id;
    if(existingSequence===null){S.busy=true;S.error='';paint();}
    try {
      updateProgress(repairError?'根据实际异常修复一次代码…':'正在按公式、参数、工况生成 Python 与 MATLAB 工程…');
      const p=await api(id,'generate',{...S.settings,direction:paper().direction||'',...(repairError?{repair_error:repairError}:{})},S.controller?.signal);
      assertCurrent(sequence);apply(p);
      try {await runGenerated(sequence,id);}
      catch(error) {
        if(error.name==='AbortError')throw error;
        if(!repairError) {await generate({existingSequence:sequence,repairError:error.message});return;}
        throw error;
      }
    } catch(error) {if(sequence===S.sequence&&error.name!=='AbortError'){S.error=error.message;api(id,'error',{message:error.message,generation:paper()?.generation}).catch(()=>{});} }
    finally {if(existingSequence===null&&sequence===S.sequence){S.busy=false;paint();}}
  }
  async function start() {
    if(S.busy)return;
    if(!S.settings){connection(()=>start());return;}
    const sequence=++S.sequence,id=project().id;S.projectId=id;S.busy=true;S.error='';S.controller=new AbortController();paint();
    try {
      const chunks=paper().source.chunks;
      for(const chunk of chunks) {
        assertCurrent(sequence);
        if(paper().parts[String(chunk.index)])continue;
        updateProgress(`正在读取全文分段 ${chunk.index+1}/${chunks.length}，定位 ${chunk.pages.join(', ')}…`);
        const images=await pageImages(chunk,sequence);assertCurrent(sequence);
        const p=await api(id,'chunk',{...S.settings,index:chunk.index,images},S.controller.signal);
        assertCurrent(sequence);apply(p);
      }
      await generate({existingSequence:sequence});
    } catch(error) {if(sequence===S.sequence&&error.name!=='AbortError'){S.error=error.message;}}
    finally {if(sequence===S.sequence){S.busy=false;S.controller=null;paint();}}
  }
  async function cancel(redraw=true) {
    S.sequence++;S.controller?.abort();S.controller=null;PaperCompute?.cancel();
    const id=S.projectId||project()?.id;
    if(S.busy&&id) {try{await api(id,'cancel',{});}catch{}}
    S.busy=false;S.progress='已停止；可从已完成的分段继续。';if(redraw)paint();
  }
  function connection(after=null) {
    if(S.busy)return;
    document.getElementById('paper-connection-dialog')?.remove();
    const modal=document.createElement('dialog');modal.className='dialog';modal.id='paper-connection-dialog';
    modal.setAttribute('aria-label','本次模型服务');
    modal.innerHTML=`<div class="dialog-inner"><div class="dialog-head"><h2>连接本次模型服务</h2><button class="icon-button" type="button" aria-label="关闭">×</button></div><p>文献将按页分段发送到以下服务。密钥仅保留在本次内存中，不写入项目或工程。</p><form class="form-stack"><label>服务地址<input name="endpoint" type="url" required placeholder="http://127.0.0.1:11434/v1" value="${esc(S.settings?.endpoint||'')}"></label><label>模型名称<input name="model" required placeholder="服务端实际可用的模型 ID" value="${esc(S.settings?.model||'')}"></label><label>API 密钥（按服务需要）<input name="api_key" type="password" autocomplete="off" placeholder="${S.settings?.api_key?'留空沿用本次密钥':'无需密钥的本地服务可留空'}"></label><label class="paper-checkbox"><input type="checkbox" name="vision" ${S.settings?.vision===false?'':'checked'}>对扫描页、公式和图表按需附页面图像（需图像模型）</label><label class="paper-checkbox"><input type="checkbox" name="auto" ${S.auto?'checked':''}>下次在本会话导入文献后，自动开始拆解与复现</label><button class="button primary" type="submit">${after?'开始处理文献':'保存本次连接'}</button></form></div>`;
    document.body.append(modal);modal.querySelector('button[aria-label="关闭"]').onclick=()=>{modal.close();modal.remove();};
    modal.addEventListener('cancel',()=>modal.remove());
    modal.querySelector('form').addEventListener('submit',event=>{
      event.preventDefault();const data=new FormData(event.target);const address=data.get('endpoint').trim();
      const previous=S.settings;S.settings={endpoint:address,model:data.get('model').trim(),api_key:data.get('api_key')||(previous?.endpoint===address?previous.api_key:'')||'',vision:data.has('vision')};
      S.auto=data.has('auto');event.target.reset();modal.close();modal.remove();paint();if(after)after();
    });modal.showModal();
  }
  async function clicked(event) {
    const tab=event.target.closest('[data-paper-tab]');if(tab){S.tab=tab.dataset.paperTab;paint();return;}
    const ref=event.target.closest('[data-paper-page]');if(ref){const box=S.root.querySelector('#paper-source-details');box.open=true;S.root.querySelector('#paper-source-page').value=ref.dataset.paperPage;showPage(ref.dataset.paperPage);box.scrollIntoView({behavior:'smooth',block:'center'});return;}
    const action=event.target.closest('[data-paper]')?.dataset.paper;if(!action)return;
    if(action==='choose')S.root.querySelector('#paper-file').click();
    if(action==='connection')connection();
    if(action==='cancel')await cancel();
    if(action==='start')await start();
    if(action==='generate')await generate();
    if(action==='run'&&!S.busy){const seq=++S.sequence;S.busy=true;S.error='';paint();try{await runGenerated(seq,project().id);}catch(e){if(e.name!=='AbortError')S.error=e.message;}finally{if(seq===S.sequence){S.busy=false;paint();}}}
    if(action==='demo'){try{const r=await fetch('/api/paper/example');if(!r.ok)throw Error('无法读取示例文献。');await importFile(new File([await r.arrayBuffer()],'paper-demo.pdf',{type:'application/pdf'}),{demo:true});}catch(e){S.ctx.notify(e.message,'error');}}
    if(action==='read-original'){try{const file=new File([await sourceBytes()],paper().source.name);S.ctx.openReader(file);}catch(e){S.ctx.notify(e.message,'error');}}
  }
  function mount(root,ctx) {
    if(S.projectId&&S.projectId!==ctx.getProject()?.id&&S.busy)cancel(false);
    S.root=root;S.ctx=ctx;
    root.classList.add('paper-workspace');paint();
    root.addEventListener('click',clicked);
    root.addEventListener('change',event=>{if(event.target.id==='paper-file')importFile(event.target.files[0]);if(event.target.id==='paper-source-page')showPage(event.target.value);});
    root.addEventListener('submit',async event=>{
      if(event.target.id!=='paper-review-form')return;event.preventDefault();
      try{const f=new FormData(event.target);const analysis={anchors:JSON.parse(f.get('anchors'))};apply(await api(project().id,'update',{analysis,direction:f.get('direction'),user_notes:f.get('user_notes'),confirm_sources:f.has('confirm_sources')}));S.ctx.notify('核对已应用；旧代码与结果已清除。');}
      catch(error){S.ctx.notify(error.message,'error');}
    });
    for(const type of ['dragover','dragleave','drop'])root.addEventListener(type,event=>{
      if(!event.dataTransfer||!Array.from(event.dataTransfer.types).includes('Files'))return;event.preventDefault();event.stopPropagation();
      const drop=root.querySelector('#paper-drop');drop?.classList.toggle('dragging',type==='dragover');if(type==='drop')importFile(event.dataTransfer.files[0]);
    });
  }
  function unmount(){S.root=null;}
  function clearSession(){S.sequence++;S.controller?.abort();PaperCompute?.cancel();S.pdf?.destroy();S.pdf=null;S.bytes=null;S.settings=null;S.sourceId=null;S.projectId=null;S.busy=false;S.progress='';S.error='';S.root=null;document.getElementById('paper-connection-dialog')?.remove();}
  return {mount,unmount,clearSession};
})();
