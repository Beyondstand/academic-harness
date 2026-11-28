"use strict";

const stageNames = ["选题与拆解", "模型与数据", "运行与验证", "审查与导出"];
const view = {
  workspace: document.querySelector("#workspace"),
  rail: document.querySelector("#rail"),
  masthead: document.querySelector("#masthead"),
  main: document.querySelector("#main"),
  dialog: document.querySelector("#dialog"),
  notification: document.querySelector("#notification"),
};
const token = document.querySelector('meta[name="harness-token"]').content;
const session = document.querySelector('meta[name="harness-session"]').content;
const guideUrl = "https://beyondstand.github.io/academic-harness/";
const state = {
  projects: [], active: null, screen: 1, drafts: new Map(),
  busy: false, chart: null, resize: null, selectedDiameter: null, noticeTimer: null,
  status: null, stopped: false,
  mode: "paper",
};

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);

const number = (value, precision = 6) => {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (n !== 0 && (Math.abs(n) < 0.0001 || Math.abs(n) >= 1000000)) return n.toExponential(3);
  return new Intl.NumberFormat("en-US", { maximumSignificantDigits: precision }).format(n);
};

function endpoint(action = "") {
  return `/api/projects/${encodeURIComponent(state.active.id)}${action ? `/${action}` : ""}`;
}

async function request(url, body, options = {}) {
  const headers = { "X-Harness-Session": session };
  const response = await fetch(url, body === undefined ? { headers, cache: "no-store", signal: options.signal }
    : { method: "POST", headers: { ...headers, "Content-Type": "application/json", "X-Harness-Token": token }, body: JSON.stringify(body), cache: "no-store", signal: options.signal });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error || `请求失败（${response.status}）`);
  return payload;
}

function notify(message, kind = "ok") {
  clearTimeout(state.noticeTimer);
  view.notification.textContent = message;
  view.notification.dataset.kind = kind;
  view.notification.hidden = false;
  state.noticeTimer = setTimeout(() => { view.notification.hidden = true; }, 5400);
}

function draftKey(kind) { return `${state.active?.id}:${kind}`; }

function readForm(form) {
  return Object.fromEntries(new FormData(form));
}

function remember(form) {
  if (form?.dataset.draft) state.drafts.set(draftKey(form.dataset.draft), readForm(form));
}

function values(kind) {
  return { ...state.active?.[kind], ...state.drafts.get(draftKey(kind)) };
}

async function loadProjects(id = null) {
  const list = await request("/api/projects");
  state.projects = list.projects ?? [];
  const focus = id || state.projects[0]?.id;
  if (focus) {
    state.active = await request(`/api/projects/${encodeURIComponent(focus)}`);
    state.screen = state.active.stage;
  }
}

function adopt(project, screen = state.screen) {
  state.active = project;
  const index = state.projects.findIndex((entry) => entry.id === project.id);
  const summary = { id: project.id, title: project.title, kind: project.kind, stage: project.stage, updated_at: project.updated_at, paper_status: project.paper?.source ? project.paper.status : null };
  if (index >= 0) state.projects[index] = summary;
  else state.projects.unshift(summary);
  state.screen = Math.min(screen, project.stage);
}

function button(label, action, color = "", extra = "") {
  return `<button class="button ${color}" type="button" data-action="${action}" ${extra}>${label}</button>`;
}

function field(label, name, value, opts = {}) {
  const id = `field-${name}`;
  const attributes = `${opts.required ? "required" : ""} ${opts.attributes ?? ""}`;
  const placeholder = opts.placeholder ? `placeholder="${esc(opts.placeholder)}"` : "";
  const control = opts.rows
    ? `<textarea id="${id}" name="${name}" rows="${opts.rows}" class="${opts.className ?? ""}" ${attributes} ${placeholder}>${esc(value)}</textarea>`
    : `<input id="${id}" name="${name}" type="${opts.type || "text"}" class="${opts.className ?? ""}" value="${esc(value)}" ${attributes} ${placeholder}>`;
  return `<div class="field"><label for="${id}">${label}</label>${control}${opts.help ? `<p class="field-help">${opts.help}</p>` : ""}</div>`;
}

function headerMarkup() {
  const p = state.active;
  view.rail.innerHTML = `
    <div class="brand"><div class="brand-logo" aria-hidden="true">h<span>·</span></div>
      <div><span class="brand-name">学术工作台</span><span class="brand-sub">ACADEMIC HARNESS / 0.6</span></div></div>
    ${window.StudioUI ? StudioUI.navigation() : ""}
    <section class="rail-section" aria-label="项目列表">
      <div class="rail-heading"><span>本次会话</span><button type="button" class="rail-plus" data-action="new" aria-label="新建项目" title="新建项目">+</button></div>
      <div class="project-list">${state.projects.map((entry) => `
        <button class="project-link" type="button" data-project="${esc(entry.id)}" title="${esc(entry.title)}" ${entry.id === p?.id ? 'aria-current="page"' : ""}>
          <span class="project-mark" aria-hidden="true">${entry.kind === "demo" ? "∿" : "▤"}</span>
          <span class="project-copy"><span class="project-title">${esc(entry.title)}</span><span class="project-sub">${entry.paper_status ? esc(({imported:'全文已读取',analyzing:'正在拆解',analyzed:'拆解完成',generated:'代码已生成',completed:'已运行 · 查看验收',failed:'已运行 · 待复核'})[entry.paper_status] || '文献项目') : entry.kind === "demo" ? "T01 / 内置算例" : `S${esc(entry.stage)} / 研究项目`}</span></span>
        </button>`).join("") || '<span class="rail-empty">尚无项目</span>'}</div>
    </section>
    <div class="rail-foot">
      <span class="local-label">临时会话模式</span>
      <span>输入与附件仅在内存中处理</span>
      <a class="rail-guide" href="${guideUrl}" target="_blank" rel="noopener noreferrer">阅读使用教程</a>
    </div>`;

  view.masthead.innerHTML = `
    <div class="crumb"><span>工作台</span><span class="crumb-divider" aria-hidden="true">/</span><strong>${esc(state.mode === "home" ? "总览" : state.mode === 'paper' && !p?.paper?.source ? '文献复现' : p?.title || "项目")}</strong></div>
    <div class="mast-actions"><a class="button ghost" href="${guideUrl}" target="_blank" rel="noopener noreferrer">使用教程</a>${button("清空会话", "clear-session", "ghost")}${button("工作台说明", "about", "ghost")}${p && state.mode !== 'paper' ? button("模型协助", "assist", "") : ""}</div>`;
}

