"""Evidence-bound academic editing with explicit conservation checks."""

from collections import Counter
from difflib import unified_diff
from itertools import islice
import re


TYPES = {"paper": "论文", "thesis": "学位论文", "rebuttal": "审稿回复", "proposal": "一般基金申请", "nsf": "NSF 申请", "nih": "NIH Specific Aims"}
FIELDS = ("source", "revised", "document_type", "venue", "voice_sample", "terms", "evidence")
NUMBER = re.compile(r"(?<![A-Za-z0-9_])[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?%?")
CITATION = re.compile(r"\\cite\w*\{[^}]+\}|\[\d+(?:\s*[,;–-]\s*\d+)*\]|\([A-Z][^()\n]{0,70},?\s+(?:19|20)\d{2}[a-z]?\)|10\.\d{4,9}/[^\s<>]+")
EQUATION = re.compile(r"\$\$[\s\S]*?\$\$|(?<!\$)\$(?!\$)[^$\n]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|^[^\n]{0,150}\b\w+\s*=\s*[^\n]+$", re.MULTILINE)
CATALOG = (
    ("套话", r"\b(?:it is worth noting that|it should be emphasized that|in order to|serves as)\b|值得注意的是|众所周知|不言而喻", "直接表达实际研究对象或结论。"),
    ("宣传式措辞", r"\b(?:groundbreaking|revolutionary|pivotal|seamless|tapestry|delve|foster)\b|开创性|革命性|划时代|具有里程碑意义", "用可定位的方法、结果或适用范围说明意义。"),
    ("泛化与因果强度", r"\b(?:prove[sd]?|guarantee[sd]?|universally|all prior approaches)\b|完全证明|彻底解决|所有工况|普遍适用|必然导致", "对照研究设计与证据，核对主张是否越过适用条件。"),
    ("显著性用语", r"\bsignificantly\b|显著优于|显著提高", "核对效应量、检验方法和统计依据。"),
    ("笼统规模", r"\b(?:extensive|comprehensive|numerous|a wide range of)\b|大量实验|广泛实验|多种场景", "用已提供的样本、工况和数据来源明确范围。"),
    ("首次性主张", r"\b(?:for the first time|to the best of our knowledge|novel)\b|首次提出|首创", "与最接近的工作比较，记录真实检索依据。"),
    ("模板式开场", r"\b(?:in recent years|with the rapid development|despite recent advances)\b|近年来|随着.+?的快速发展", "从具体问题、已知局限或研究缺口开始。"),
    ("含糊程度", r"\b(?:somewhat|relatively|to some extent|fairly)\b|相对较好|某种程度上", "用已有数值界定程度，或删去无信息的修饰语。"),
    ("破折号", r"—{1,2}", "核对是否为句间插入语，改写时保留原有区间与符号含义。"),
    ("贡献列表空泛", r"(?:novel method|extensive experiments|strong results|创新方法.{0,20}大量实验)", "每项贡献对应具体方法、结果或可交付数据。"),
)


def defaults():
    return {**dict.fromkeys(FIELDS, ""), "document_type": "paper", "audit": None, "validation": None,
            "accepted_text": "", "accepted_at": "", "changes": [], "voice_notes": "", "history": []}


def fields(data):
    result = {}
    for key in FIELDS:
        value = data.get(key, "paper" if key == "document_type" else "")
        limit = 60_000 if key in {"source", "revised"} else 12_000
        if not isinstance(value, str) or len(value) > limit:
            raise ValueError(f"写作字段 {key} 过长或格式无效。")
        result[key] = value.strip()
    if result["document_type"] not in TYPES:
        raise ValueError("请选择文稿类型。")
    terms = [t.strip() for t in result["terms"].splitlines() if t.strip()]
    if len(terms) > 100 or any(len(t) > 200 for t in terms):
        raise ValueError("保护术语最多 100 项，每项不超过 200 字符。")
    return result


def paragraphs(text):
    return [part.strip() for part in re.split(r"\n\s*\n", text.strip()) if part.strip()]


