"use strict";

window.ReaderUI = (() => {
  const R = { file: null, type: "", pdf: null, loading: null, page: 1, pages: 1, zoom: 1,
    selection: "", location: "", result: null, tab: "translation", terms: "", settings: null, auto: true,
    root: null, shadow: null, pageTask: null, textTask: null, renderEpoch: 0, analyzeEpoch: 0,
    controller: null, selecting: false, timer: null, resize: null, size: 0, fileError: "", analyzing: false,
    ready: false, find: ReaderTools.createSearch(), split: .61, dragPointer: null, dragHandle: null };
  let pdfModule;
  const scriptPromises = new Map();
  const $ = selector => R.root?.querySelector(selector);
  const html = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function page() {
    return `<section class="reader-workspace" id="reader-workspace">
      <div class="reader-heading"><div><p class="eyebrow">READ · UNDERSTAND · REPHRASE</p><h1 id="scene-heading" tabindex="-1">文献阅读</h1><p>左侧阅读原文，划选一段，右侧理解与改写。</p></div>
        <div class="reader-heading-actions"><button class="button" type="button" data-reader-action="settings">模型设置</button><label class="button primary reader-upload">打开文献<input id="reader-file" type="file" accept=".pdf,.docx,.txt,.md" hidden></label></div></div>
      <div class="reader-grid"><section class="reader-paper-panel" id="reader-original-panel" aria-label="原版文献">
        <div class="reader-paper-bar"><div class="reader-file-name"><span class="reader-file-icon" aria-hidden="true">▤</span><div><strong id="reader-filename">尚未打开文献</strong><span id="reader-filemeta">PDF · DOCX · TXT · Markdown</span></div></div><div class="reader-paper-actions"><button class="button tiny ghost" type="button" data-reader-action="find-toggle" id="reader-find-toggle" aria-expanded="false" aria-controls="reader-find" hidden>全文搜索</button><button class="button tiny ghost" type="button" data-reader-action="close-file" id="reader-close" hidden>关闭文献</button></div></div>
        <section class="reader-find" id="reader-find" aria-label="原文全文搜索" hidden><form data-reader-find autocomplete="off"><div class="reader-find-input"><input type="search" id="reader-query" maxlength="200" placeholder="查找原文中的词语或句子" aria-label="全文搜索关键词" value="${html(R.find.query)}"><button class="button tiny" type="submit" id="reader-find-submit">查找</button><button class="button tiny ghost" type="button" data-reader-action="find-close" aria-label="收起全文搜索">收起</button></div><div class="reader-find-options"><label><input type="checkbox" id="reader-find-case" ${R.find.caseSensitive ? "checked" : ""}>区分大小写</label><label><input type="checkbox" id="reader-find-word" ${R.find.wholeWord ? "checked" : ""}>英文全词</label><button type="button" data-reader-action="find-stop" id="reader-find-stop" hidden>停止搜索</button></div></form><div class="reader-find-status"><span id="reader-find-status" role="status" aria-live="polite"></span><div><button class="button tiny" type="button" data-reader-action="find-prev" id="reader-find-prev" disabled>上一处</button><button class="button tiny" type="button" data-reader-action="find-next" id="reader-find-next" disabled>下一处</button></div></div><details class="reader-find-results" id="reader-find-results" hidden><summary id="reader-find-summary">匹配位置</summary><div id="reader-find-list"></div></details></section>
        <div class="reader-page-tools" id="reader-page-tools" hidden><button type="button" class="button tiny" data-reader-action="prev" aria-label="上一页">上一页</button><label>页码 <input id="reader-page-number" type="number" min="1" value="1" aria-label="文献页码"></label><span id="reader-page-count"></span><button type="button" class="button tiny" data-reader-action="next" aria-label="下一页">下一页</button><select id="reader-zoom" aria-label="文献缩放"><option value="0.8">适宽 80%</option><option value="1" selected>适合宽度</option><option value="1.25">适宽 125%</option><option value="1.5">适宽 150%</option><option value="2">适宽 200%</option></select></div>
        <div class="reader-document" id="reader-document" tabindex="0" aria-label="原文阅读区域"></div>
        <p id="reader-document-note" class="reader-document-note">文献在浏览器内存中打开。仅选中文字会在分析时发送到模型。</p>
      </section><div class="reader-splitter" id="reader-splitter" role="separator" aria-label="调整原文与译文宽度" aria-orientation="vertical" aria-valuemin="32" aria-valuemax="76" aria-valuenow="61" aria-controls="reader-original-panel reader-analysis-panel" tabindex="0" title="拖动调整左右宽度；双击或按 Home 恢复默认"></div><aside class="reader-analysis-panel" id="reader-analysis-panel" aria-label="选文翻译与改写">
        <div class="reader-analysis-head"><div><span class="reader-analysis-kicker">阅读助手</span><h2>选中，即可理解</h2></div><label class="reader-auto"><input type="checkbox" id="reader-auto" checked>划选后自动分析</label></div>
        <div class="reader-connection" id="reader-connection"></div>
        <div class="reader-analysis-content" id="reader-analysis-content"></div>
      </aside></div></section>`;
  }

  function idleDocument() {
    $("#reader-document").innerHTML = `<div class="reader-empty"><div class="reader-empty-icon" aria-hidden="true">▤</div><h2>把文献放在这里</h2><p>保留 PDF 的图表、公式和页面排版。<br>用鼠标拖动，选中想理解的文字。</p><label class="button primary reader-upload">选择文献文件<input type="file" data-reader-upload accept=".pdf,.docx,.txt,.md" hidden></label><button class="button ghost" type="button" data-reader-action="example">打开合成示例 PDF</button><small>也可以将文件拖到这里 · 每份最多 25 MB</small></div>`;
  }

  function updateHeader() {
    if (!R.root) return;
    $("#reader-filename").textContent = R.file?.name || "尚未打开文献";
    $("#reader-filemeta").textContent = R.file ? `${R.type.toUpperCase()} · ${(R.file.size / 1048576).toFixed(1)} MB · 本次会话` : "PDF · DOCX · TXT · Markdown";
    $("#reader-close").hidden = !R.file;
    $("#reader-find-toggle").hidden = !R.file;
    $("#reader-find-toggle").setAttribute("aria-expanded", String(R.find.open));
    $("#reader-find").hidden = !R.file || !R.find.open;
    $("#reader-find-submit").disabled = !R.ready;
    $("#reader-find-case").checked = R.find.caseSensitive;
    $("#reader-find-word").checked = R.find.wholeWord;
    $("#reader-page-tools").hidden = R.type !== "pdf" || !R.pdf;
    $("#reader-page-number").value = R.page;
    $("#reader-page-number").max = R.pages;
    $("#reader-page-count").textContent = `/ ${R.pages}`;
    $("#reader-zoom").value = String(R.zoom);
    $("[data-reader-action=prev]").disabled = R.page <= 1;
    $("[data-reader-action=next]").disabled = R.page >= R.pages;
    $("#reader-auto").checked = R.auto;
    $("#reader-connection").innerHTML = R.settings
      ? `<span>已连接 <strong>${html(R.settings.model)}</strong> · 仅发送选文</span><button type="button" data-reader-action="settings">修改</button>`
      : `<span>配置模型服务后，划选即可分析。</span><button type="button" data-reader-action="settings">配置模型</button>`;
    updateFindStatus();
  }

  function resultContent() {
    const body = $("#reader-analysis-content");
    if (!body) return;
    const selection = R.selection ? `<section class="reader-selected"><div><span>选中文字</span><small>${html(R.location)} · ${R.selection.length} 字符</small></div><blockquote>${html(R.selection)}</blockquote></section>` : "";
    const manual = `<details class="reader-manual"><summary>粘贴或修正选中文字</summary><label for="reader-manual">原文片段</label><textarea id="reader-manual" maxlength="6000" rows="4" placeholder="扫描型 PDF 请先 OCR，或在此粘贴原文。">${html(R.selection)}</textarea><button class="button" type="button" data-reader-action="manual">分析这段文字</button></details>
      <details class="reader-protected"><summary>需要保留的专业术语</summary><label for="reader-terms">每行一项，仅约束句式改写</label><textarea id="reader-terms" rows="3" maxlength="3000" placeholder="例如：finite element method">${html(R.terms)}</textarea></details>`;
    if (!R.selection) {
      body.innerHTML = `<div class="reader-empty-analysis"><span aria-hidden="true">Aa</span><h3>从一句话开始</h3><p>在左侧拖动选中文字，查看对应的中文翻译、语境同义词与不同句式。</p><div class="reader-result-preview"><span>中文翻译</span><span>词语同义词</span><span>句式改写</span></div></div>${manual}`;
      return;
    }
    if (R.analyzing) { body.innerHTML = selection + `<div class="reader-wait" role="status"><i></i><strong>正在分析选中的文字…</strong><p>可以继续阅读，新的划选会替换本次结果。</p><button class="button tiny" type="button" data-reader-action="cancel">取消</button></div>`; return; }
    if (!R.result) { body.innerHTML = selection + `<div class="reader-start"><p>${R.settings ? "选文已就绪，点击分析查看结果。" : "先配置模型服务，后续划选会自动分析。"}</p><button class="button primary" type="button" data-reader-action="analyze">${R.settings ? "分析选中文字" : "配置模型并分析"}</button></div>${manual}`; return; }
    const result = R.result;
    const tabs = [["translation", "中文翻译"], ["vocabulary", `词语同义词 ${result.vocabulary.length}`], ["rewrites", `句式改写 ${result.rewrites.length}`]];
    let content;
    if (R.tab === "vocabulary") {
      content = result.vocabulary.map((word, i) => `<section class="reader-vocabulary"><div><h3>${html(word.word)}</h3><span>${html(word.pos)}</span></div><p>${html(word.meaning_zh)}</p>${word.synonyms.length ? word.synonyms.map((synonym, j) => `<div class="reader-synonym"><button type="button" data-reader-action="copy-synonym" data-word="${i}" data-synonym="${j}" title="复制近义表达">${html(synonym.text)}</button><p>${html(synonym.nuance_zh)}</p></div>`).join("") : '<p class="reader-keep-term">保持原词，避免误换专业概念。</p>'}</section>`).join("") || '<p class="notice">此选文没有适合替换的词语。</p>';
    } else if (R.tab === "rewrites") {
      content = result.rewrites.map((item, index) => `<section class="reader-rewrite"><div class="reader-result-title"><h3>${html(item.structure_zh)}</h3><button class="button tiny ghost" type="button" data-reader-action="copy-rewrite" data-index="${index}" ${item.validation.passed ? "" : "disabled"}>复制改写</button></div><p class="reader-rewrite-text">${html(item.text)}</p><p class="reader-rewrite-explanation">${html(item.explanation_zh)}</p>${protection(item.validation)}</section>`).join("");
    } else {
      content = `<section class="reader-translation"><div class="reader-result-title"><h3>中文翻译</h3><button class="button tiny ghost" type="button" data-reader-action="copy-translation" ${result.translation_validation.passed ? "" : "disabled"}>复制翻译</button></div><p lang="zh-CN">${html(result.translation_zh)}</p>${protection(result.translation_validation)}</section>${result.notes.length ? `<div class="reader-notes">${result.notes.map(note => `<p>${html(note)}</p>`).join("")}</div>` : ""}`;
    }
    body.innerHTML = selection + `<div class="reader-result-tabs" role="tablist" aria-label="阅读分析结果">${tabs.map(([id, label]) => `<button type="button" role="tab" id="reader-tab-${id}" aria-selected="${R.tab === id}" aria-controls="reader-result" tabindex="${R.tab === id ? 0 : -1}" data-reader-action="tab" data-tab="${id}">${label}</button>`).join("")}</div><div id="reader-result" role="tabpanel" aria-labelledby="reader-tab-${R.tab}">${content}</div><p class="reader-result-note">${html(result.note)}</p><div class="reader-result-actions"><button class="button tiny" type="button" data-reader-action="analyze">重新分析</button><button class="button tiny" type="button" data-reader-action="export">导出阅读笔记</button></div>${manual}`;
  }

  function protection(validation) {
    if (validation.passed) return `<p class="reader-protection ok">显式保护项已核对，语义仍请复核。</p>`;
    return `<p class="reader-protection warn">需核对：${html(validation.checks.filter(c => !c.passed).map(c => c.name).join("、"))}。请对照原文，暂不提供复制。</p>`;
  }

  async function pdfLibrary() {
    if (!pdfModule) pdfModule = import("/static/vendor/pdfjs/pdf.mjs").then(lib => { lib.GlobalWorkerOptions.workerSrc = "/static/vendor/pdfjs/pdf.worker.mjs"; return lib; });
    return pdfModule;
  }

  function loadScript(src) {
    if (!scriptPromises.has(src)) scriptPromises.set(src, new Promise((resolve, reject) => {
      const script = document.createElement("script"); script.src = src;
      script.onload = resolve; script.onerror = () => { scriptPromises.delete(src); script.remove(); reject(new Error("本地阅读组件未能加载，请重新打开软件。")); };
      document.head.append(script);
    }));
    return scriptPromises.get(src);
  }

  async function openFile(file) {
    if (!file || !R.root) return;
    const type = file.name.split(".").pop().toLowerCase();
    if (!["pdf", "docx", "txt", "md"].includes(type)) return notify("请使用 PDF、DOCX、TXT 或 Markdown 文献。", "error");
    if (file.size > 25 * 1048576 || !file.size) return notify("请选择非空且不超过 25 MB 的文献文件。", "error");
    closeFile(); R.file = file; R.type = type; R.fileError = ""; R.find.open = true;
    updateHeader(); resultContent();
    await showFile();
  }

  async function showFile() {
    if (!R.file || !R.root) return;
    R.ready = false; updateHeader();
    const file = R.file, epoch = ++R.renderEpoch;
    const target = $("#reader-document");
    target.innerHTML = '<div class="reader-loading" role="status">正在打开原文…</div>';
    try {
      if (R.type === "pdf") {
        if (!R.pdf) {
          const library = await pdfLibrary();
          if (epoch !== R.renderEpoch) return;
          const data = await file.arrayBuffer();
          if (epoch !== R.renderEpoch) return;
          const task = R.loading = library.getDocument({ data, cMapUrl: "/static/vendor/pdfjs/cmaps/", cMapPacked: true,
            standardFontDataUrl: "/static/vendor/pdfjs/standard_fonts/", wasmUrl: "/static/vendor/pdfjs/wasm/",
            isEvalSupported: false, enableXfa: false, maxImageSize: 16000000 });
          const pdf = await task.promise;
          if (epoch !== R.renderEpoch) { await task.destroy(); return; }
          R.pdf = pdf; R.pages = pdf.numPages;
        }
        await renderPdf(epoch);
      } else if (R.type === "docx") {
        await loadScript("/static/vendor/jszip.min.js");
        await loadScript("/static/vendor/docx-preview.min.js");
        if (epoch !== R.renderEpoch) return;
        target.replaceChildren();
        const host = document.createElement("div"); host.className = "reader-word-host"; target.append(host);
        const shadow = R.shadow = host.attachShadow({ mode: "open" });
        const styles = document.createElement("div"), body = document.createElement("div");
        shadow.append(styles, body);
        await docx.renderAsync(await file.arrayBuffer(), body, styles, { className: "reader-word", inWrapper: true,
          useBase64URL: true, ignoreWidth: false, ignoreHeight: false, breakPages: true,
          renderAltChunks: false, renderComments: false, renderChanges: false, experimental: false });
        if (epoch !== R.renderEpoch) return;
        const fix = document.createElement("style");
        fix.textContent = ".reader-word-wrapper{padding:20px!important;background:transparent!important;min-width:fit-content}.reader-word{box-shadow:0 2px 10px #132c4d14!important}::selection{background:#b9d2ff}a{pointer-events:none}";
        shadow.append(fix);
        $("#reader-document-note").textContent = "DOCX 排版预览；复杂公式、浮动图表和分页可能与 Word 有差异。精确版式请导出为 PDF 后阅读。";
      } else {
        const text = await file.text();
        if (epoch !== R.renderEpoch) return;
        if (text.length > 1000000) throw new Error("文字文献过长，请拆分后打开。");
        target.innerHTML = `<article class="reader-text-original">${html(text)}</article>`;
        $("#reader-document-note").textContent = "显示文件原始文字，保留换行。Markdown 按原始文本显示。";
      }
      R.ready = true;
      updateHeader();
      if (R.find.query && !R.find.searchedQuery) runFind();
      else paintFindMarks(false);
    } catch (error) {
      if (epoch !== R.renderEpoch) return;
      R.fileError = error.name === "PasswordException" ? "文献已加密，请先用原软件解除密码后再打开。" : "文献无法打开，请检查文件是否完整或改用 PDF。";
      R.ready = false; updateHeader();
      target.innerHTML = `<div class="reader-empty"><h2>未能打开文献</h2><p>${html(R.fileError)}</p><label class="button reader-upload">选择其他文件<input type="file" data-reader-upload accept=".pdf,.docx,.txt,.md" hidden></label></div>`;
      notify(R.fileError, "error");
    }
  }

  async function renderPdf(epoch = ++R.renderEpoch) {
    if (!R.pdf || !R.root) return;
    R.pageTask?.cancel(); R.textTask?.cancel();
    const number = R.page;
    const page = await R.pdf.getPage(number);
    if (epoch !== R.renderEpoch || !R.root) return;
    const target = $("#reader-document"), base = page.getViewport({ scale: 1 });
    const available = Math.max(250, target.clientWidth - 40);
    const scale = available / base.width * R.zoom;
    const viewport = page.getViewport({ scale });
    if (viewport.width > 10000 || viewport.height > 20000 || !Number.isFinite(viewport.height)) throw new Error("页面尺寸超出当前阅读范围。");
    const paper = document.createElement("div"); paper.className = "reader-pdf-page";
    paper.dataset.page = String(number); paper.dataset.ready = "false";
    paper.style.width = `${viewport.width}px`; paper.style.height = `${viewport.height}px`;
    paper.style.setProperty("--total-scale-factor", String(viewport.scale * viewport.userUnit));
    paper.style.setProperty("--scale-round-x", "1px"); paper.style.setProperty("--scale-round-y", "1px");
    const canvas = document.createElement("canvas"); canvas.setAttribute("aria-label", `原版文献第 ${R.page} 页`);
    const output = Math.min(devicePixelRatio || 1, 2, Math.sqrt(12000000 / (viewport.width * viewport.height)));
    canvas.width = Math.floor(viewport.width * output); canvas.height = Math.floor(viewport.height * output);
    canvas.style.width = `${viewport.width}px`; canvas.style.height = `${viewport.height}px`;
    const layer = document.createElement("div"); layer.className = "textLayer";
    paper.append(canvas, layer); target.replaceChildren(paper);
    R.pageTask = page.render({ canvasContext: canvas.getContext("2d"), viewport, transform: [output, 0, 0, output, 0, 0] });
    const text = await page.getTextContent();
    if (epoch !== R.renderEpoch) return;
    ReaderTools.cacheText(R.find, number, ReaderTools.pdfText(text.items));
    const library = await pdfLibrary();
    R.textTask = new library.TextLayer({ textContentSource: text, container: layer, viewport });
    await Promise.all([R.pageTask.promise, R.textTask.render()]);
    if (epoch !== R.renderEpoch) return;
    paper.dataset.ready = "true";
    R.ready = true;
    $("#reader-document-note").textContent = text.items.some(item => item.str?.trim())
      ? "PDF 原版排版 · 拖动选中文字即可分析。公式、跨栏文字请对照原文核对选取范围。"
      : "本页没有可选文字，可能为扫描页。请先 OCR，或在右侧粘贴原文片段。";
    updateHeader();
    paintFindMarks(false);
    if (R.find.query && !R.find.searchedQuery && !R.find.busy) runFind();
  }

  function clearFindMarks() { $("#reader-document .reader-find-layer")?.remove(); }

  function cancelFind() {
    const search = R.find;
    ++search.epoch; ++search.navEpoch;
    if (search.busy) search.stopped = true;
    search.busy = false; clearTimeout(R.findTimer);
  }

  function updateFindStatus() {
    if (!R.root) return;
    const search = R.find, status = $("#reader-find-status");
    let message = "Ctrl+F 查找本篇原文，不调用模型。";
    if (search.error) message = search.error;
    else if (search.busy) message = `正在搜索 ${search.processed}/${search.total} 页，找到 ${search.count} 处…`;
    else if (search.stopped) message = `已停止：已搜索 ${search.processed}/${search.total} 页，找到 ${search.count} 处。`;
    else if (search.complete && !search.count) message = search.emptyPages === search.total
      ? "没有可搜索文字；扫描页需先 OCR。" : "没有找到匹配文字。";
    else if (search.count) message = `${search.current + 1}/${search.matches.length} 处${search.count > search.matches.length ? `（共 ${search.count} 处，仅定位前 ${search.matches.length} 处）` : ""}`;
    else if (search.query) message = "正在准备查找…";
    status.textContent = message;
    $("#reader-find-stop").hidden = !search.busy;
    $("#reader-find-prev").disabled = $("#reader-find-next").disabled = !search.matches.length;
    $("#reader-find-results").hidden = !search.matches.length;
    $("#reader-find-summary").textContent = `匹配位置 · ${search.count} 处`;
    const first = search.matches.length > 200 ? Math.max(0, Math.min(search.current - 40, search.matches.length - 200)) : 0;
    const focused = document.activeElement?.dataset.readerAction === "find-result" ? document.activeElement.dataset.index : null;
    $("#reader-find-list").innerHTML = search.matches.slice(first, first + 200).map((match, offset) => {
      const index = first + offset;
      return `<button type="button" data-reader-action="find-result" data-index="${index}" ${index === search.current ? 'aria-current="true"' : ""}><span>${index + 1} · ${match.page ? `第 ${match.page} 页` : "原文"}</span><small>${html(match.before)}<mark>${html(match.text)}</mark>${html(match.after)}</small></button>`;
    }).join("");
    if (focused !== null) $(`[data-reader-action=find-result][data-index="${focused}"]`)?.focus({ preventScroll: true });
  }

  function domText() {
    const root = R.type === "pdf" ? $(".textLayer") : R.type === "docx" ? R.shadow : $(".reader-text-original");
    if (!root) return { text: "", nodes: [] };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        return node.nodeType === 1 && node.matches("style,script,noscript,[hidden],.reader-find-layer")
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    const parts = [], nodes = [];
    let node, length = 0;
    while ((node = walker.nextNode())) {
      if (node.nodeType === 1) {
        if (/^(BR|P|H[1-6]|DIV|SECTION|LI|TR|TD|TH)$/.test(node.tagName)) { parts.push("\n"); length++; }
      } else if (node.data) {
        nodes.push({ node, start: length, end: length + node.data.length });
        parts.push(node.data); length += node.data.length;
      }
    }
    return { text: parts.join(""), nodes };
  }

  async function runFind() {
    cancelFind(); clearFindMarks();
    const search = R.find, file = R.file, pdf = R.pdf;
    search.query = ($("#reader-query")?.value ?? search.query).trim();
    Object.assign(search, { matches: [], count: 0, current: -1, processed: 0, total: pdf ? R.pages : 1,
      complete: false, stopped: false, error: "", emptyPages: 0, searchedQuery: "" });
    if (!search.query) { updateFindStatus(); return; }
    if (!R.ready || !file) { search.error = "文献仍在打开，请稍后查找。"; updateFindStatus(); return; }
    const epoch = search.epoch, options = { caseSensitive: search.caseSensitive, wholeWord: search.wholeWord };
    const valid = () => R.find === search && search.epoch === epoch && R.file === file;
    search.busy = true; search.searchedQuery = search.query; updateFindStatus();
    try {
      for (let number = 1; number <= search.total; number++) {
        if (!valid()) return;
        let text;
        if (pdf) {
          text = search.cache.get(number);
          if (text === undefined) {
            const page = await pdf.getPage(number), content = await page.getTextContent();
            if (!valid()) return;
            text = ReaderTools.pdfText(content.items); ReaderTools.cacheText(search, number, text);
          }
        } else text = domText().text;
        if (!text.trim()) search.emptyPages++;
        const found = ReaderTools.findMatches(text, search.query, options, Math.max(0, 2000 - search.matches.length));
        search.count += found.count;
        search.matches.push(...found.matches.map(match => ({ ...match, page: pdf ? number : null })));
        search.processed = number;
        if (search.current < 0 && search.matches.length) search.current = 0;
        updateFindStatus();
        if (number % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      }
      if (!valid()) return;
      search.busy = false; search.complete = true; updateFindStatus();
      if (search.matches.length && R.root) await goFind(0);
    } catch {
      if (!valid()) return;
      search.busy = false; search.error = "搜索未能完成，已保留找到的位置。请重新查找或重新打开文献。";
      updateFindStatus();
    }
  }

  async function goFind(index) {
    const search = R.find;
    if (!search.matches.length) return;
    const serial = ++search.navEpoch;
    search.current = (index + search.matches.length) % search.matches.length;
    const match = search.matches[search.current]; updateFindStatus();
    if (match.page && (R.page !== match.page || !$(".reader-pdf-page[data-ready=true]") || Number($(".reader-pdf-page")?.dataset.page) !== match.page))
      await changePage(match.page, true);
    if (R.find === search && serial === search.navEpoch && R.root) paintFindMarks(true);
  }

  function paintFindMarks(scroll = false) {
    clearFindMarks();
    if (!R.root || !R.find.open || !R.find.matches.length || !R.find.searchedQuery) return;
    const search = R.find, target = $("#reader-document"), snapshot = domText();
    const active = search.matches[search.current];
    const ordinal = active && (!active.page || active.page === R.page) ? active.ordinal : -1;
    const found = ReaderTools.findMatches(snapshot.text, search.searchedQuery, search, Math.max(500, ordinal + 1)).matches;
    if (!snapshot.nodes.length || !found.length) return;
    const overlay = document.createElement("div"); overlay.className = "reader-find-layer"; overlay.setAttribute("aria-hidden", "true");
    const container = target.getBoundingClientRect();
    let activeRect;
    function nodeAt(offset, end) {
      let low = 0, high = snapshot.nodes.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (snapshot.nodes[middle].end < offset || (!end && snapshot.nodes[middle].end === offset)) low = middle + 1;
        else high = middle;
      }
      const value = snapshot.nodes[Math.min(low, snapshot.nodes.length - 1)];
      return { node: value.node, offset: Math.max(0, Math.min(value.node.length, offset - value.start)) };
    }
    for (const match of found) {
      const begin = nodeAt(match.start, false), end = nodeAt(match.end, true), range = document.createRange();
      range.setStart(begin.node, begin.offset); range.setEnd(end.node, end.offset);
      const distinct = new Set();
      for (const rect of range.getClientRects()) {
        if (rect.width < 1 || rect.height < 1) continue;
        const key = [rect.x, rect.y, rect.width, rect.height].map(value => Math.round(value)).join(":");
        if (distinct.has(key)) continue; distinct.add(key);
        const mark = document.createElement("span"); mark.className = "reader-find-mark" + (match.ordinal === ordinal ? " current" : "");
        const left = rect.left - container.left + target.scrollLeft, top = rect.top - container.top + target.scrollTop;
        Object.assign(mark.style, { left: `${left}px`, top: `${top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
        overlay.append(mark);
        if (match.ordinal === ordinal && !activeRect) activeRect = { left, top, width: rect.width, height: rect.height };
      }
    }
    target.append(overlay);
    if (scroll && activeRect) target.scrollTo({ top: Math.max(0, activeRect.top - 80),
      left: Math.max(0, activeRect.left - Math.max(30, (target.clientWidth - activeRect.width) / 2)), behavior: "instant" });
  }

  function toggleFind(open, focus = true) {
    if (!R.file) return;
    R.find.open = open; updateHeader();
    if (open) { paintFindMarks(false); if (focus) { $("#reader-query").focus(); $("#reader-query").select(); } }
    else { cancelFind(); clearFindMarks(); $("#reader-find-toggle").focus(); }
  }

  function applySplit(value) {
    if (!R.root) return;
    const handle = $("#reader-splitter"), grid = $(".reader-grid");
    if (getComputedStyle(handle).display === "none") return;
    const width = Math.max(1, grid.clientWidth - 26);
    const minimum = Math.max(.32, 340 / width), maximum = Math.min(.76, 1 - 320 / width);
    R.split = minimum <= maximum ? Math.max(minimum, Math.min(maximum, value)) : .5;
    grid.style.setProperty("--reader-left", `${R.split * 100}fr`);
    grid.style.setProperty("--reader-right", `${(1 - R.split) * 100}fr`);
    handle.setAttribute("aria-valuemin", String(Math.round(minimum * 100)));
    handle.setAttribute("aria-valuemax", String(Math.round(maximum * 100)));
    handle.setAttribute("aria-valuenow", String(Math.round(R.split * 100)));
    handle.setAttribute("aria-valuetext", `原文 ${Math.round(R.split * 100)}%，译文 ${Math.round((1 - R.split) * 100)}%`);
  }

  function stopSplit() {
    if (R.dragHandle?.hasPointerCapture(R.dragPointer)) R.dragHandle.releasePointerCapture(R.dragPointer);
    R.dragPointer = null; R.dragHandle = null; document.body.classList.remove("reader-resizing");
  }

  function cancelAnalysis() {
    ++R.analyzeEpoch; R.controller?.abort(); R.controller = null; R.analyzing = false;
  }

  function chooseText(text, location) {
    const value = text.replace(/\s+/g, " ").trim();
    if (!value || value === R.selection) return;
    cancelAnalysis(); R.selection = value; R.location = location; R.result = null; R.tab = "translation";
    resultContent();
    if (value.length > 6000) return showAnalysisError("选中文字超过 6,000 字符，请缩小选取范围。");
    if (R.auto && R.settings) analyzeSelection();
  }

  function selectionFromDocument() {
    if (!R.root || state.mode !== "reader" || R.selecting || R.dragPointer !== null) return;
    const selection = R.shadow?.getSelection?.() || window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const anchor = selection.anchorNode, focus = selection.focusNode, target = $("#reader-document");
    const belongs = node => node && (target.contains(node) || node.getRootNode() === R.shadow);
    if (!belongs(anchor) || !belongs(focus)) return;
    const text = selection.toString();
    if (text.trim()) chooseText(text, R.type === "pdf" ? `第 ${R.page} 页` : R.file?.name || "原文");
  }

  function showAnalysisError(message) {
    R.analyzing = false; resultContent();
    const note = document.createElement("p"); note.className = "reader-error"; note.setAttribute("role", "alert"); note.textContent = message;
    $("#reader-analysis-content")?.prepend(note);
  }

  async function analyzeSelection() {
    if (!R.selection) return notify("请先在原文中选中文字，或粘贴原文片段。", "error");
    if (!R.settings) return settingsDialog();
    if (R.selection.length > 6000) return showAnalysisError("选中文字超过 6,000 字符，请缩小选取范围。");
    cancelAnalysis();
    const epoch = R.analyzeEpoch, controller = R.controller = new AbortController();
    R.analyzing = true; R.result = null; resultContent();
    try {
      const result = await request("/api/reader/analyze", { ...R.settings, selection: R.selection, terms: R.terms }, { signal: controller.signal });
      if (epoch !== R.analyzeEpoch) return;
      R.result = result; R.analyzing = false; R.tab = "translation"; resultContent();
    } catch (error) {
      if (epoch !== R.analyzeEpoch || error.name === "AbortError") return;
      showAnalysisError(error.message);
    }
  }

  function settingsDialog() {
    dialogMarkup("阅读助手模型设置", `<p>仅把选中的文字和指定术语发送到你的模型服务，不上传整篇文献。密钥只在本次阅读会话内存中用于连续划词，清空或关闭后移除。</p>
      <form class="form-stack" data-reader-settings autocomplete="off"><label>服务地址<input name="endpoint" type="url" value="${html(R.settings?.endpoint || "")}" placeholder="http://127.0.0.1:11434/v1" required></label><label>模型名称<input name="model" value="${html(R.settings?.model || "")}" required></label><label>API 密钥<input name="api_key" type="password" autocomplete="off" value="${html(R.settings?.api_key || "")}"></label><label class="reader-settings-auto"><input type="checkbox" name="auto" ${R.auto ? "checked" : ""}>鼠标选中后自动请求翻译、同义词和句式改写</label><div class="form-actions"><button class="button" type="button" data-reader-action="forget-settings">断开并清除密钥</button><button class="button primary" type="submit">${R.selection ? "连接并分析选文" : "应用到本次会话"}</button></div></form>`);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); notify("已复制"); }
    catch { notify("浏览器未允许复制，请手动选取结果复制。", "error"); }
  }

  function exportNotes() {
    if (!R.result) return;
    const a = R.result;
    const lines = [`文献阅读笔记：${R.file?.name || "手动选文"}`, R.location, "", "选中文字", R.selection, "", "中文翻译", a.translation_zh, "", "语境同义词"];
    for (const word of a.vocabulary) lines.push(`${word.word} (${word.pos})：${word.meaning_zh}`, ...word.synonyms.map(s => `  ${s.text}：${s.nuance_zh}`));
    lines.push("", "句式改写");
    for (const item of a.rewrites) lines.push(item.structure_zh, item.text, item.explanation_zh, item.validation.passed ? "显式保护项通过，语义待复核。" : "保护检查未通过，需对照原文修正。");
    lines.push("", ...a.notes, a.note);
    const url = URL.createObjectURL(new Blob(["\ufeff" + lines.join("\n")], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = "文献阅读笔记.txt"; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function closeFile() {
    stopSplit(); cancelFind(); R.find.cache.clear(); R.find.matches = []; R.find = ReaderTools.createSearch();
    if (R.root) $("#reader-query").value = "";
    cancelAnalysis(); ++R.renderEpoch; R.pageTask?.cancel(); R.textTask?.cancel();
    const document = R.loading || R.pdf;
    if (document) Promise.resolve(document.destroy()).catch(() => {});
    R.root?.querySelectorAll('input[type="file"]').forEach(input => { input.value = ""; });
    window.getSelection()?.removeAllRanges();
    Object.assign(R, { file: null, type: "", pdf: null, loading: null, shadow: null, page: 1, pages: 1, zoom: 1, selection: "", location: "", result: null, fileError: "", pageTask: null, textTask: null, ready: false });
    if (R.root) { updateHeader(); idleDocument(); resultContent(); }
  }

  async function changePage(page, force = false) {
    const value = Math.min(R.pages, Math.max(1, Math.trunc(Number(page)) || 1));
    if (!R.pdf || (value === R.page && !force)) return;
    R.page = value; updateHeader();
    try { $("#reader-document").scrollTo(0, 0); await renderPdf(); }
    catch (error) { if (error.name !== "RenderingCancelledException") notify("页面未能显示，请重新选择页码。", "error"); }
  }

  function mount() {
    R.root = document.querySelector("#reader-workspace");
    applySplit(R.split);
    updateHeader(); resultContent();
    if (R.file) showFile(); else idleDocument();
    const target = $("#reader-document");
    R.size = target.clientWidth;
    R.resize = new ResizeObserver(() => {
      applySplit(R.split);
      const size = target.clientWidth;
      if (Math.abs(size - R.size) < 10) return;
      R.size = size;
      clearTimeout(R.resizeTimer);
      R.resizeTimer = setTimeout(() => { if (R.root && R.pdf) renderPdf().catch(() => {}); else paintFindMarks(false); }, 180);
    });
    R.resize.observe(target);
  }

  function unmount() {
    stopSplit();
    ++R.renderEpoch; R.pageTask?.cancel(); R.textTask?.cancel(); R.resize?.disconnect();
    clearTimeout(R.resizeTimer); R.root = null; R.shadow = null;
  }

  document.addEventListener("change", event => {
    if (["reader-find-case", "reader-find-word"].includes(event.target.id)) {
      R.find.caseSensitive = $("#reader-find-case").checked; R.find.wholeWord = $("#reader-find-word").checked;
      return runFind();
    }
    if (event.target.id === "reader-file" || event.target.hasAttribute("data-reader-upload")) return openFile(event.target.files?.[0]);
    if (event.target.id === "reader-page-number") return changePage(event.target.value);
    if (event.target.id === "reader-zoom") { R.zoom = Number(event.target.value); return renderPdf().catch(() => {}); }
    if (event.target.id === "reader-auto") { R.auto = event.target.checked; if (R.auto && R.selection && !R.result && R.settings) analyzeSelection(); }
    if (event.target.id === "reader-terms") { R.terms = event.target.value; cancelAnalysis(); R.result = null; resultContent(); }
  });

  document.addEventListener("submit", event => {
    if (event.target.matches("[data-reader-find]")) { event.preventDefault(); runFind(); return; }
    if (!event.target.matches("[data-reader-settings]")) return;
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target));
    R.settings = { endpoint: data.endpoint.trim(), model: data.model.trim(), api_key: data.api_key.trim() };
    R.auto = !!data.auto; cancelAnalysis(); R.result = null;
    view.dialog.close(); view.dialog.replaceChildren(); updateHeader(); resultContent();
    if (R.selection) analyzeSelection();
  });

  document.addEventListener("click", async event => {
    const button = event.target.closest("[data-reader-action]");
    if (!button) return;
    const action = button.dataset.readerAction;
    if (action === "find-toggle") return toggleFind(!R.find.open);
    if (action === "find-close") return toggleFind(false);
    if (action === "find-stop") { cancelFind(); updateFindStatus(); return; }
    if (action === "find-prev") return goFind(R.find.current - 1);
    if (action === "find-next") return goFind(R.find.current + 1);
    if (action === "find-result") return goFind(Number(button.dataset.index));
    if (action === "settings") return settingsDialog();
    if (action === "forget-settings") { cancelAnalysis(); R.settings = null; view.dialog.close(); view.dialog.replaceChildren(); updateHeader(); resultContent(); return; }
    if (action === "example") {
      try { const reply = await fetch("/api/reader/example", { cache: "no-store" }); if (!reply.ok) throw new Error(); return openFile(new File([await reply.blob()], "Reading-example.pdf", { type: "application/pdf" })); }
      catch { return notify("合成示例未能打开，请导入自己的文献。", "error"); }
    }
    if (action === "close-file") return closeFile();
    if (action === "prev") return changePage(R.page - 1);
    if (action === "next") return changePage(R.page + 1);
    if (action === "manual") { const text = $("#reader-manual").value; if (!text.trim()) return notify("请先粘贴原文片段。", "error"); chooseText(text, "手动输入"); if (!R.analyzing) analyzeSelection(); return; }
    if (action === "analyze") return analyzeSelection();
    if (action === "cancel") { cancelAnalysis(); resultContent(); return; }
    if (action === "tab") { R.tab = button.dataset.tab; resultContent(); $("#reader-tab-" + R.tab)?.focus({ preventScroll: true }); return; }
    if (action === "export") return exportNotes();
    if (!R.result) return;
    if (action === "copy-translation" && R.result.translation_validation.passed) return copy(R.result.translation_zh);
    if (action === "copy-rewrite") { const item = R.result.rewrites[Number(button.dataset.index)]; if (item.validation.passed) return copy(item.text); }
    if (action === "copy-synonym") return copy(R.result.vocabulary[Number(button.dataset.word)].synonyms[Number(button.dataset.synonym)].text);
  });

  document.addEventListener("keydown", event => {
    if (R.root && R.file && state.mode === "reader" && !view.dialog.open && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
      event.preventDefault(); toggleFind(true); return;
    }
    if (event.target.id === "reader-query" && event.key === "Enter" && R.find.complete && R.find.matches.length && event.target.value.trim() === R.find.searchedQuery) {
      event.preventDefault(); goFind(R.find.current + (event.shiftKey ? -1 : 1)); return;
    }
    if (event.key === "Escape" && event.target.closest("#reader-find")) { event.preventDefault(); toggleFind(false); return; }
    if (event.target.id === "reader-splitter" && ["ArrowLeft", "ArrowRight", "Home"].includes(event.key)) {
      event.preventDefault(); applySplit(event.key === "Home" ? .61 : R.split + (event.key === "ArrowRight" ? .02 : -.02)); return;
    }
    const tab = event.target.closest(".reader-result-tabs [role=tab]");
    if (!tab || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = ["translation", "vocabulary", "rewrites"], index = tabs.indexOf(R.tab);
    R.tab = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[2] : tabs[(index + (event.key === "ArrowRight" ? 1 : 2)) % 3];
    event.preventDefault(); resultContent(); $("#reader-tab-" + R.tab).focus();
  });
  document.addEventListener("input", event => {
    if (event.target.id !== "reader-query") return;
    cancelFind(); clearFindMarks();
    Object.assign(R.find, { query: event.target.value, matches: [], count: 0, current: -1, complete: false, stopped: false, searchedQuery: "", error: "" });
    updateFindStatus();
    if (R.find.query.trim()) R.findTimer = setTimeout(runFind, 300);
  });
  document.addEventListener("pointerdown", event => {
    if (event.target.id === "reader-splitter" && event.button === 0) {
      event.preventDefault(); R.dragPointer = event.pointerId; R.dragHandle = event.target;
      R.dragHandle.focus({ preventScroll: true }); R.dragHandle.setPointerCapture(event.pointerId);
      document.body.classList.add("reader-resizing"); return;
    }
    if (event.target.closest("#reader-document")) R.selecting = true;
  });
  document.addEventListener("pointermove", event => {
    if (event.pointerId !== R.dragPointer || !R.root) return;
    const box = $(".reader-grid").getBoundingClientRect(); applySplit((event.clientX - box.left - 13) / (box.width - 26));
  });
  document.addEventListener("pointerup", () => { stopSplit(); R.selecting = false; clearTimeout(R.timer); R.timer = setTimeout(selectionFromDocument, 180); });
  document.addEventListener("pointercancel", () => { stopSplit(); R.selecting = false; });
  document.addEventListener("dblclick", event => { if (event.target.id === "reader-splitter") applySplit(.61); });
  window.addEventListener("blur", stopSplit);
  document.addEventListener("selectionchange", () => { if (!R.selecting) { clearTimeout(R.timer); R.timer = setTimeout(selectionFromDocument, 400); } });
  document.addEventListener("dragover", event => { if (event.target.closest("#reader-document")) event.preventDefault(); });
  document.addEventListener("drop", event => { if (event.target.closest("#reader-document")) { event.preventDefault(); openFile(event.dataTransfer.files?.[0]); } });

  return { page, mount, unmount, openFile, settingsDialog, clearSession() { closeFile(); R.settings = null; R.terms = ""; R.auto = true; R.split = .61; unmount(); clearTimeout(R.timer); } };
})();