function stagesMarkup() {
  return `<nav aria-label="研究流程"><ol class="stages">${stageNames.map((name, index) => {
    const stage = index + 1;
    const previous = stage < state.active.stage;
    return `<li><button class="stage-button" type="button" data-stage="${stage}" ${state.screen === stage ? 'aria-current="step"' : ""} ${stage > state.active.stage ? "disabled" : ""}>
      <span class="stage-number" aria-hidden="true">0${stage}</span>${name}${previous ? '<span class="stage-complete" aria-label="已解锁">✓</span>' : ""}
    </button></li>`;
  }).join("")}</ol></nav>`;
}

function titleMarkup(title, description, action = "") {
  return `<div class="page-title"><div><p class="stage-byline">${String(state.screen).padStart(2, "0")} / ${stageNames[state.screen - 1]}</p>
    <h1 id="scene-heading" tabindex="-1">${title}</h1><p>${description}</p></div>${action}</div>`;
}

function legendMarkup(expectedLabel = "观测点") {
  return `<div class="plot-legend" aria-hidden="true"><span><i class="legend-baseline"></i>基准模型</span><span><i class="legend-modified"></i>改进模型</span><span><i class="legend-expected"></i>${expectedLabel}</span></div>`;
}

function demoHero() {
  return `<section class="hero" aria-labelledby="scene-heading">
      <div class="hero-intro">
        <div class="hero-tag">T01 · 合成算例</div>
        <h1 id="scene-heading" tabindex="-1">双曲线 p–y 弹簧</h1>
        <p>复现单调响应，检验直径修正。完整走一遍选题评估、参数冻结和留出验证。</p>
        <dl class="hero-facts">
          <div><dt>基准锚点</dt><dd>09</dd></div><div><dt>标定点</dt><dd>03</dd></div><div><dt>留出点</dt><dd>07</dd></div>
        </dl>
      </div>
      <div class="hero-chart">
        <div class="chart-heading"><strong>单调响应预览</strong><span class="mono">D = 2 m</span></div>
        <canvas id="response-chart" class="chart-canvas" role="img" aria-label="合成算例基准模型和直径修正模型的反力与位移曲线"></canvas>
        ${legendMarkup("留出点")}
      </div>
    </section>`;
}

function cardTitle(title, description, trailing = "") {
  return `<div class="card-head"><div><h2>${title}</h2>${description ? `<p>${description}</p>` : ""}</div>${trailing}</div>`;
}

function materialCard(p) {
  const documents = p.documents ?? [];
  return `<section class="card">
    ${cardTitle("研究材料", "附件仅供本次会话使用。", `<label for="material-input" class="button tiny" tabindex="0" data-action="upload-key">＋ 添加</label>`)}
    <input hidden id="material-input" type="file" accept=".pdf,.docx,.txt,.md,.csv,.tsv,.json" multiple>
    ${documents.length ? `<ul class="material-list">${documents.map((doc) => {
      const extension = doc.name?.split(".").pop()?.toUpperCase().slice(0, 4) || "TXT";
      return `<li class="material"><span class="file-mark" aria-hidden="true">${esc(extension)}</span>
        <button type="button" class="file-name" data-doc="${esc(doc.id)}" title="${esc(doc.name)}"><b>${esc(doc.name)}</b><span>${doc.page_count > 0 ? `${esc(doc.page_count)} 页` : "可预览"}${doc.warning ? " · 有提取提示" : ""}</span></button>
        <button type="button" class="file-action" data-remove-doc="${esc(doc.id)}" aria-label="移除 ${esc(doc.name)}" title="移除材料">×</button></li>`;
    }).join("")}</ul>` : `<div class="drop-target" role="button" tabindex="0" data-action="upload-key">拖入文件或点击导入</div>`}
    <p class="upload-help">支持 PDF、DOCX、TXT、Markdown、CSV、TSV 和 JSON。点击文件名查看摘录。</p>
  </section>`;
}

function assessmentMarkup() {
  const p = state.active;
  const a = values("assessment");
  return `${p.kind === "demo" ? demoHero() : titleMarkup("定义研究问题", "记录研究问题、已有工作与本次要验证的方向。")}
    <div class="split">
      <section class="card">
        ${cardTitle("选题与拆解", "核对候选方案、相关工作和最小可证伪实验。")}
        <form class="form-stack" data-form="assessment" data-draft="assessment">
          ${field("研究问题", "question", a.question, { rows: 2, required: true, placeholder: "写明研究对象、工况及需要检验的假设" })}
          ${field("已有工作与材料出处", "prior", a.prior, { rows: 2, placeholder: "记录相关公式、图表、文献或内部记录的出处" })}
          ${field("候选方案、证据缺口与失败条件", "notes", a.notes, { rows: 3, placeholder: "对比候选方向，说明哪些证据会否定它", help: "引用原文页码、公式或图表，并记录输入和输出单位、模型假设。" })}
          ${field("选定的验证方向", "direction", a.direction, { rows: 2, required: true, placeholder: "确认改进机制和可验证范围" })}
          <div class="form-actions split-actions"><span>${p.stage >= 2 ? exportLink("下载拆解报告", "assessment", "ghost") : ""}</span><button class="button primary" type="submit">确认并配置模型 <span aria-hidden="true" class="arrow">→</span></button></div>
        </form>
      </section>
      <div class="stack">
        ${materialCard(p)}
        ${p.ai_draft && p.ai_task !== "review" ? draftCard("assessment", p.ai_draft) : `<section class="card quiet">${cardTitle("评估要点", "")}
          <ol class="steps-copy"><li>指出准备验证的假设与量化指标。</li><li>对照已有方案，记录近似之处和数据缺口。</li><li>说明什么结果会否定当前方案。</li></ol>
        </section>`}
      </div>
    </div>`;
}

