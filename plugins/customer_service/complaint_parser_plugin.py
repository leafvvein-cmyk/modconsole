from __future__ import annotations

import ast
import json
import re
from typing import Any


DEFAULT_KEYS = [
    "优先级",
    "问题类型",
    "是否建议派单",
    "处理部门",
    "分析结果",
    "处理建议",
]

DEFAULT_BOOL_FIELDS = ["是否建议派单"]


async def run(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    content = _extract_content(plugin_input)
    keys = config.get("keys") or DEFAULT_KEYS
    bool_fields = config.get("bool_fields") or DEFAULT_BOOL_FIELDS
    bool_output_format = str(config.get("bool_output_format") or "boolean")

    parsed = _parse_json_content(content, keys)
    if parsed is None:
        parsed = _parse_literal_content(content, keys)
    if parsed is None:
        parsed = _parse_key_value_content(content, keys)
    normalized = _normalize_fields(parsed, bool_fields, bool_output_format)

    return {
        "result": normalized,
        "raw_content": content,
    }


def _extract_content(plugin_input: dict[str, Any]) -> str:
    if "content" in plugin_input:
        return str(plugin_input.get("content") or "")

    response = plugin_input.get("response")
    if isinstance(response, dict):
        choices = response.get("choices") or []
        if choices and isinstance(choices[0], dict):
            message = choices[0].get("message") or {}
            if isinstance(message, dict):
                return str(message.get("content") or "")
    return ""


def _parse_key_value_content(content: str, keys: list[str]) -> dict[str, str]:
    if not keys:
        return {}

    key_pattern = "|".join(re.escape(key) for key in keys)
    matcher = re.compile(rf"^\s*({key_pattern})\s*[：:]\s*(.*)$")

    result: dict[str, str] = {}
    current_key: str | None = None

    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line:
            if current_key and result.get(current_key):
                result[current_key] = f"{result[current_key]}\n"
            continue

        match = matcher.match(line)
        if match:
            current_key = match.group(1)
            result[current_key] = match.group(2).strip()
            continue

        if current_key:
            previous = result.get(current_key, "")
            separator = "\n" if previous and not previous.endswith("\n") else ""
            result[current_key] = f"{previous}{separator}{line}".strip()

    return result


def _parse_json_content(content: str, keys: list[str]) -> dict[str, Any] | None:
    text = _strip_code_fence(content.strip())
    if not text:
        return None

    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        return None

    if not isinstance(parsed, dict):
        return None

    return {key: parsed[key] for key in keys if key in parsed}


def _parse_literal_content(content: str, keys: list[str]) -> dict[str, Any] | None:
    text = _strip_code_fence(content.strip())
    if not text:
        return None

    try:
        parsed = ast.literal_eval(text)
    except (SyntaxError, ValueError):
        return None

    if not isinstance(parsed, dict):
        return None

    return {key: parsed[key] for key in keys if key in parsed}


def _strip_code_fence(text: str) -> str:
    matcher = re.match(r"^```(?:json)?\s*(.*?)\s*```$", text, re.DOTALL | re.IGNORECASE)
    if matcher:
        return matcher.group(1).strip()
    return text


def _normalize_fields(parsed: dict[str, str], bool_fields: list[str], bool_output_format: str) -> dict[str, Any]:
    normalized: dict[str, Any] = dict(parsed)
    for field in bool_fields:
        if field in normalized:
            normalized[field] = _normalize_bool(normalized[field], bool_output_format)
    return normalized


def _normalize_bool(value: Any, output_format: str) -> bool | str:
    text = str(value).strip().lower()
    if text in {"true", "ture", "yes", "y", "1"}:
        return "True" if output_format == "title_string" else True
    if text in {"false", "no", "n", "0"}:
        return "False" if output_format == "title_string" else False
    return str(value).strip()
