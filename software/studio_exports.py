"""Export saved writing and research records without creating unsupported facts."""

import csv
from io import BytesIO, StringIO
import json
from urllib.parse import parse_qs

from documents import add_table, add_text, report_document
import literature
import scholar


DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def screening_csv(research):
    stream = StringIO(newline="")
    writer = csv.writer(stream)
    writer.writerow(("id", "title", "authors", "year", "doi", "locator", "doi_status", "ta_decision", "ft_decision", "ta_reason_a", "ta_reason_b", "ta_adjudication", "ft_reason_a", "ft_reason_b", "ft_adjudication"))
    for s in research["sources"]:
        reasons = []
        for phase in ("ta", "ft"):
            for reviewer in ("a", "b", "adjudication"):
                reasons.append(s["decisions"][phase].get(reviewer, {}).get("reason", ""))
        writer.writerow((s["id"], s["title"], s["authors"], s["year"], s["doi"], s["locator"],
                         (s.get("verification") or {}).get("status", "pending"), literature.decision(s, "ta"), literature.decision(s, "ft"), *reasons))
    return stream.getvalue().encode("utf-8-sig")


def export_studio(project, kind, query=""):
    studio = scholar.ensure(project)
    w, research, peer = studio["writing"], studio["research"], studio["peer"]
    if kind == "literature":
        return screening_csv(research), "text/csv; charset=utf-8", "文献筛选记录.csv"
    if kind == "prisma":
        record = {"counts": literature.prisma(research), "protocol": {k: research[k] for k in ("question", "inclusion", "exclusion")},
                  "searches": research["searches"], "imports": research["imports"], "note": "计数按本项目记录计算，投稿前请核对完整检索范围及全文获取情况。"}
        return json.dumps(record, ensure_ascii=False, indent=2).encode(), "application/json; charset=utf-8", "PRISMA计数.json"
    if kind == "included-ris":
        entries = []
        for s in research["sources"]:
            if literature.decision(s, "ta") == "include" and literature.decision(s, "ft") == "include":
                fields = ["TY  - JOUR", "TI  - " + s["title"], "PY  - " + s["year"], "DO  - " + s["doi"], "JO  - " + s["journal"]]
                fields += ["AU  - " + author.strip() for author in s["authors"].split(";") if author.strip()]
                fields += ["N1  - " + s["id"] + " " + s["locator"], "ER  -", ""]
                entries.append("\n".join(fields))
        return "\n".join(entries).encode("utf-8-sig"), "application/x-research-info-systems", "纳入文献.ris"
    if kind == "bibliography":
        style = parse_qs(query).get("style", ["apa"])[0]
        text = "书目格式草稿\n\n" + literature.bibliography(research["sources"], style) + "\n\n缺失字段和期刊格式需作者核对。\n"
        return text.encode("utf-8-sig"), "text/plain; charset=utf-8", f"书目草稿-{style}.txt"

    titles = {"writing": "学术写作优化报告", "research": "研究与文献报告", "peer": "评审与修订报告", "process": "研究过程记录"}
    doc = report_document(titles[kind], project["title"])
    if kind == "writing":
        if not w["source"]:
            raise ValueError("请先提供原稿。")
        doc.add_paragraph(f"文稿类型为{writing_type(w)}，目标期刊或机构为{w['venue'] or '待填写'}。本报告保留原稿、候选改写及核对记录。")
        doc.add_heading("原稿", level=1)
        add_text(doc, w["source"])
        if w["revised"]:
            doc.add_heading("已采用的改写" if w["accepted_text"] else "候选改写", level=1)
            add_text(doc, w["accepted_text"] or w["revised"])
        if w["audit"]:
            doc.add_heading("编辑线索", level=1)
            if w["audit"]["findings"]:
                add_table(doc, ("位置", "类型", "建议"), ((f"段 {f['paragraph']}", f["pattern"], f["suggestion"]) for f in w["audit"]["findings"]))
            for claim in w["audit"]["claims"]:
                doc.add_paragraph(f"段 {claim['paragraph']}  {claim['claim']}\n{claim['status']}")
        if w["validation"]:
            doc.add_heading("保护检查", level=1)
            add_table(doc, ("项目", "状态"), ((c["name"], "通过" if c["passed"] else "需修正") for c in w["validation"]["checks"]))
            doc.add_paragraph(w["validation"]["note"])
        if w["changes"]:
            doc.add_heading("修改说明", level=1)
            add_table(doc, ("位置", "修改类型", "依据"), ((c["location"], c["pattern"], c["reason"]) for c in w["changes"]))
        if w.get("evidence_notes"):
            doc.add_heading("证据待核事项", level=1)
            for item in w["evidence_notes"]:
                add_text(doc, item)
        if w["voice_notes"]:
            doc.add_heading("作者语气", level=1)
            add_text(doc, w["voice_notes"])
    elif kind == "research":
        doc.add_paragraph("本报告记录研究计划、已有来源和筛选决定。模型草稿及未核验来源请回到原文检查。")
        for key, label in (("question", "研究问题"), ("method", "方法路线"), ("inclusion", "纳入条件"), ("exclusion", "排除条件"), ("notes", "研究笔记"), ("draft", "辅助草稿")):
            if research[key]:
                doc.add_heading(label, level=1)
                add_text(doc, research[key])
        counts = literature.prisma(research)
        doc.add_heading("筛选计数", level=1)
        labels = {"identified": "导入或选入记录", "duplicates": "重复记录", "unique": "去重后记录", "ta_pending": "题录待定", "ta_conflict": "题录冲突", "ta_excluded": "题录排除", "sought_fulltext": "进入全文", "ft_pending": "全文待定", "ft_conflict": "全文冲突", "ft_excluded": "全文排除", "included": "最终纳入"}
        add_table(doc, ("计数项", "数量"), ((labels[key], value) for key, value in counts.items()))
        if research["sources"]:
            doc.add_heading("来源记录", level=1)
            for s in research["sources"]:
                doc.add_paragraph(s["id"] + "  " + s["title"])
                doc.add_paragraph(f"{s['authors']}  {s['year']}  {s['doi']}\n定位 {s['locator'] or '待补'}")
                doc.add_paragraph((s.get("verification") or {}).get("note", "书目元数据待核验。"))
    elif kind == "peer":
        doc.add_paragraph("审查采用逐项证据判断。当前模型审查未经 gold set 校准，意见需作者复核。")
        for key, label in (("feedback", "审稿意见"), ("model_report", "模型辅助审查"), ("disclosure", "AI 使用披露事实")):
            if peer[key]:
                doc.add_heading(label, level=1)
                add_text(doc, peer[key])
        if peer["revisions"]:
            doc.add_heading("修订追踪矩阵", level=1)
            states = {"open": "待处理", "addressed": "已修改待验收", "verified": "验收通过", "deferred": "延期并说明"}
            add_table(doc, ("意见", "修订与定位", "证据", "状态"), ((r["comment"], r["action"], r["evidence"], states[r["status"]]) for r in peer["revisions"]))
        if peer.get("calibration"):
            doc.add_heading("所供校准数据统计", level=1)
            calibration = peer["calibration"]
            labels = (("count", "样本数"), ("tp", "正确检出 TP"), ("tn", "正确排除 TN"),
                      ("fp", "误报 FP"), ("fn", "漏报 FN"), ("fnr", "漏报率 FNR"), ("fpr", "误报率 FPR"))
            def metric(key):
                value = calibration.get(key)
                if value is None:
                    return "不适用（分母为零）"
                return f"{value:.1%}" if key in ("fnr", "fpr") else value
            add_table(doc, ("统计项", "结果"), ((label, metric(key)) for key, label in labels))
            doc.add_paragraph(calibration.get("note", "统计按所提供数据计算，当前模型辅助审查仍需作者复核。"))
    else:
        doc.add_paragraph("每个检查点保存确认依据与材料摘要。相关材料变化后，原确认会标为需复核。")
        status = scholar.describe(project)
        states = {"pending": "待记录", "confirmed": "已确认", "skipped": "已说明跳过", "stale": "需复核", "recorded": "已记录", "checked": "已核对"}
        add_table(doc, ("阶段", "记录状态", "依据"), ((r["name"], states[r["state"]], r["note"]) for r in status["stages"]))
        doc.add_heading("当前核查记录", level=1)
        add_table(doc, ("检查项", "状态", "范围"), ((r["name"], states[r["status"]], r["detail"]) for r in status["integrity"]["checks"]))
        doc.add_heading("过程日志", level=1)
        for entry in studio["events"][-30:]:
            doc.add_paragraph(f"{entry['time']}  {entry['action']}\n{entry['detail']}")
    stream = BytesIO()
    doc.save(stream)
    return stream.getvalue(), DOCX, titles[kind] + ".docx"


def writing_type(writing):
    from writing import TYPES
    return TYPES[writing["document_type"]]