function draftCard(task, draft) {
  return `<section class="card quiet">${cardTitle("模型草稿", "请核对原文及证据后再使用。")}
    <div class="draft-text">${esc(draft)}</div>
    <div class="form-actions">${button(task === "assessment" ? "追加到评估笔记" : "追加到审查结论", "use-draft", "tiny", `data-task="${task}"`)}</div></section>`;
}

function modelMarkup() {
  const p = state.active;
  const m = values("model");
  return `${titleMarkup("配置模型与验收条件", "检查原文单位，记录表达式和容差，再准备三类数据。")}
    <div class="split">
      <form class="stack" data-form="model" data-draft="model">
        <section class="card">
          ${cardTitle("模型表达式", p.kind === "demo" ? "内置算例以 mm 输入位移，公式已经包含等价换算。" : "先统一输入与表格的单位。基准与改进式接受相同的 x、d。")}
          <div class="form-stack">
            ${field("基准公式", "baseline", m.baseline, { rows: 2, className: "form-code", required: true, placeholder: "x / (1 + abs(x) / 100)" })}
            ${field("改进公式", "modified", m.modified, { rows: 2, className: "form-code", required: true, placeholder: "x / (1 + abs(x) / (100 * (1 + alpha * (d - 1))))" })}
            <div class="field-row">
              ${field("标定区间下限", "alpha_min", m.alpha_min ?? 0, { type: "number", required: true, attributes: 'step="any"' })}
              ${field("标定区间上限", "alpha_max", m.alpha_max ?? 1, { type: "number", required: true, attributes: 'step="any"' })}
              ${field("绝对误差容差", "tolerance", m.tolerance ?? 1e-6, { type: "number", required: true, attributes: 'step="any"' })}
            </div>
          </div>
        </section>
        <section class="card">
          ${cardTitle("数值数据", "三张表分别使用 CSV 表头 x,d,p。训练工况和留出工况需要分开。")}
          <div class="form-stack">
            ${csvField("基准锚点", "anchors", m.anchors, "用于检查原文模型的数值复现。")}
            ${csvField("标定数据", "training", m.training, "仅用于求解 α。")}
            ${csvField("留出验证", "holdout", m.holdout, "参数冻结后用于验证。")}
          </div>
          <div class="form-actions"><button class="button primary" type="submit">确认模型与验收条件 <span class="arrow" aria-hidden="true">→</span></button></div>
        </section>
      </form>
      <div class="stack">
        <section class="card quiet">${cardTitle("变量与函数", "")}
          <dl class="definition-list"><div><dt>x</dt><dd>${p.kind === "demo" ? "位移（mm）" : "主要自变量"}</dd></div>
            <div><dt>d</dt><dd>${p.kind === "demo" ? "桩径（m）" : "第二个自变量"}</dd></div>
            <div><dt>p</dt><dd>${p.kind === "demo" ? "单位桩长反力（kN/m）" : "被比较的观测值"}</dd></div>
            <div><dt>α</dt><dd>待标定的参数。公式中写作 <code>alpha</code>。</dd></div></dl>
          <hr class="rule"><p class="notice">支持算术运算、幂以及 <code>abs</code>、<code>sqrt</code>、<code>exp</code>、<code>log</code>、<code>sin</code>、<code>cos</code> 等常用函数。数值容差沿用 <code>p</code> 的单位。</p>
        </section>
        <section class="card">${cardTitle("数据分工", "")}
          <ol class="steps-copy"><li>锚点对应原文的可核查工况。</li><li>标定只读取训练数据，确定 α 后冻结。</li><li>留出集验证预测，避免复用训练工况。</li></ol>
        </section>
      </div>
    </div>`;
}

function csvField(label, name, value, help) {
  return `<div class="csv-field"><div class="csv-top"><span></span><label class="button tiny" for="csv-${name}" tabindex="0" data-action="csv-key" data-input="csv-${name}">导入 CSV</label></div>
    <input id="csv-${name}" type="file" data-csv-target="${name}" accept=".csv,.txt" hidden>
    ${field(label, name, value, { rows: 4, required: true, className: "form-code csv-input", placeholder: "x,d,p", help })}</div>`;
}

function countRows(csv) {
  return Math.max(0, String(csv ?? "").trim().split(/\r?\n/).filter((line) => line.trim()).length - 1);
}

function runMarkup() {
  const p = state.active;
  if (p.run) return `${titleMarkup("运行与验证", "查看冻结模型、数值核验和结果曲线。", button("前往审查 <span class=\"arrow\" aria-hidden=\"true\">→</span>", "to-review", "primary"))}${resultMarkup(p, true)}`;
  return `${titleMarkup("运行基准与留出验证", "运行完成后将保留冻结参数、误差结果和可追溯检查记录。")}
    <div class="split">
      <section class="card preflight">
        <h2>准备就绪</h2>
        <p>将依次核对基准锚点、用训练点标定 α，再运行留出预测和退化检查。</p>
        <p class="notice">本次容差为 <strong class="mono">${number(p.model?.tolerance)}</strong>。模型配置修改后需要重新运行。</p>
        <div class="preflight-actions">${button("开始运行验证 <span class=\"arrow\" aria-hidden=\"true\">→</span>", "run", "primary")}${button("返回模型配置", "to-model")}</div>
      </section>
      <section class="card quiet">
        ${cardTitle("验收输入", "")}
        <dl class="meta-list"><div><dt>基准锚点</dt><dd>${countRows(p.model?.anchors)}</dd></div><div><dt>标定点</dt><dd>${countRows(p.model?.training)}</dd></div><div><dt>留出点</dt><dd>${countRows(p.model?.holdout)}</dd></div></dl>
      </section>
    </div>`;
}

