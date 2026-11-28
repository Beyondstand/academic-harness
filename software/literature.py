"""Literature import, transparent dual decisions and bibliographic lookup."""

import csv
import hashlib
from io import StringIO
import json
import re
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen


STATES = {"include", "exclude", "uncertain", "pending"}
DOI = re.compile(r"10\.\d{4,9}/[^\s<>]+", re.I)


def normalize(text):
    return re.sub(r"[\W_]", "", text, flags=re.UNICODE).casefold()


def doi_value(value):
    match = DOI.search(value.strip())
    return match.group().rstrip(".,;").lower() if match else ""


def source_fields(raw):
    if not isinstance(raw, dict):
        raise ValueError("文献记录格式无效。")
    fields = {}
    for key in ("title", "authors", "year", "doi", "journal", "abstract", "url", "locator"):
        text = raw.get(key, "")
        if not isinstance(text, str) or len(text) > (12000 if key == "abstract" else 1200):
            raise ValueError(f"文献字段 {key} 无效或过长。")
        fields[key] = text.strip()
    if not fields["title"]:
        raise ValueError("每条文献需要题名。")
    if fields["doi"] and not doi_value(fields["doi"]):
        raise ValueError("DOI 格式应为 10.xxxx/标识符。")
    fields["doi"] = doi_value(fields["doi"])
    return fields


def parse_records(name, text):
    if not isinstance(text, str) or len(text) > 3_000_000:
        raise ValueError("文献导入文本超过 3 MB。")
    text = text.lstrip("\ufeff")
    suffix = name.lower().rsplit(".", 1)[-1]
    if suffix in {"ris", "nbib"}:
        records, current = [], {}
        authors, short_authors, last_key = [], [], ""
        ris_keys = {"TI": "title", "T1": "title", "AB": "abstract", "DO": "doi", "PY": "year", "Y1": "year", "JO": "journal", "JF": "journal", "UR": "url"}
        nbib_keys = {"TI": "title", "AB": "abstract", "JT": "journal", "DP": "year", "AID": "doi"}
        for line in text.splitlines() + ["ER  -" if suffix == "ris" else ""]:
            if (suffix == "ris" and line.startswith("ER")) or (suffix == "nbib" and not line.strip()):
                if current.get("title"):
                    current["authors"] = "; ".join(authors or short_authors)
                    current["doi"] = doi_value(current.get("doi", ""))
                    current["year"] = (re.search(r"\d{4}", current.get("year", "")) or [""])[0]
                    records.append(source_fields(current))
                current, authors, short_authors, last_key = {}, [], [], ""
                continue
            match = re.match(r"^([A-Z0-9]{2,4})\s*-\s?(.*)$", line)
            if match:
                tag, value = match.groups()
                if tag in ({"AU", "A1"} if suffix == "ris" else {"FAU"}):
                    authors.append(value)
                elif suffix == "nbib" and tag == "AU":
                    short_authors.append(value)
                key = (ris_keys if suffix == "ris" else nbib_keys).get(tag)
                if key:
                    if key != "doi" or DOI.search(value):
                        current[key] = (current.get(key, "") + " " + value).strip()
                    last_key = key
                else:
                    last_key = ""
            elif line[:1].isspace() and last_key:
                current[last_key] += " " + line.strip()
    elif suffix == "csv":
        records = []
        reader = csv.DictReader(StringIO(text))
        aliases = {"Title": "title", "Article Title": "title", "标题": "title", "题名": "title", "Authors": "authors", "作者": "authors", "Publication Year": "year", "Year": "year", "年份": "year", "DOI": "doi", "Abstract": "abstract", "摘要": "abstract", "Source Title": "journal"}
        for row in reader:
            if any(str(v or "").strip() for v in row.values()):
                raw = {aliases.get(k, k): v or "" for k, v in row.items() if k}
                records.append(source_fields(raw))
    else:
        raise ValueError("批量文献支持 RIS、PubMed NBIB 和 CSV。CSV 至少包含 title 列。")
    if not records or len(records) > 500:
        raise ValueError("一次导入应包含 1–500 条有题名的文献。")
    return records


