from __future__ import annotations

import json
import re
from typing import Any


TEMPLATE_PATTERN = re.compile(r"{{\s*([^}]+)\s*}}")
DIFY_REFERENCE_PATTERN = re.compile(r"^{{#\s*([^#]+?)\s*#}}$")
DIFY_EMBEDDED_REFERENCE_PATTERN = re.compile(r"{{#\s*([^#]+?)\s*#}}")
CONTEXT_ROOTS = {"inputs", "nodes", "meta", "outputs", "files"}
VARIABLE_SELECTOR_KEYS = ("selector", "variable_selector", "value_selector")


def read_path(data: Any, path: str) -> Any:
    path = normalize_reference_path(path)
    current = data
    for part in str(path).split("."):
        if isinstance(current, dict):
            if part not in current:
                return None
            current = current[part]
            continue
        if isinstance(current, list) and part.isdigit():
            index = int(part)
            if index >= len(current):
                return None
            current = current[index]
            continue
        return None
    return current


def resolve_value(snapshot: dict[str, Any], value: Any) -> Any:
    if isinstance(value, str):
        reference = extract_reference_path(value)
        if reference:
            return read_path(snapshot, reference)
        if "{{#" in value:
            return render_dify_references(value, snapshot)
        return value
    if isinstance(value, dict):
        selector_path = extract_selector_path(value)
        if selector_path:
            return read_path(snapshot, selector_path)
        if value.get("type") in {"constant", "literal"} and "value" in value:
            return resolve_value(snapshot, value["value"])
        return {key: resolve_value(snapshot, item) for key, item in value.items()}
    if isinstance(value, list):
        return [resolve_value(snapshot, item) for item in value]
    return value


def is_reference_path(value: str) -> bool:
    value = normalize_reference_path(value)
    root, _, _ = value.partition(".")
    return value == "files" or root in CONTEXT_ROOTS


def extract_reference_path(value: str) -> str | None:
    clean = value.strip()
    dify_match = DIFY_REFERENCE_PATTERN.match(clean)
    if dify_match:
        clean = selector_to_path(dify_match.group(1).split("."))
    if clean and is_reference_path(clean):
        return normalize_reference_path(clean)
    return None


def extract_selector_path(value: dict[str, Any]) -> str | None:
    if value.get("type") not in {None, "variable", "var", "reference"}:
        return None
    for key in VARIABLE_SELECTOR_KEYS:
        selector = value.get(key)
        if isinstance(selector, list):
            return selector_to_path(selector)
        if isinstance(selector, str):
            return extract_reference_path(selector) or selector_to_path(selector.split("."))
    return None


def selector_to_path(selector: list[Any]) -> str | None:
    parts = [str(part).strip() for part in selector if str(part).strip()]
    if not parts:
        return None

    root = parts[0]
    if root in CONTEXT_ROOTS:
        return normalize_reference_path(".".join(parts))
    if root == "sys":
        return ".".join(["meta", "sys", *parts[1:]])
    if root == "start":
        return ".".join(["nodes", *parts])
    return ".".join(["nodes", *parts])


def normalize_reference_path(path: str) -> str:
    clean = str(path).strip()
    if clean.startswith("sys."):
        return f"meta.{clean}"
    return clean


def render_template(template: str, data: dict[str, Any]) -> str:
    def replace(match: re.Match[str]) -> str:
        raw_path = match.group(1).strip()
        if raw_path.startswith("#") and raw_path.endswith("#"):
            raw_path = raw_path[1:-1].strip()
        value = read_path(data, raw_path)
        if value is None:
            return ""
        if isinstance(value, (dict, list)):
            return json.dumps(value, ensure_ascii=False)
        return str(value)

    return TEMPLATE_PATTERN.sub(replace, template)


def render_dify_references(template: str, data: dict[str, Any]) -> str:
    def replace(match: re.Match[str]) -> str:
        selector = match.group(1).strip()
        path = selector_to_path(selector.split(".")) or selector
        value = read_path(data, path)
        if value is None:
            return ""
        if isinstance(value, (dict, list)):
            return json.dumps(value, ensure_ascii=False)
        return str(value)

    return DIFY_EMBEDDED_REFERENCE_PATTERN.sub(replace, template)


def safe_json_loads(raw: str | None, default: Any) -> Any:
    if raw in (None, ""):
        return default
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return default


def encode_sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