function exportLink(label, target, appearance = "") {
  return `<a class="button ${appearance}" href="${endpoint(`export/${target}`)}" download>${label}</a>`;
}

function metric(label, value, subvalue = "") {
  return `<section class="card metric"><span class="label">${label}</span><strong class="value">${value}</strong>${subvalue ? `<span class="subvalue">${subvalue}</span>` : ""}</section>`;
}

const metricDetail = (value) => typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "");

function resultMarkup(p, showRunData) {
  const run = p.run;
  const m = run.metrics ?? {};
  const checks = run.checks ?? [];
  const passed = checks.filter((check) => check.passed).length;
  const diameters = [...new Set((run.series ?? []).map((point) => point.d))].sort((a, b) => a - b);
  if (!diameters.includes(state.selectedDiameter)) state.selectedDiameter = diameters[0] ?? null;
  const unit = p.kind === "demo" ? "kN/m" : "p 的单位";
  const metricMarkup = `<div class="result-grid">
    ${metric("冻结参数 α", number(run.alpha), "由训练数据估计")}
    ${metric("基准锚点通过", `${number(m.baseline_anchors)}/${countRows(p.model?.anchors)}`, `最大绝对误差 ${number(m.anchor_max_error)}`)}
    ${metric("改进模型留出 RMSE", number(m.holdout_modified_rmse), unit)}
    ${metric("基准模型留出 RMSE", number(m.holdout_baseline_rmse), unit)}
  </div>`;
  if (!showRunData) return metricMarkup;
  return `${metricMarkup}
    <div class="split">
      <section class="card light-chart">${cardTitle("留出集预测", p.kind === "demo" ? "反力 p（kN/m）随位移 x（mm）的变化" : "同工况下比对基准模型、改进模型与观测点", diameters.length > 1 ? `<select id="plot-diameter" class="select-inline" aria-label="选择 d 工况">${diameters.map((d) => `<option value="${esc(d)}" ${state.selectedDiameter === d ? "selected" : ""}>d = ${number(d)}</option>`).join("")}</select>` : (diameters.length ? `<span class="mono small">d = ${number(diameters[0])}</span>` : ""))}
        <canvas id="response-chart" class="chart-canvas" role="img" aria-label="留出集上的基准和改进预测与数值观测"></canvas>
        ${legendMarkup()}
      </section>
      <div class="stack">
        <section class="card">${cardTitle("数值检查", "", `<span class="result-badge ${passed < checks.length ? "caution" : ""}">${passed}/${checks.length} 通过</span>`)}
          <ul class="checklist">${checks.map((check) => `<li class="${check.passed ? "" : "bad"}"><span class="check-mark" aria-label="${check.passed ? "通过" : "待检查"}">${check.passed ? "✓" : "!"}</span><div><b>${esc(check.name)}</b>${check.detail !== undefined ? `<span>${esc(metricDetail(check.detail))}</span>` : ""}</div></li>`).join("")}</ul>
        </section>
        <section class="card quiet">${cardTitle("冻结模型", "记录本次运行的模型摘要。")}
          <p class="hash">${esc(run.frozen_sha256 || "")}</p><div class="form-actions">${exportLink("导出数值 CSV", "results", "tiny")}</div>
        </section>
      </div>
    </div>`;
}

function reviewMarkup() {
  const p = state.active;
  const r = values("review");
  const exports = `<div class="export-buttons">${exportLink("拆解报告 · DOCX", "assessment")}${p.run ? exportLink("结果报告 · DOCX", "final", "primary") + exportLink("数值结果 · CSV", "results") : ""}${exportLink("项目记录 · JSON", "project")}</div>`;
  return `${titleMarkup("写作审查与导出", "把拟写入论文的主张对应到依据、计算记录和适用边界。")}
    ${p.run ? resultMarkup(p, true) : ""}
    <div class="split review-row">
      <section class="card">${cardTitle("主张与证据", "逐项确认正文中拟采用的结论。")}
        <form class="form-stack" data-form="review" data-draft="review">
          ${field("主张与对应证据", "claims", r.claims, { rows: 5, placeholder: "每行记录一条主张 | 证据位置 | 判定" })}
          ${field("审查结论与边界", "summary", r.summary, { rows: 4, placeholder: "哪些结论能写入正文，哪些仍需要独立验证" })}
          <div class="form-actions"><button class="button primary" type="submit">更新写作审查</button></div>
        </form>
      </section>
      <div class="stack">
        <section class="card">${cardTitle("导出本次结果", "Word 报告使用已更新至本次会话的研究记录。")}${exports}</section>
        ${p.ai_draft && p.ai_task !== "assessment" ? draftCard("review", p.ai_draft) : ""}
      </div>
    </div>`;
}

function welcomeMarkup() {
  return `${demoHero()}<section class="card preflight"><h2>创建一个研究项目</h2><p>可先运行内置合成算例，也可以导入自己的论文与数据。</p>
    <div class="preflight-actions">${button("打开内置算例", "new-demo", "primary")}${button("新建研究项目", "new")}</div></section>`;
}

