from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any


BASE_DIR = Path(__file__).resolve().parent.parent


async def run(node_input: dict, config: dict) -> dict:
    action = str(config.get("action", "")).strip().lower()
    if action == "read_json_file":
        return _read_json_file(node_input, config)
    if action == "parse_json_text":
        return _parse_json_text(node_input)
    if action == "ensure_navigation_candidates":
        return _ensure_navigation_candidates(node_input, config)
    if action == "keyword_topic_classify":
        return _keyword_topic_classify(node_input, config)

    query = str(node_input.get("query", ""))
    if config.get("trim_query", True):
        query = " ".join(query.split())

    files = node_input.get("files") or []
    return {
        "query": query,
        "project_id": node_input.get("project_id", ""),
        "scene": node_input.get("scene", ""),
        "file_names": [item.get("name") for item in files if isinstance(item, dict)],
    }


def _keyword_topic_classify(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    query = " ".join(str(node_input.get("query") or "").split()).strip()
    compact_query = re.sub(r"\s+", "", query).casefold()
    matched_text = "\u5339\u914d"
    unmatched_text = "\u4e0d\u5339\u914d"

    if not compact_query:
        return {"text": unmatched_text, "matched": False, "reason": "empty_query"}

    short_rejects = {
        str(item).strip().casefold()
        for item in config.get("short_rejects", [])
        if str(item).strip()
    }
    if compact_query in short_rejects or re.fullmatch(r"\d+|[a-zA-Z]|[①②③④⑤⑥⑦⑧⑨⑩]", compact_query):
        return {"text": unmatched_text, "matched": False, "reason": "short_control_input"}

    keywords = [
        str(item).strip().casefold()
        for item in config.get("keywords", [])
        if str(item).strip()
    ]
    for keyword in keywords:
        if keyword in compact_query:
            return {"text": matched_text, "matched": True, "reason": "keyword", "keyword": keyword}

    return {"text": unmatched_text, "matched": False, "reason": "no_keyword"}


def _read_json_file(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    raw_path = str(node_input.get("path") or config.get("path") or "").strip()
    if not raw_path:
        raise ValueError("read_json_file requires path")

    file_path = Path(raw_path)
    if not file_path.is_absolute():
        file_path = BASE_DIR / file_path
    if not file_path.is_file():
        raise ValueError(f"json file not found: {file_path}")

    text = file_path.read_text(encoding="utf-8").lstrip("\ufeff")
    data = json.loads(text)
    return {
        "path": str(file_path),
        "text": text,
        "data": data,
    }


def _parse_json_text(node_input: dict[str, Any]) -> dict[str, Any]:
    raw = str(node_input.get("text") or node_input.get("raw") or "").strip()
    if not raw:
        raise ValueError("parse_json_text requires text")

    candidate = _extract_json_candidate(raw)
    data = json.loads(candidate)
    return {
        "text": raw,
        "json_text": candidate,
        "data": data,
    }


def _extract_json_candidate(raw: str) -> str:
    fenced = raw.strip()
    if fenced.startswith("```"):
        lines = fenced.splitlines()
        if len(lines) >= 3 and lines[-1].strip() == "```":
            fenced = "\n".join(lines[1:-1]).strip()

    try:
        json.loads(fenced)
        return fenced
    except json.JSONDecodeError:
        pass

    for opener, closer in (("{", "}"), ("[", "]")):
        start = fenced.find(opener)
        if start < 0:
            continue
        candidate = _find_balanced_json(fenced, start, opener, closer)
        if candidate is None:
            continue
        try:
            json.loads(candidate)
            return candidate
        except json.JSONDecodeError:
            continue

    raise ValueError("unable to parse json text")


def _find_balanced_json(text: str, start: int, opener: str, closer: str) -> str | None:
    depth = 0
    in_string = False
    escape = False

    for index in range(start, len(text)):
        ch = text[index]
        if escape:
            escape = False
            continue
        if ch == "\\":
            escape = True
            continue
        if ch == '"':
            in_string = not in_string
            continue
        if in_string:
            continue
        if ch == opener:
            depth += 1
        elif ch == closer:
            depth -= 1
            if depth == 0:
                return text[start : index + 1]
    return None


def _ensure_navigation_candidates(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    raw_result = node_input.get("result")
    if not isinstance(raw_result, dict):
        raise ValueError("ensure_navigation_candidates requires result dict")

    result = json.loads(json.dumps(raw_result, ensure_ascii=False))
    pages = node_input.get("pages") or []
    query = str(node_input.get("query") or "")
    min_candidates = max(1, int(config.get("min_candidates", 2)))

    candidates = result.get("candidates")
    if not isinstance(candidates, list):
        candidates = []
    candidates = [item for item in candidates if isinstance(item, dict)]
    result["candidates"] = candidates

    if not candidates:
        result["text"] = "您好，为便于为您准确定位页面，请您再具体说明想进入的页面或功能名称。"
        return {"data": result}

    existing_codes = {
        str(item.get("page_code"))
        for item in candidates
        if item.get("page_code") is not None
    }
    page_map = {
        str(page.get("page_code")): page
        for page in pages
        if isinstance(page, dict) and page.get("page_code") is not None
    }
    top_page = page_map.get(str(candidates[0].get("page_code")))
    supplements = _rank_navigation_pages(query, pages, top_page, existing_codes)

    for supplement in supplements:
        if len(candidates) >= min_candidates:
            break
        candidates.append(supplement)
        existing_codes.add(str(supplement.get("page_code")))

    result["text"] = _build_navigation_text(candidates)
    return {"data": result}


def _rank_navigation_pages(
    query: str,
    pages: list[Any],
    top_page: dict[str, Any] | None,
    existing_codes: set[str],
) -> list[dict[str, Any]]:
    ranked: list[tuple[float, dict[str, Any]]] = []
    query = query.strip()
    top_module = str(top_page.get("module") or "") if isinstance(top_page, dict) else ""

    for page in pages:
        if not isinstance(page, dict):
            continue
        page_code = str(page.get("page_code") or "")
        if not page_code or page_code in existing_codes:
            continue

        score = _navigation_similarity(query, page, top_module)
        if score < 0.4:
            continue

        ranked.append(
            (
                score,
                {
                    "page_code": page_code,
                    "name": str(page.get("name") or ""),
                    "route": str(page.get("route") or ""),
                    "score": round(score, 2),
                    "reason": _build_navigation_reason(query, page, top_module),
                },
            )
        )

    ranked.sort(key=lambda item: item[0], reverse=True)
    return [item[1] for item in ranked]


def _navigation_similarity(query: str, page: dict[str, Any], top_module: str) -> float:
    score = 0.0
    name = str(page.get("name") or "")
    route = str(page.get("route") or "")
    description = str(page.get("description") or "")
    aliases = page.get("aliases") if isinstance(page.get("aliases"), list) else []
    module = str(page.get("module") or "")

    normalized_query = query.replace("页面", "").replace("管理", "").replace("查看", "").replace("打开", "").strip()
    normalized_name = name.replace("管理", "").replace("页面", "").strip()

    if normalized_query and normalized_query in name:
        score += 0.45
    if normalized_query and normalized_name and normalized_query in normalized_name:
        score += 0.2
    if query and name and any(part and part in name for part in _query_parts(query)):
        score += 0.15
    if query and any(query in str(alias) or str(alias) in query for alias in aliases):
        score += 0.3
    if normalized_query and description and normalized_query in description:
        score += 0.15
    if top_module and module == top_module:
        score += 0.18
    if "preview" in route.lower() or "visual" in route.lower():
        if "预览" in query or "概览" in query or "一张图" in query:
            score += 0.1

    return min(score, 0.79)


def _build_navigation_reason(query: str, page: dict[str, Any], top_module: str) -> str:
    name = str(page.get("name") or "")
    aliases = page.get("aliases") if isinstance(page.get("aliases"), list) else []
    module = str(page.get("module") or "")

    for alias in aliases:
        alias_text = str(alias)
        if alias_text and alias_text in query:
            return f"与“{alias_text}”表述接近"
    if name and any(part and part in name for part in _query_parts(query)):
        return f"与“{name}”相关"
    if top_module and module == top_module:
        return "同属相关业务模块"
    return "作为相关备选页面补充"


def _build_navigation_text(candidates: list[dict[str, Any]]) -> str:
    if not candidates:
        return "您好，为便于为您准确定位页面，请您再具体说明想进入的页面或功能名称。"
    if len(candidates) == 1:
        return "您好，这边已为您定位到最匹配的页面，您可以直接进入查看。"
    return "您好，这边已为您优先匹配到最相关的页面，并整理了相关备选项，烦请您确认选择。"


def _query_parts(query: str) -> list[str]:
    cleaned = (
        query.replace("打开", " ")
        .replace("进入", " ")
        .replace("去", " ")
        .replace("页面", " ")
        .replace("管理", " ")
        .replace("我想看", " ")
        .replace("我想", " ")
        .replace("看", " ")
    )
    return [part.strip() for part in cleaned.split() if part.strip()]
