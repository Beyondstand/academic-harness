"use strict";

window.StudioUI = (() => {
  const names = { paper: "文献复现", home: "总览", reader: "文献阅读", research: "研究与文献", writing: "写作优化", peer: "评审与修订", numeric: "标量验算" };
  const local = new Map();
  let currentCredentials = null;
  const key = () => `${state.active?.id}:${state.mode}`;
  const studio = () => state.active.studio;
  const api = (action, body = {}) => request(endpoint(`studio/${action}`), body);
  const get = (section) => ({ ...studio()[section], ...local.get(`${state.active.id}:${section}`) });
  const control = (label, action, primary = false, extra = "") => `<button type="button" class="button ${primary ? "primary" : ""}" data-studio-action="${action}" ${extra}>${label}</button>`;
  const select = (name, value, options) => `<select name="${name}" id="studio-${name}">${Object.entries(options).map(([v, label]) => `<option value="${esc(v)}" ${v === value ? "selected" : ""}>${esc(label)}</option>`).join("")}</select>`;
  const text = (label, name, value, rows = 3, help = "") => `<div class="field"><label for="studio-${name}">${label}</label><textarea id="studio-${name}" name="${name}" rows="${rows}">${esc(value)}</textarea>${help ? `<p class="field-help">${help}</p>` : ""}</div>`;
  const link = (kind, label, query = "") => `<a class="button" href="${endpoint(`export/${kind}`)}${query}" download>${label}</a>`;
  const title = (name, description) => `<div class="page-title"><div><h1 id="scene-heading" tabindex="-1">${name}</h1><p>${description}</p></div></div>`;
  const table = (headers, rows) => `<div class="studio-table"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;

  function navigation() {
    return `<nav class="studio-nav" aria-label="工作区">${Object.entries(names).map(([id, name]) => `<button type="button" data-studio-mode="${id}" ${state.mode === id ? 'aria-current="page"' : ""}>${icon(id)}<span>${name}</span></button>`).join("")}</nav>`;
  }

  function icon(id) {
    if (id === 'paper') id = 'numeric';
    const paths = { home: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
      research: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5Zm0 13A2.5 2.5 0 0 1 6.5 16H20M8 7h8M8 11h5"/>',
      reader: '<path d="M12 5v16M12 5C9 2 5 2 2 4v15c3-2 7-2 10 2 3-4 7-4 10-2V4c-3-2-7-2-10 1Z"/>',
      writing: '<path d="m15 4 5 5-11 11-6 1 1-6ZM12 7l5 5M16 3l1-1 5 5-1 1"/>',
      peer: '<path d="M20 11v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9M8 11l4 4L22 5"/>',
      numeric: '<path d="M3 3v18h18M6 16c4 0 4-11 8-11s3 8 7 8"/>' };
    return `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[id] || paths.home}</svg>`;
  }

  function rememberStudio() {
    const form = view.main.querySelector("form[data-studio-form]");
    if (!form || !state.active) return;
    const section = form.dataset.studioForm;
    const data = Object.fromEntries(new FormData(form));
    if (section === "peer") data.revisions = revisionsFromDom();
    local.set(`${state.active.id}:${section}`, data);
  }

  function auditMarkup(w) {
    if (!w.audit) return `<p class="muted">更新原稿后运行本地审查，查看表达线索和主张证据定位。</p>`;
    return `<p>${w.audit.paragraph_count} 个段落 · ${w.audit.findings.length} 条表达线索 · ${w.audit.claims.length} 条待核对主张</p>
      ${w.audit.findings.length ? table(["位置", "类型", "建议"], w.audit.findings.map(f => `<tr><td>段 ${f.paragraph}</td><td>${esc(f.pattern)}<br><span class="small muted">${esc(f.excerpt)}</span></td><td>${esc(f.suggestion)}</td></tr>`)) : '<p class="muted">规则扫描未发现所列模式，仍请核对语义与证据。</p>'}
      <details><summary>证据定位和文稿检查清单</summary>${w.audit.claims.map(c => `<p><strong>段 ${c.paragraph}</strong> ${esc(c.claim)}<br><span class="muted">${esc(c.status)}</span></p>`).join("")}<ul>${w.audit.checklist.map(c => `<li>${esc(c)}</li>`).join("")}</ul></details>`;
  }

  function validationMarkup(w) {
    if (!w.validation) return "";
    const v = w.validation;
    return `<div class="studio-validation ${v.passed ? "valid" : "invalid"}"><strong>${v.passed ? "保护检查通过，请作者核对语义" : "保护检查有待修正项"}</strong>
      ${v.checks.map(c => `<p>${c.passed ? "✓" : "!"} ${esc(c.name)}${!c.passed ? `<span class="small"> ${esc(JSON.stringify(c.missing || c.before || []))} → ${esc(JSON.stringify(c.added || c.after || []))}</span>` : ""}</p>`).join("")}</div>
      <details><summary>逐行差异</summary><pre class="studio-pre">${esc(v.diff || "原稿与候选稿一致。")}</pre></details>`;
  }

  function writingPage() {
    const w = get("writing"), saved = studio().writing;
    const types = { paper: "论文", thesis: "学位论文", rebuttal: "审稿回复", proposal: "一般基金申请", nsf: "NSF 申请", nih: "NIH Specific Aims" };
    return title("学术写作优化", "先审查表达和证据，再改写并核对数字、公式、引用与作者语气。") + `
      <form data-studio-form="writing" class="studio-writing">
        <section class="card form-stack">
          <div class="studio-grid"><div class="field"><label for="studio-document_type">文稿类型</label>${select("document_type", w.document_type, types)}</div>
            ${text("目标期刊或资助机构", "venue", w.venue, 1)}</div>
          ${text("原稿", "source", w.source, 12, "段落以空行分开。保留引文标记和公式。原生 Word 公式需对照原文件补齐。")}
          <div class="studio-actions">${control("载入合成示例", "writing-example")}
            <label class="button studio-file">导入文稿<input type="file" data-studio-file="manuscript" accept=".txt,.md,.pdf,.docx"></label></div>
          <details><summary>作者语气、术语和证据</summary>
            ${text("作者以往文字样本", "voice_sample", w.voice_sample, 4)}
            ${text("保持原样的术语或符号", "terms", w.terms, 3, "每行一项。专有术语、命名方法和符号按原文保留。")}
            ${text("结果依据和来源定位", "evidence", w.evidence, 4, "列出图表、统计、引用和可行性依据。申请书可填前期结果和风险备选。")}</details>
          <div class="studio-actions"><button type="submit" class="button">更新原稿和设置</button>${control("本地审查", "writing-audit", true)}${control("请求模型改写", "writing-model")}</div>
        </section>
        <section class="card form-stack">
          <h2>${saved.accepted_text ? "已采用的改写稿" : "候选改写稿"}</h2>
          ${text("编辑并对照改写", "revised", w.revised, 16)}
          <div class="studio-actions">${control("核对保护项", "writing-check", true)}${control("核对后采用", "writing-accept")}${link("writing", "导出优化报告")}</div>
          ${validationMarkup(saved)}
          ${saved.voice_notes ? `<p class="notice">${esc(saved.voice_notes)}</p>` : ""}
          ${saved.changes.length ? `<details><summary>修改说明 ${saved.changes.length} 项</summary>${table(["位置", "类型", "原因"], saved.changes.map(c => `<tr><td>${esc(c.location)}</td><td>${esc(c.pattern)}</td><td>${esc(c.reason)}</td></tr>`))}</details>` : ""}
          ${(saved.evidence_notes || []).map(s => `<p class="notice caution">${esc(s)}</p>`).join("")}
          ${saved.history.length ? `<details><summary>版本记录 ${saved.history.length}</summary>${saved.history.map((h, index) => `<div class="studio-version"><span>${esc(h.time)} · ${h.validation?.passed ? "保护项通过" : "保护项待核对"}</span>${control("载入候选版本", "writing-restore", false, `data-index="${index}"`)}</div>`).join("")}</details>` : ""}
        </section>
      </form>
      <section class="card studio-audit"><h2>本地审查记录</h2>${auditMarkup(saved)}</section>`;
  }

  const decisions = { pending: "待审", include: "纳入", exclude: "排除", uncertain: "待定" };
  const phases = { ta: "题录摘要", ft: "全文" };
  function finalDecision(source, phase) {
    const entries = source.decisions[phase];
    if (["include", "exclude"].includes(entries.adjudication?.decision)) return decisions[entries.adjudication.decision];
    if (entries.a?.decision === entries.b?.decision && ["include", "exclude"].includes(entries.a?.decision)) return decisions[entries.a.decision];
    return entries.a && entries.b && entries.a.decision !== "pending" && entries.b.decision !== "pending" ? "待裁决" : "待审";
  }

  function sourceMarkup(source) {
    const status = { metadata_match: "DOI 与题名一致", metadata_mismatch: "DOI 对应题名不同" }[source.verification?.status] || "元数据待核验";
    return `<details class="studio-source"><summary><strong>${esc(source.title)}</strong><span>${esc(source.year || "年份待补")} · ${esc(source.id)}</span></summary>
      <p>${esc(source.authors || "作者待补")} · ${esc(source.journal || "来源待补")}</p><p class="mono small">${esc(source.doi)}</p><p class="notice">${status}。全文是否支持主张请核对定位。</p>
      ${source.verification?.metadata ? `<p>Crossref 题名 ${esc(source.verification.metadata.title)}</p>` : ""}
      <pre class="studio-pre">${esc(source.abstract || "未提供摘要。")}</pre>
      <div class="studio-actions">${control("编辑书目", "edit-source", false, `data-id="${source.id}"`)}${control("核验 DOI", "verify-doi", false, `data-id="${source.id}" ${source.doi ? "" : "disabled"}`)}${control("记录筛选决定", "screen-source", false, `data-id="${source.id}"`)}</div>
      <p class="small">题录摘要 ${finalDecision(source, "ta")} · 全文 ${finalDecision(source, "ft")} · 定位 ${esc(source.locator || "待补")}</p>
      ${["ta", "ft"].map(phase => Object.entries(source.decisions[phase]).map(([reviewer, value]) => `<p class="small muted">${phases[phase]} / ${{ a: "核查者 A", b: "核查者 B", adjudication: "裁决" }[reviewer]} · ${decisions[value.decision]} · ${esc(value.reason)}</p>`).join("")).join("")}</details>`;
  }

  function jobCard(family, destination) {
    const modes = state.active.studio_status.modes[family];
    return `<div class="studio-actions"><label class="studio-job-label">辅助任务 ${select(`mode-${family}`, Object.keys(modes)[0], modes)}</label>${control("配置服务并生成", "job-model", true, `data-family="${family}"`)}</div>
      <p class="small muted">主动请求后发送本项目相关材料。结果在本次会话内作为可编辑草稿。</p>
      ${destination ? `<details open><summary>最近的辅助草稿</summary><pre class="studio-pre">${esc(destination)}</pre></details>` : ""}`;
  }

  function researchPage() {
    const r = get("research"), saved = studio().research, stats = state.active.studio_status.prisma;
    const labels = { identified: "导入记录", duplicates: "重复", unique: "去重后", ta_pending: "题录待审", ta_conflict: "题录冲突", ta_excluded: "题录排除", sought_fulltext: "进入全文", ft_pending: "全文待审", ft_conflict: "全文冲突", ft_excluded: "全文排除", included: "最终纳入" };
    return title("研究与文献", "记录研究问题、检索和筛选规则，将来源与论文主张对应。") + `
      <div class="studio-research-grid"><section class="card"><h2>研究计划与筛选规则</h2>
        <form class="form-stack" data-studio-form="research">
          ${text("研究问题", "question", r.question, 3)}${text("方法与可证伪条件", "method", r.method, 3)}
          <div class="studio-grid">${text("目标期刊或读者", "venue", r.venue, 2)}${text("检索词", "keywords", r.keywords, 2)}</div>
          <details ${saved.protocol_confirmed ? "open" : ""}><summary>系统综述筛选规则</summary>${text("纳入条件", "inclusion", r.inclusion, 3)}${text("排除条件", "exclusion", r.exclusion, 3)}
            <p class="notice">${saved.protocol_confirmed ? "当前规则已确认。修改研究问题或条件后，既有决定会归档并等待重新筛选。" : "确认规则后可记录双人筛选和冲突裁决。"}</p>
            ${control("确认本次筛选规则", "confirm-protocol")}</details>
          ${text("研究笔记与证据缺口", "notes", r.notes, 4)}${text("研究或论文草稿", "draft", r.draft, 8)}
          <div class="studio-actions"><button class="button primary" type="submit">更新研究计划</button>${link("research", "导出研究报告")}</div>
        </form>
        <div class="studio-separator">${jobCard("research", "")}${jobCard("draft", "")}</div>
      </section>
      <section class="card"><h2>文献库</h2>
        <div class="studio-actions"><label class="button studio-file">导入 RIS、NBIB 或 CSV<input type="file" data-studio-file="literature" accept=".ris,.nbib,.csv"></label>${control("添加一条文献", "add-source")}</div>
        <form class="studio-search" data-studio-search><label class="sr-only" for="crossref-query">Crossref 检索词</label><input id="crossref-query" name="query" placeholder="输入题名或检索词"><button type="submit" class="button">检索 Crossref</button></form>
        <p class="small muted">仅检索词发送到 Crossref。元数据存在与全文支持关系分别核对。</p>
        ${saved.search_results.length ? `<details open><summary>检索结果 ${saved.search_results.length}</summary>${saved.search_results.map((s, i) => `<div class="studio-search-result"><strong>${esc(s.title)}</strong><p>${esc(s.year)} · ${esc(s.authors)}</p>${control("加入文献库", "add-search", false, `data-index="${i}"`)}</div>`).join("")}</details>` : ""}
        ${saved.sources.map(sourceMarkup).join("") || '<p class="empty-state">导入书目或手动记录来源后，可比对 DOI 并记录双人筛选。</p>'}
      </section></div>
      <section class="card"><h2>筛选计数与书目导出</h2><div class="studio-counts">${Object.entries(stats).map(([k, v]) => `<div><strong>${v}</strong><span>${labels[k]}</span></div>`).join("")}</div>
        <div class="studio-actions">${link("literature", "筛选记录 CSV")}${link("prisma", "PRISMA 计数 JSON")}${link("included-ris", "纳入文献 RIS")}
          ${["apa", "ieee", "vancouver", "chicago", "mla"].map(style => link("bibliography", `${style.toUpperCase()} 书目草稿`, `?style=${style}`)).join("")}</div>
        <details><summary>检索及导入过程</summary>${saved.searches.map(s => `<p>${esc(s.time)} · ${esc(s.query)} · ${s.count} 条</p>`).join("")}${saved.imports.map(e => `<p>${esc(e.origin)} · 新增 ${e.added} / 重复 ${e.duplicates}</p>`).join("")}</details>
      </section>`;
  }

  function revisionsFromDom() {
    return [...view.main.querySelectorAll("[data-revision-row]")].map(row => Object.fromEntries([...row.querySelectorAll("[data-column]")].map(input => [input.dataset.column, input.value])));
  }

  function revisionRow(row) {
    const cols = ["comment", "action", "evidence"];
    return `<tr data-revision-row><td><input type="hidden" data-column="id" value="${esc(row.id || "")}"><textarea data-column="comment" aria-label="审查意见" rows="3">${esc(row.comment || "")}</textarea></td>
      ${cols.slice(1).map(col => `<td><textarea data-column="${col}" aria-label="${col === "action" ? "修改及位置" : "验收证据"}" rows="3">${esc(row[col] || "")}</textarea></td>`).join("")}
      <td><select data-column="status" aria-label="修订状态">${Object.entries({ open: "待处理", addressed: "已修改待验收", verified: "验收通过", deferred: "延期并说明" }).map(([v, name]) => `<option value="${v}" ${row.status === v ? "selected" : ""}>${name}</option>`).join("")}</select>
        ${control("移除此行", "remove-revision")}</td></tr>`;
  }

  function peerPage() {
    const p = get("peer"), stages = state.active.studio_status.stages;
    return title("评审与修订", "按意见、稿件位置和证据验收修改，保留研究全过程的确认依据。") + `
      <section class="card"><form class="form-stack" data-studio-form="peer">
        ${text("待审稿件", "manuscript", p.manuscript, 10)}<div class="studio-actions">${control("从采用的改写或研究草稿载入", "peer-load")}</div>
        ${text("已有审稿意见", "feedback", p.feedback, 6)}
        <details><summary>AI 使用声明的事实记录</summary>${text("工具、模型、用途与人工核查", "disclosure", p.disclosure, 4, "据实际情况填写。可在研究页选择 AI 协作披露任务起草声明。")}</details>
        <h2>修订追踪矩阵</h2>${table(["意见", "修改及位置", "验收证据", "状态"], (p.revisions || []).map(revisionRow))}
        <div class="studio-actions">${control("添加修订意见", "add-revision")}<button class="button primary" type="submit">更新稿件与修订</button>${link("peer", "导出评审报告")}</div>
      </form><div class="studio-separator">${jobCard("peer", studio().peer.model_report)}<p class="notice">模型评审为辅助意见，当前未经 gold set 校准。每条修改以稿件和证据验收。</p></div></section>
      <section class="card"><details><summary>Gold set 校准统计</summary><p>提供独立判断与标准答案的 CSV，列为 expected、observed。1 表示存在问题，0 表示无问题。该统计仅在本次会话内处理。</p>
        <form data-studio-calibration class="form-stack">${text("校准记录 CSV", "calibration", "expected,observed\n", 5)}<button class="button" type="submit">计算 FNR 与 FPR</button></form>
        ${studio().peer.calibration ? `<pre class="studio-pre">${esc(JSON.stringify(studio().peer.calibration, null, 2))}</pre>` : ""}</details></section>
      <section class="card"><h2>阶段检查点</h2><p class="muted">可按任务范围使用。每次确认记录材料摘要，相关内容变更后会提示重新核对。</p>
        <div class="studio-checkpoints">${stages.map(s => `<div><span><strong>${esc(s.name)}</strong><small>${{ pending: "待记录", confirmed: "已确认", stale: "材料已变更，需复核", skipped: "已记录跳过理由" }[s.state]}</small>${s.note ? `<p>${esc(s.note)}</p>` : ""}</span>${control("记录确认", "checkpoint", false, `data-id="${s.id}"`)}</div>`).join("")}</div>
        <details><summary>当前证据核查</summary>${state.active.studio_status.integrity.checks.map(c => `<p><strong>${esc(c.name)}</strong> · ${{ recorded: "已记录", checked: "已核对", pending: "待核验" }[c.status]}<br>${esc(c.detail)}</p>`).join("")}</details>
        <div class="studio-actions">${link("process", "导出过程记录")}${link("project", "完整项目 JSON")}</div>
      </section>`;
  }

  function page(mode) {
    if (mode === "reader") return ReaderUI.page();
    return ({ writing: writingPage, research: researchPage, peer: peerPage }[mode])();
  }

  async function save(section) {
    rememberStudio();
    const draft = local.get(`${state.active.id}:${section}`) || get(section);
    const project = await api(`${section}/save`, draft);
    local.delete(`${state.active.id}:${section}`);
    adopt(project);
    return project;
  }

  async function perform(action, data = {}, saveSection = null) {
    return busy(view.main, "正在处理…", async () => {
      if (saveSection) await save(saveSection);
      adopt(await api(action, data));
      render();
      notify(studio().notice);
    });
  }

  function modelDialog(action, options = {}) {
    rememberStudio();
    dialogMarkup("连接模型服务", `<p>将本任务原稿、作者样本、相关材料摘录和证据记录发送到配置的服务，生成待核对草稿。密钥用于当前请求。</p>
      <form class="form-stack" data-studio-remote="${action}">
        <label>服务地址<input name="endpoint" type="url" required placeholder="http://127.0.0.1:11434/v1"></label>
        <label>模型名称<input name="model" required></label><label>API 密钥<input name="api_key" type="password" autocomplete="off"></label>
        ${Object.entries(options).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join("")}
        <button class="button primary" type="submit">发送并生成</button></form>`);
    if (currentCredentials) {
      view.dialog.querySelector('[name="endpoint"]').value = currentCredentials.endpoint;
      view.dialog.querySelector('[name="model"]').value = currentCredentials.model;
    }
  }

  function sourceDialog(source = {}) {
    dialogMarkup(source.id ? "编辑书目" : "添加文献来源", `<form class="form-stack" data-studio-source>
      ${source.id ? `<input type="hidden" name="id" value="${source.id}">` : ""}
      ${text("题名", "title", source.title || "", 2)}${text("作者", "authors", source.authors || "", 1, "多位作者以分号分隔。")}
      <div class="studio-grid">${text("年份", "year", source.year || "", 1)}${text("DOI（可选）", "doi", source.doi || "", 1)}</div>
      ${text("期刊或来源", "journal", source.journal || "", 1)}${text("摘要", "abstract", source.abstract || "", 4)}${text("文件及页码定位", "locator", source.locator || "", 2)}
      <button type="submit" class="button primary">${source.id ? "更新书目" : "加入文献库"}</button></form>`);
  }

  function screeningDialog(id) {
    const s = studio().research.sources.find(source => source.id === id);
    dialogMarkup("记录筛选决定", `<p>${esc(s.title)}</p><p class="notice">核查者 A、B 独立阅读材料后记录决定。冲突由裁决者结合规则处理。</p>
      <form class="form-stack" data-studio-screen><input type="hidden" name="id" value="${id}">
        <div class="field"><label for="studio-phase">阶段</label>${select("phase", "ta", phases)}</div><div class="field"><label for="studio-reviewer">记录角色</label>${select("reviewer", "a", { a: "核查者 A", b: "核查者 B", adjudication: "冲突裁决" })}</div>
        <div class="field"><label for="studio-decision">决定</label>${select("decision", "pending", decisions)}</div>${text("依据及排除代码", "reason", "", 3)}${text("全文文件及页码定位", "locator", s.locator, 2)}
        <button class="button primary" type="submit">确认筛选记录</button></form>`);
  }

  document.addEventListener("input", event => {
    if (event.target.closest("form[data-studio-form]")) rememberStudio();
  });

  document.addEventListener("click", event => {
    const mode = event.target.closest("[data-studio-mode]");
    if (mode && !state.busy) {
      rememberStudio(); rememberLegacy(); state.mode = mode.dataset.studioMode; render({ focus: true }); return;
    }
    const node = event.target.closest("[data-studio-action]");
    if (!node || state.busy) return;
    const action = node.dataset.studioAction;
    if (action === "writing-example") return perform("writing/example");
    if (action === "writing-audit") return perform("writing/audit", {}, "writing");
    if (action === "writing-check") return perform("writing/check", {}, "writing");
    if (action === "writing-accept") return perform("writing/accept", {}, "writing");
    if (action === "writing-restore") return perform("writing/restore", { index: Number(node.dataset.index) });
    if (action === "writing-model") return modelDialog("writing/rewrite");
    if (action === "confirm-protocol") return perform("research/protocol", {}, "research");
    if (action === "add-source") return sourceDialog();
    if (action === "edit-source") return sourceDialog(studio().research.sources.find(s => s.id === node.dataset.id));
    if (action === "screen-source") return screeningDialog(node.dataset.id);
    if (action === "verify-doi") return perform("research/verify", { id: node.dataset.id });
    if (action === "add-search") return perform("research/import", { record: studio().research.search_results[Number(node.dataset.index)], name: "Crossref 检索选入" });
    if (action === "job-model") {
      const family = node.dataset.family;
      return modelDialog("job", { family, mode: document.querySelector(`#studio-mode-${family}`).value });
    }
    if (action === "add-revision") {
      const body = view.main.querySelector("[data-studio-form=peer] tbody");
      body.insertAdjacentHTML("beforeend", revisionRow({ status: "open" })); rememberStudio(); return;
    }
    if (action === "remove-revision") { node.closest("tr").remove(); rememberStudio(); return; }
    if (action === "peer-load") {
      const w = studio().writing;
      const source = w.accepted_text || studio().research.draft;
      if (!source) return notify("请先采用改写稿，或在研究页更新草稿。", "error");
      document.querySelector("#studio-manuscript").value = source; rememberStudio(); return;
    }
    if (action === "checkpoint") {
      const stage = state.active.studio_status.stages.find(s => s.id === node.dataset.id);
      dialogMarkup(esc(stage.name), `<form class="form-stack" data-studio-checkpoint><input type="hidden" name="stage" value="${stage.id}">
        <div class="field"><label for="studio-state">确认类型</label>${select("state", "confirmed", { confirmed: "已复核当前材料", skipped: "按任务范围跳过并记录原因" })}</div>
        ${text("确认依据或跳过原因", "note", stage.note, 4)}<button type="submit" class="button primary">确认检查点</button></form>`);
    }
  });

  function rememberLegacy() { remember(view.main.querySelector("form[data-draft]")); }

  document.addEventListener("submit", event => {
    const form = event.target;
    if (form.dataset.studioForm) {
      event.preventDefault();
      return busy(form, "正在更新本次会话…", async () => { await save(form.dataset.studioForm); render(); notify("记录已更新至本次会话"); });
    }
    if (form.hasAttribute("data-studio-remote")) {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      currentCredentials = { endpoint: data.endpoint, model: data.model };
      return busy(form, "正在请求模型…", async () => {
        const action = form.dataset.studioRemote;
        await save(state.mode === "writing" ? "writing" : state.mode === "peer" ? "peer" : "research");
        if (action === "writing/rewrite") adopt(await api("writing/audit"));
        adopt(await api(action, data));
        local.delete(key()); view.dialog.close(); render(); notify(studio().notice);
      });
    }
    const routes = [["data-studio-source", "research/import"], ["data-studio-screen", "research/screen"], ["data-studio-checkpoint", "pipeline/confirm"], ["data-studio-search", "research/search"]];
    if (form.hasAttribute("data-studio-calibration")) {
      event.preventDefault();
      return perform("peer/calibration", { text: new FormData(form).get("calibration") });
    }
    for (const [attribute, action] of routes) {
      if (!form.hasAttribute(attribute)) continue;
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form));
      return busy(form, "正在处理…", async () => {
        const route = action === "research/import" && values.id ? "research/update" : action;
        adopt(await api(route, route === "research/import" ? { record: values, name: "手动录入" } : values));
        if (attribute !== "data-studio-search") view.dialog.close();
        render(); notify(studio().notice);
      });
    }
  });

  document.addEventListener("change", async event => {
    const mode = event.target.dataset.studioFile;
    const file = event.target.files?.[0];
    if (!mode || !file || state.busy) return;
    rememberStudio();
    if (mode === "manuscript" && get("writing").source && !window.confirm("载入新原稿？当前原稿将进入本次会话的版本记录。")) return;
    return busy(view.main, "正在导入…", async () => {
      if (mode === "literature") adopt(await api("research/import", { name: file.name, text: await file.text() }));
      else {
        const data = await toBase64(file);
        adopt(await request(endpoint("documents"), { name: file.name, content_base64: data }));
        const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
        const hash = [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, "0")).join("");
        const document = state.active.documents.find(d => d.sha256 === hash);
        adopt(await api("writing/import", { id: document.id }));
        local.delete(`${state.active.id}:writing`);
      }
      render(); notify(studio().notice);
    });
  });
  return { navigation, page, remember: rememberStudio, modelDialog, icon,
    clearSession() { local.clear(); currentCredentials = null; } };
})();