function homeMarkup() {
  const tools = [
    ["reader", "文献阅读", "读原版，也读懂每一句", "全文搜索定位原文，划选查看中文翻译、语境同义词和不同句式。", "原版 PDF · 全文搜索 · 划选翻译"],
    ["research", "研究与文献", "从一个清晰的问题开始", "规划研究路线，整理文献与证据，记录每一次筛选决定。", "检索 · 双人筛选 · PRISMA"],
    ["writing", "写作优化", "让表达贴近你的研究", "审查套话与过度推断，改写后核对数值、公式和引文。", "作者语气 · 保护检查 · Word"],
    ["peer", "评审与修订", "让每一条意见都有去处", "结合稿件位置和证据，追踪审稿意见、修改与验收。", "辅助评审 · 修订矩阵 · 检查点"],
    ["paper", "文献复现", "先输入文献，再展开任务", "全文拆解、生成代码、隔离运行并逐锚点核对，导出可复跑工程。", "全文定位 · Python 运行 · 工程 ZIP"],
    ["numeric", "标量验算", "保留原有简式工具", "手动配置标量表达式，检查参数标定、留出预测与退化。", "高级工具 · 标量表达式"],
  ];
  return `<section class="overview-hero"><div class="overview-copy"><p class="eyebrow">ACADEMIC HARNESS</p>
    <h1 id="scene-heading" tabindex="-1">让研究的每一步，<br><span>都有依据。</span></h1>
    <p class="overview-intro">从阅读原文，到研究、写作与核查。<br>从眼前的任务出发，留下可核对的结果。</p>
    <div class="overview-actions"><button class="button primary" data-studio-mode="reader" type="button">开始读文献</button><a class="button" href="${guideUrl}" target="_blank" rel="noopener noreferrer">查看入门教程</a></div>
    <p class="overview-caption">本地处理 · 按需连接模型 · 手动导出结果</p></div>
    <div class="research-map" aria-label="研究流程：提出问题、组织证据、形成文字、复核结果"><div class="map-grid"></div>
      <div class="map-center">h<span>·</span><small>RESEARCH IN PROGRESS</small></div>
      <div class="map-note note-question"><i>?</i><span><small>研究起点</small><strong>一个值得回答的问题</strong></span></div>
      <div class="map-note note-evidence"><i>≡</i><span><small>建立依据</small><strong>把主张对应到证据</strong></span></div>
      <div class="map-note note-check"><i>✓</i><span><small>完成核查</small><strong>让结果可以被复核</strong></span></div>
    </div></section>
    <section class="overview-tools" aria-labelledby="tools-heading"><div class="section-heading"><div><p class="eyebrow">YOUR WORKSPACE</p><h2 id="tools-heading">从这里开始</h2></div><span>按任务选择工作区</span></div>
    <div class="tool-grid">${tools.map(([id, name, heading, description, tags]) => `<button class="tool-card" type="button" data-studio-mode="${id}"><span class="tool-icon">${StudioUI.icon(id)}</span><span class="tool-name">${name}</span><strong>${heading}</strong><span class="tool-description">${description}</span><span class="tool-tags">${tags}</span></button>`).join("")}</div></section>
    <section class="overview-bottom"><div><span class="privacy-icon" aria-hidden="true">◇</span><h2>专注本次工作，自行决定保留什么。</h2><p>会话内容只在内存中处理。离开前导出报告或数据，即可带走需要的结果。</p></div><a href="${guideUrl}#privacy" target="_blank" rel="noopener noreferrer">了解临时会话</a></section>`;
}

function render({ focus = false } = {}) {
  window.ReaderUI?.unmount();
  window.PaperUI?.unmount();
  state.resize?.disconnect();
  state.resize = null;
  headerMarkup();
  const pages = [assessmentMarkup, modelMarkup, runMarkup, reviewMarkup];
  view.main.innerHTML = state.stopped ? '<section class="card"><h1>会话已清空，工作台已退出</h1><p>可以关闭这个浏览器标签页。</p></section>'
    : `<div class="session-banner"><span class="session-symbol" aria-hidden="true">◇</span><span><strong>临时会话</strong> 输入与附件仅在内存中处理。刷新或关闭前，请导出需要的结果。</span></div>` +
      (state.mode === "paper" ? '<div id="paper-workspace"></div>' : state.mode === "home" ? homeMarkup() : state.active ? (state.mode === "numeric" ? `${stagesMarkup()}${pages[state.screen - 1]()}` : StudioUI.page(state.mode)) : welcomeMarkup());
  view.main.querySelectorAll("form").forEach(form => form.autocomplete = "off");
  view.workspace.setAttribute("aria-busy", String(state.busy));
  setupChart();
  if (state.mode === "reader" && !state.stopped) ReaderUI.mount();
  if (state.mode === 'paper' && !state.stopped) PaperUI.mount(view.main.querySelector('#paper-workspace'), {
    request, getProject: () => state.active, notify,
    adopt: project => { adopt(project); headerMarkup(); },
    openReader: file => { state.mode = 'reader'; render(); ReaderUI.openFile(file); },
  });
  if (focus) {
    window.scrollTo({ top: 0, behavior: "instant" });
    view.main.querySelector("#scene-heading")?.focus({ preventScroll: true });
  }
}

function demoPoints() {
  const holdout = new Set([-200, -120, -40, 0, 40, 120, 200]);
  const response = (x, limit) => x / (1 + Math.abs(x) / limit);
  return Array.from({ length: 61 }, (_, index) => -200 + index * 400 / 60)
    .concat([...holdout]).filter((x, i, all) => all.indexOf(x) === i).sort((a, b) => a - b)
    .map((x) => ({ x, d: 2, baseline: response(x, 100), modified: response(x, 150), expected: holdout.has(x) ? response(x, 150) : null }));
}

function setupChart() {
  const canvas = view.main.querySelector("#response-chart");
  state.chart = canvas;
  if (canvas) {
    state.resize = new ResizeObserver(() => paintChart());
    state.resize.observe(canvas);
    paintChart();
  }
}

function drawLine(context, points, getX, getY, lineColor, property) {
  context.strokeStyle = lineColor;
  context.lineWidth = 2;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.beginPath();
  let started = false;
  for (const point of points) {
    if (typeof point[property] !== "number" || !Number.isFinite(point[property])) continue;
    const x = getX(point.x);
    const y = getY(point[property]);
    if (!started) context.moveTo(x, y);
    else context.lineTo(x, y);
    started = true;
  }
  context.stroke();
  if (started && points.length === 1) {
    context.beginPath();
    context.fillStyle = lineColor;
    context.arc(getX(points[0].x), getY(points[0][property]), 3.5, 0, 2 * Math.PI);
    context.fill();
  }
}