def audit(writing):
    source = writing["source"]
    if not source:
        raise ValueError("请先粘贴或载入原稿。")
    findings, claims = [], []
    for index, paragraph in enumerate(paragraphs(source), 1):
        for category, pattern, fix in CATALOG:
            match = re.search(pattern, paragraph, re.IGNORECASE)
            if match:
                findings.append({"paragraph": index, "pattern": category, "excerpt": match.group(), "suggestion": fix})
        sentences = [s.strip() for s in re.split(r"(?<=[。！？!?])|(?<=[.!?])\s+(?=[A-Z])", paragraph) if s.strip()]
        for sentence in sentences:
            if len(sentence.split()) > 32 or len(sentence) > 150:
                findings.append({"paragraph": index, "pattern": "句子偏长", "excerpt": sentence[:110], "suggestion": "检查从句和重复信息，每句承载一个主要判断。"})
            if re.search(r"\b(?:results?|improv\w*|outperform\w*|robust\w*|show\w*|prove\w*)\b|结果|提高|优于|证明|实验", sentence, re.I):
                located = bool(CITATION.search(sentence) or re.search(r"\b(?:Table|Figure|Fig\.|Section)\s*\w+|[图表]\s*\d+", sentence, re.I))
                claims.append({"paragraph": index, "claim": sentence[:350], "status": "句中含证据定位，需核对支撑关系" if located else "需补充或核对证据定位"})
        if re.search(r"\[\d+(?:\s*[,;]\s*\d+){3,}\]", paragraph):
            findings.append({"paragraph": index, "pattern": "引用堆叠", "excerpt": paragraph[:100], "suggestion": "说明每篇最接近工作的具体作用，保留原引用待作者核对。"})
        if len(re.findall(r"\b(?:Moreover|Furthermore|Additionally)\b", paragraph)) >= 2:
            findings.append({"paragraph": index, "pattern": "连接词重复", "excerpt": paragraph[:100], "suggestion": "用句间逻辑连接已陈述的事实。"})
    proposal = writing["document_type"] in {"proposal", "nsf", "nih"}
    checklist = ["核对段落覆盖、数字、公式、引用和术语", "按作者样本及目标读者核对语气", "将经验结论与不确定性相匹配"]
    if proposal:
        checklist += ["目标对应研究问题、手段与可行性证据", "各目标有独立价值，依赖环节有备选方案", "保留有计划支撑的愿景，核对真实的前期成果与合作条件"]
    if writing["document_type"] == "nsf":
        checklist += ["核对 Overview、Intellectual Merit、Broader Impacts"]
    if writing["document_type"] == "nih":
        checklist += ["核对问题与缺口、中心假设、Specific Aims、预期影响"]
    return {"paragraph_count": len(paragraphs(source)), "findings": findings[:120], "claims": claims[:80],
            "checklist": checklist, "note": "规则扫描提供编辑线索，事实支撑和作者语气需人工核对。"}


def preservation(writing):
    source, revised = writing["source"], writing["revised"]
    checks = []

    def check(name, before, after):
        missing, added = Counter(before) - Counter(after), Counter(after) - Counter(before)
        checks.append({"name": name, "passed": not missing and not added,
                       "missing": list(islice(missing.elements(), 25)), "added": list(islice(added.elements(), 25))})

    check("数字与数值", NUMBER.findall(source), NUMBER.findall(revised))
    check("引用和 DOI", CITATION.findall(source), CITATION.findall(revised))
    check("公式与符号", [re.sub(r"\s+", "", s) for s in EQUATION.findall(source)],
          [re.sub(r"\s+", "", s) for s in EQUATION.findall(revised)])
    terms = list(dict.fromkeys(t.strip() for t in writing["terms"].splitlines() if t.strip()))
    check("指定术语", Counter({term: source.count(term) for term in terms}),
          Counter({term: revised.count(term) for term in terms}))
    before, after = len(paragraphs(source)), len(paragraphs(revised))
    checks.append({"name": "段落数量", "passed": before == after and before > 0, "before": before, "after": after})
    checks.append({"name": "改写非空", "passed": bool(source and revised)})
    diff = "\n".join(unified_diff(source.splitlines(), revised.splitlines(), fromfile="原稿", tofile="改写稿", lineterm=""))
    return {"passed": all(c["passed"] for c in checks), "checks": checks, "diff": diff[:120_000],
            "note": "自动检查覆盖显式数值、引用、公式及指定术语。语义和结果解释请作者复核。"}


def rewrite_prompt(writing):
    proposal = writing["document_type"] in {"proposal", "nsf", "nih"}
    return (
        "对所附学术文稿执行 Academic Humanizer 风格的证据约束编辑。先按已有审查结果改写，"
        "保持原段落数量及全部内容覆盖，所有数字、公式、引用键和指定术语原样保留。"
        "减少模板开场、空泛强调、宣传词、过长句和重复连接词。保持正式语体、合理被动语态、we 和与证据匹配的限定词。"
        "不添加新实验、统计量、引文、作者经历或合作条件。证据缺失时在 evidence_notes 中提醒，避免向原稿编入数值。"
        + ("本稿是申请书，保留由可行性计划支撑的愿景；审查中心假设、目标独立性、风险备选和前期依据。" if proposal else "结论动词强度应与所提供证据匹配。")
        + "按作者样本和期刊要求调整语气。输出一个 JSON 对象，字段 revised_text、changes、evidence_notes、voice_notes。"
        "changes 是数组，每项含 location、pattern、before、after、reason，全部为字符串。"
        "evidence_notes 是字符串数组，voice_notes 为字符串。"
    )