def add_sources(research, records, origin):
    fingerprint = hashlib.sha256(json.dumps(records, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    if any(event["sha256"] == fingerprint for event in research["imports"]):
        return {"added": 0, "duplicates": 0, "repeated_import": True}
    added = duplicate = 0
    for raw in records:
        def matches(existing):
            if raw["doi"] and existing["doi"]:
                return raw["doi"] == existing["doi"]
            return (normalize(raw["title"]) == normalize(existing["title"])
                    and (not raw["year"] or not existing["year"] or raw["year"] == existing["year"])
                    and (not raw["authors"] or not existing["authors"] or normalize(raw["authors"]) == normalize(existing["authors"])))
        same = next((s for s in research["sources"] if matches(s)), None)
        if same:
            duplicate += 1
            continue
        if len(research["sources"]) >= 1500:
            raise ValueError("一个项目最多保留 1500 条文献。")
        identity = raw["doi"] or "|".join(normalize(raw[k]) for k in ("title", "year", "authors"))
        identifier = "S" + hashlib.sha256(identity.encode()).hexdigest()[:10]
        research["sources"].append({**raw, "id": identifier, "origin": origin, "verification": None,
                                    "decisions": {"ta": {}, "ft": {}}})
        added += 1
    research["imports"].append({"origin": origin, "count": len(records), "added": added, "duplicates": duplicate, "sha256": fingerprint})
    return {"added": added, "duplicates": duplicate, "repeated_import": False}


def decision(source, phase):
    entries = source["decisions"].get(phase, {})
    if entries.get("adjudication", {}).get("decision") in {"include", "exclude"}:
        return entries["adjudication"]["decision"]
    a, b = entries.get("a", {}).get("decision"), entries.get("b", {}).get("decision")
    if a == b and a in {"include", "exclude"}:
        return a
    return "conflict" if a and b and a != "pending" and b != "pending" else "pending"


def screen(research, data):
    source = next((s for s in research["sources"] if s["id"] == data.get("id")), None)
    if not source:
        raise ValueError("请选择文献。")
    if not research["protocol_confirmed"]:
        raise ValueError("请先确认筛选规则。")
    phase, reviewer, value = data.get("phase"), data.get("reviewer"), data.get("decision")
    reason = data.get("reason", "")
    if phase not in {"ta", "ft"} or reviewer not in {"a", "b", "adjudication"} or value not in STATES:
        raise ValueError("筛选决定格式无效。")
    if not isinstance(reason, str) or len(reason) > 2000 or (value != "pending" and not reason.strip()):
        raise ValueError("请写明纳入、排除或待定的依据。")
    if phase == "ft" and decision(source, "ta") != "include":
        raise ValueError("题录摘要阶段晋级后再记录全文决定。")
    locator = data.get("locator", source.get("locator", ""))
    if not isinstance(locator, str) or len(locator) > 1200:
        raise ValueError("全文定位格式无效。")
    if phase == "ft" and value == "include" and not locator.strip():
        raise ValueError("全文纳入请记录文件、页码或段落定位。")
    if reviewer == "adjudication" and value not in {"include", "exclude", "pending"}:
        raise ValueError("裁决请选择纳入、排除或待裁决。")
    previous_ta = decision(source, "ta")
    entries = source["decisions"][phase]
    entries[reviewer] = {"decision": value, "reason": reason.strip()}
    if reviewer != "adjudication":
        entries.pop("adjudication", None)
    if phase == "ta" and previous_ta != decision(source, "ta"):
        source["decisions"]["ft"] = {}
    source["locator"] = locator.strip()


def prisma(research):
    counts = {"identified": sum(e["count"] for e in research["imports"]), "duplicates": sum(e["duplicates"] for e in research["imports"]),
              "unique": len(research["sources"]), "ta_pending": 0, "ta_conflict": 0, "ta_excluded": 0,
              "sought_fulltext": 0, "ft_pending": 0, "ft_conflict": 0, "ft_excluded": 0, "included": 0}
    for source in research["sources"]:
        ta = decision(source, "ta")
        if ta == "include":
            counts["sought_fulltext"] += 1
            ft = decision(source, "ft")
            counts[{"include": "included", "exclude": "ft_excluded", "conflict": "ft_conflict", "pending": "ft_pending"}[ft]] += 1
        else:
            counts[{"exclude": "ta_excluded", "conflict": "ta_conflict", "pending": "ta_pending"}[ta]] += 1
    return counts


def crossref_record(item):
    date = (item.get("published") or item.get("issued") or {}).get("date-parts", [[]])[0]
    return source_fields({
        "title": " ".join(item.get("title", [])), "doi": item.get("DOI", ""),
        "authors": "; ".join(" ".join(filter(None, (a.get("family"), a.get("given")))) for a in item.get("author", []))[:1200],
        "year": str(date[0]) if date else "", "journal": " ".join(item.get("container-title", [])),
        "url": item.get("URL", ""), "abstract": re.sub(r"<[^>]+>", "", item.get("abstract", ""))[:12000],
    })


def crossref(path):
    request = Request("https://api.crossref.org/works" + path, headers={"User-Agent": "AcademicHarness/0.2 literature-metadata", "Accept": "application/json"})
    try:
        with urlopen(request, timeout=20) as response:
            return json.loads(response.read(4_000_000))["message"]
    except HTTPError as error:
        if error.code == 404:
            raise ValueError("Crossref 未找到该 DOI，保留为待核验。") from error
        raise ValueError(f"Crossref 返回 HTTP {error.code}，请稍后重试。") from error
    except (URLError, OSError, ValueError, KeyError) as error:
        raise ValueError("Crossref 连接失败或响应不可读，原有记录已保留。") from error


def search(query):
    if not isinstance(query, str) or not 2 <= len(query.strip()) <= 500:
        raise ValueError("检索词应为 2–500 字符。")
    message = crossref("?" + urlencode({"query.bibliographic": query.strip(), "rows": 8}))
    return [crossref_record(item) for item in message.get("items", []) if item.get("title")]


def verify(source):
    if not source["doi"]:
        raise ValueError("该记录没有 DOI，可补充 DOI 后核验。")
    metadata = crossref_record(crossref("/" + quote(source["doi"], safe="")))
    same = normalize(source["title"]) == normalize(metadata["title"])
    return {"status": "metadata_match" if same else "metadata_mismatch", "metadata": metadata,
            "note": "DOI 和题名已比对。主张是否获原文支持需核对全文定位。"}


def bibliography(sources, style):
    if style not in {"apa", "ieee", "vancouver", "chicago", "mla"}:
        raise ValueError("请选择书目格式。")
    lines = []
    for index, source in enumerate(sources, 1):
        authors = source["authors"] or "作者待补"
        year = source["year"] or "年份待补"
        title, journal = source["title"], source["journal"] or "来源待补"
        link = " https://doi.org/" + source["doi"] if source["doi"] else ""
        if style == "apa":
            line = f"{authors} ({year}). {title}. {journal}.{link}"
        elif style == "ieee":
            line = f'[{index}] {authors}, “{title},” {journal}, {year}.{link}'
        elif style == "vancouver":
            line = f"{index}. {authors}. {title}. {journal}. {year}.{link}"
        elif style == "chicago":
            line = f'{authors}. {year}. “{title}.” {journal}.{link}'
        else:
            line = f'{authors}. “{title}.” {journal}, {year}.{link}'
        lines.append(line)
    return "\n\n".join(lines)