function paintChart() {
  const canvas = state.chart;
  if (!canvas) return;
  const preview = Boolean(canvas.closest(".hero"));
  const rows = preview ? demoPoints() : (state.active?.run?.series ?? []).filter((point) => point.d === state.selectedDiameter);
  const plot = rows.filter((point) => typeof point.x === "number");
  if (!plot.length) return;
  const context = canvas.getContext("2d");
  const box = canvas.getBoundingClientRect();
  const width = box.width;
  const height = box.height;
  if (!width || !height || !context) return;

  const scale = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  context.setTransform(scale, 0, 0, scale, 0, 0);

  const colors = preview
    ? { grid: "#8eb18b48", axis: "#a9c19791", label: "#d5e4cb", baseline: "#cce08d", modified: "#e8ad72", dot: "#f2dfb1", outline: "#754f2b" }
    : { grid: "#e0e9df", axis: "#bacfba", label: "#62756a", baseline: "#3a694f", modified: "#bc6e36", dot: "#76591f", outline: "#ffffed" };
  const left = preview ? 40 : 48;
  const right = width - 11;
  const top = 13;
  const bottom = height - 24;
  const xs = plot.map((row) => row.x);
  const ys = plot.flatMap((row) => [row.baseline, row.modified, row.expected]).filter((value) => typeof value === "number" && Number.isFinite(value));
  if (!ys.length) return;
  let minX = Math.min(...xs), maxX = Math.max(...xs);
  let minY = Math.min(...ys), maxY = Math.max(...ys);
  const xPad = minX === maxX ? Math.max(1, Math.abs(minX) * .09) : 0;
  const yPad = minY === maxY ? Math.max(1, Math.abs(minY) * .09) : (maxY - minY) * .08;
  minX -= xPad; maxX += xPad;
  minY -= yPad; maxY += yPad;
  const getX = (x) => left + (right - left) * (x - minX) / (maxX - minX);
  const getY = (y) => bottom - (bottom - top) * (y - minY) / (maxY - minY);
  const tick = (val) => (Math.abs(val) < 1e-12 ? "0" : number(val, 4));
  const ticksX = width < 335 ? 4 : 6;
  const ticksY = height < 200 ? 4 : 6;

  context.font = `10px Consolas, monospace`;
  context.lineWidth = 1;
  context.fillStyle = colors.label;
  context.strokeStyle = colors.grid;
  context.textBaseline = "middle";
  context.setLineDash([2, 3]);
  for (let index = 0; index <= ticksY; index++) {
    const metric = minY + (maxY - minY) * index / ticksY;
    const y = getY(metric);
    context.textAlign = "right";
    context.fillText(tick(metric), left - 7, y);
    context.beginPath(); context.moveTo(left, y); context.lineTo(right, y); context.stroke();
  }
  const labelX = preview ? "mm" : "x";
  for (let index = 0; index <= ticksX; index++) {
    const metric = minX + (maxX - minX) * index / ticksX;
    const x = getX(metric);
    context.textAlign = index === ticksX ? "right" : "center";
    context.fillText(`${tick(metric)}${index === ticksX ? ` ${labelX}` : ""}`, x, bottom + 11);
    context.beginPath(); context.moveTo(x, top); context.lineTo(x, bottom); context.stroke();
  }
  context.setLineDash([]);
  context.strokeStyle = colors.axis;
  if (minY < 0 && maxY > 0) {
    const y = getY(0);
    context.beginPath(); context.moveTo(left, y); context.lineTo(right, y); context.stroke();
  }
  drawLine(context, plot, getX, getY, colors.baseline, "baseline");
  drawLine(context, plot, getX, getY, colors.modified, "modified");
  for (const row of plot) {
    if (typeof row.expected !== "number") continue;
    context.beginPath(); context.fillStyle = colors.dot; context.strokeStyle = colors.outline;
    context.arc(getX(row.x), getY(row.expected), 3.2, 0, 2 * Math.PI); context.fill(); context.stroke();
  }
}

function dialogMarkup(title, contents) {
  view.dialog.innerHTML = `<div class="dialog-inner"><div class="dialog-head"><h2 id="dialog-title">${title}</h2><button type="button" class="dialog-close" data-action="close" aria-label="关闭">×</button></div>${contents}</div>`;
  view.dialog.querySelectorAll("form").forEach(form => form.autocomplete = "off");
  if (!view.dialog.open) view.dialog.showModal();
}

function newDialog() {
  dialogMarkup("新建项目", `<form class="form-stack" data-form="project">
    ${field("项目名称", "title", "", { placeholder: "例如：双曲线弹簧复现", attributes: 'maxlength="120"' })}
    <div class="radio-row"><label><input type="radio" name="kind" value="custom" checked>自己的研究</label><label><input type="radio" name="kind" value="demo">复制 T01 合成算例</label></div>
    <div class="form-actions"><button type="submit" class="button primary">创建项目</button></div>
  </form>`);
}

function assistDialog() {
  if (state.mode === "reader") return ReaderUI.settingsDialog();
  if (state.mode !== "numeric") {
    if (state.mode === "writing") return StudioUI.modelDialog("writing/rewrite");
    const family = state.mode === "peer" ? "peer" : "research";
    const mode = document.querySelector(`#studio-mode-${family}`)?.value || "quick";
    return StudioUI.modelDialog("job", { family, mode });
  }
  const task = state.screen === 4 ? "review" : "assessment";
  const title = task === "review" ? "生成写作审查草稿" : "生成选题评估草稿";
  dialogMarkup(title, `<p>默认使用本地工作区。点击发送后，会将${task === "review" ? "当前审查内容、数值摘要和材料摘录" : "当前评估内容和材料摘录"}发送到你填写的 OpenAI 兼容端点。密钥仅用于这次请求。</p>
    <form class="form-stack" data-form="assist" data-task="${task}">
      ${field("服务地址", "endpoint", "", { required: true, type: "url", placeholder: "http://127.0.0.1:11434/v1" })}
      ${field("模型名称", "model", "", { required: true, placeholder: "服务端的模型标识" })}
      ${field("API 密钥（可选）", "api_key", "", { type: "password", attributes: 'autocomplete="off"' })}
      <p class="notice">草稿中的文献、公式和结论需要回到材料核对。请使用你有权限发送的材料。</p>
      <div class="form-actions"><button type="submit" class="button primary">发送并生成草稿</button></div>
    </form>`);
}

async function aboutDialog() {
  const text = () => `<p>0.3 版使用临时会话。项目、原稿、附件、版本和计算结果仅在内存中处理，不写入项目文件、浏览器存储或内容日志。刷新、清空、正常关闭页面或退出后会移除本次内容；异常关闭时，失联超过 2 分钟自动清空。</p>
    <p>导出文件由你自行保存。运行库缓存只包含程序和依赖。旧版已有数据不会被读取或自动删除。</p>
    <p>主动请求模型时，相关内容发往配置的服务；Crossref 仅接收主动检索词或 DOI。外部服务按其自身政策处理请求。</p>
    <p>可使用文献阅读、数值复现、研究与文献、写作优化、评审与修订五个工作区。阅读器只发送选中文字与指定术语，阅读密钥仅在本次会话内存中用于连续划选。</p>
    <p>写作优化改编自 Academic Humanizer（MIT）。研究工作流基于 Academic Research Skills by Cheng-I Wu（CC-BY-NC 4.0）。模型辅助需要配置服务，稿件和来源请作者核对。</p>
    <p><a href="https://github.com/AIScientists-Dev/academic-humanizer" target="_blank" rel="noopener noreferrer">Academic Humanizer 来源</a> · <a href="https://github.com/Imbad0202/academic-research-skills" target="_blank" rel="noopener noreferrer">Academic Research Skills 来源</a></p>
    <div class="form-actions">${button("退出工作台", "shutdown", "ghost")}${button("完成", "close", "primary")}</div>`;
  dialogMarkup("工作台说明", text());
  if (!state.status) {
    state.status = await request("/api/status").catch(() => null);
    if (view.dialog.open && view.dialog.querySelector("#dialog-title")?.textContent === "工作台说明") dialogMarkup("工作台说明", text());
  }
}

function previewDocument(id) {
  const doc = state.active.documents.find((item) => item.id === id);
  if (!doc) return;
  const pages = Array.isArray(doc.pages) ? doc.pages : [];
  dialogMarkup(esc(doc.name), `<p>${doc.page_count ? `${esc(doc.page_count)} 页` : "本地材料"}${doc.sha256 ? ` · <span class="mono">SHA-256 ${esc(doc.sha256.slice(0, 12))}…</span>` : ""}</p>
    ${doc.warning ? `<p class="notice caution">${esc(doc.warning)}</p>` : ""}
    ${pages.length ? pages.map((page, index) => `<details ${index === 0 ? "open" : ""}><summary>第 ${esc(page.page ?? index + 1)} 页摘录</summary><pre>${esc(page.text)}</pre></details>`).join("") : `<p class="muted">暂无提取文本。</p>`}
    <div class="form-actions"><a class="button" href="${endpoint(`documents/${encodeURIComponent(id)}/download`)}" download>下载原文件</a>${button("完成", "close", "primary")}</div>`);
}

function progressTarget(target) {
  const status = document.createElement("div");
  status.role = "status";
  status.className = "form-progress";
  target?.prepend(status);
  return status;
}

async function busy(target, progress, operation) {
  if (state.busy || state.stopped) return;
  state.busy = true;
  view.workspace.setAttribute("aria-busy", "true");
  const status = progressTarget(target);
  status.textContent = progress;
  try {
    await operation();
  } catch (error) {
    if (status.isConnected) {
      status.textContent = error.message;
      status.className = "field-error";
      status.role = "alert";
    }
    notify(error.message, "error");
  } finally {
    state.busy = false;
    view.workspace.setAttribute("aria-busy", "false");
    if (status.isConnected && status.role === "status") status.remove();
  }
}

function saveForm(form) {
  const task = form.dataset.form;
  if (state.busy) return;
  const data = readForm(form);
  remember(form);
  form.querySelectorAll(".field-error").forEach((error) => error.remove());
  if (task === "project") {
    return busy(form, "正在创建项目…", async () => {
      const project = await request("/api/projects", { title: data.title.trim(), kind: data.kind });
      adopt(project, 1);
      view.dialog.close();
      render({ focus: true });
      notify("项目已创建");
    });
  }
  if (task === "assist") {
    return busy(form, "正在请求模型…", async () => {
      const context = values(form.dataset.task);
      const project = await request(endpoint("assist"), { ...data, task: form.dataset.task, context });
      adopt(project);
      if (!state.active.ai_task) state.active.ai_task = form.dataset.task;
      view.dialog.close();
      render();
      notify("模型草稿已生成");
    });
  }
  if (task === "model") {
    for (const key of ["alpha_min", "alpha_max", "tolerance"]) data[key] = Number(data[key]);
  }
  const next = { assessment: 2, model: 3, review: 4 }[task];
  return busy(form, "正在更新本次会话…", async () => {
    const project = await request(endpoint(task), data);
    state.drafts.delete(draftKey(task));
    adopt(project, next);
    render({ focus: task !== "review" });
    if (task === "review") notify("写作审查已更新至本次会话");
  });
}

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",", 2)[1]);
    reader.onerror = () => reject(new Error(`无法读取 ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function uploadFiles(files) {
  const list = [...files];
  if (!state.active || !list.length) return;
  remember(view.main.querySelector("form[data-draft]"));
  return busy(view.main.querySelector("#material-input")?.parentElement, "正在导入材料…", async () => {
    let imported = 0;
    const errors = [];
    for (const file of list) {
      try {
        const project = await request(endpoint("documents"), { name: file.name, content_base64: await toBase64(file) });
        adopt(project);
        imported++;
      } catch (error) { errors.push(`${file.name}：${error.message}`); }
    }
    render();
    if (errors.length) notify(errors.join("；"), "error");
    else notify(`已导入 ${imported} 份材料`);
  });
}

function setScreen(stage) {
  if (state.busy || !state.active || stage > state.active.stage || stage === state.screen) return;
  remember(view.main.querySelector("form[data-draft]"));
  state.screen = stage;
  render({ focus: true });
}

function actions(control) {
  switch (control.dataset.action) {
    case "new": return newDialog();
    case "about": return aboutDialog();
    case "clear-session":
      if (!window.confirm("清空本次会话？未导出的输入、附件和结果将移除。")) break;
      return request("/api/session/leave", {}).then(() => { purgeSession(); location.replace(location.pathname); }).catch(error => notify(error.message, "error"));
    case "assist":
      remember(view.main.querySelector("form[data-draft]"));
      return assistDialog();
    case "close": return view.dialog.close();
    case "upload-key":
      if (control.tagName !== "LABEL") return document.querySelector("#material-input")?.click();
      break;
    case "new-demo":
      return busy(control.parentElement, "正在创建算例…", async () => {
        adopt(await request("/api/projects", { title: "", kind: "demo" }), 1);
        render({ focus: true });
      });
    case "run":
      return busy(control.closest("section"), "正在计算、冻结参数并验证留出点…", async () => {
        adopt(await request(endpoint("run"), {}), 4);
        render({ focus: true });
        notify("数值验收已完成");
      });
    case "to-model": return setScreen(2);
    case "to-review": return setScreen(4);
    case "use-draft": {
      const fieldName = control.dataset.task === "assessment" ? "notes" : "summary";
      const input = document.querySelector(`#field-${fieldName}`);
      if (input && state.active.ai_draft) {
        input.value = `${input.value.trim() ? `${input.value.trim()}\n\n` : ""}${state.active.ai_draft}`;
        remember(input.form);
        input.focus();
        notify("草稿已追加，确认后用于本次项目");
      }
      break;
    }
    case "shutdown":
      if (!window.confirm("退出并清空会话？请先导出需要保留的结果。")) break;
      return busy(view.dialog.querySelector(".dialog-inner"), "正在退出…", async () => {
        await request("/api/shutdown", {});
        view.dialog.close();
        purgeSession();
        state.stopped = true;
        render();
      });
  }
}

document.addEventListener("click", (event) => {
  const control = event.target.closest("[data-action], [data-stage], [data-project], [data-doc], [data-remove-doc]");
  if (!control || (state.stopped && control.dataset.action !== "close")) return;
  if (state.busy && control.dataset.action !== "close") return;
  if (control.dataset.stage) return setScreen(Number(control.dataset.stage));
  if (control.dataset.project && control.dataset.project !== state.active?.id) {
    window.StudioUI?.remember();
    remember(view.main.querySelector("form[data-draft]"));
    return busy(view.main, "正在切换项目…", async () => { await loadProjects(control.dataset.project); render({ focus: true }); });
  }
  if (control.dataset.doc) return previewDocument(control.dataset.doc);
  if (control.dataset.removeDoc) {
    const doc = state.active.documents.find((item) => item.id === control.dataset.removeDoc);
    if (!doc || !window.confirm(`移除材料「${doc.name}」？`)) return;
    remember(view.main.querySelector("form[data-draft]"));
    return busy(control.closest("section"), "正在移除材料…", async () => {
      adopt(await request(endpoint(`documents/${encodeURIComponent(doc.id)}/remove`), {}));
      render();
      notify("材料已移除");
    });
  }
  actions(control);
});

document.addEventListener("submit", (event) => {
  if (!event.target.matches("form[data-form]")) return;
  event.preventDefault();
  saveForm(event.target);
});

document.addEventListener("change", async (event) => {
  const input = event.target;
  if (input.id === "material-input") return uploadFiles(input.files);
  if (input.id === "plot-diameter") {
    state.selectedDiameter = Number(input.value);
    paintChart();
  }
  if (input.dataset.csvTarget && input.files.length) {
    try {
      const text = (await input.files[0].text()).replace(/^\uFEFF/, "");
      const editor = document.querySelector(`#field-${input.dataset.csvTarget}`);
      editor.value = text;
      remember(editor.form);
      notify(`已载入 ${input.files[0].name}`);
    } catch { notify("无法读取 CSV 文件", "error"); }
  }
});

document.addEventListener("keydown", (event) => {
  if (!["Enter", " "].includes(event.key)) return;
  const action = event.target.dataset.action;
  if (action === "upload-key" || action === "csv-key") {
    event.preventDefault();
    document.getElementById(event.target.dataset.input || "material-input")?.click();
  }
});

for (const type of ["dragover", "dragleave", "drop"]) {
  view.main.addEventListener(type, (event) => {
    const drop = event.target.closest(".drop-target");
    if (!drop) return;
    event.preventDefault();
    if (type === "dragover") drop.classList.add("dragging");
    else drop.classList.remove("dragging");
    if (type === "drop") uploadFiles(event.dataTransfer.files);
  });
}

function purgeSession() {
  state.drafts.clear(); state.active = null; state.projects = []; state.chart = null;
  state.resize?.disconnect(); state.resize = null;
  window.StudioUI?.clearSession();
  window.ReaderUI?.clearSession();
  window.PaperUI?.clearSession();
  view.main.replaceChildren(); view.dialog.replaceChildren(); view.rail.replaceChildren(); view.masthead.replaceChildren();
  clearTimeout(state.noticeTimer); view.notification.textContent = ""; view.notification.hidden = true;
}

window.addEventListener("pagehide", () => {
  if (!state.stopped) fetch("/api/session/leave", { method: "POST", keepalive: true,
    headers: { "Content-Type": "application/json", "X-Harness-Token": token, "X-Harness-Session": session }, body: "{}" }).catch(() => {});
  purgeSession();
});
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
setInterval(() => { if (!state.stopped) request("/api/session/ping", {}).catch(() => {}); }, 20000);

loadProjects().then(() => render()).catch((error) => {
  headerMarkup();
  view.workspace.setAttribute("aria-busy", "false");
  view.main.innerHTML = `<section class="card load-error"><h1>工作区未打开</h1><p>${esc(error.message)}</p><p>请确认工作台正在运行，再刷新浏览器。</p></section>`;
});
