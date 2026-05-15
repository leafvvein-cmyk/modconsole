from __future__ import annotations

import re
import time
from typing import Any


async def run(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    corpus_id = _normalize_id(node_input.get("corpus_id"))
    if not corpus_id:
        biz_id = _normalize_id(_read_biz_id(node_input))
        corpus_id = f"file_warning_{biz_id}" if biz_id else f"file_warning_{int(time.time())}"

    base_dir = str(
        node_input.get("storage_root")
        or config.get("storage_root")
        or "E:/pro/knowledge-service/corpora"
    ).rstrip("/\\")
    download_dir = str(node_input.get("download_dir") or "").strip() or f"{base_dir}/{corpus_id}/downloads"
    parse_save_dir = str(node_input.get("parse_save_dir") or "").strip() or f"{base_dir}/{corpus_id}/parsed_results"

    return {
        "corpus_id": corpus_id,
        "download_dir": download_dir,
        "parse_save_dir": parse_save_dir,
    }


def _read_biz_id(node_input: dict[str, Any]) -> Any:
    files = node_input.get("files")
    if isinstance(files, list):
        for item in files:
            if not isinstance(item, dict):
                continue
            for key in ("file_id", "id", "file_name", "filename"):
                value = item.get(key)
                if value not in (None, ""):
                    return value

    for source_name in ("request_body", "request_params"):
        source = node_input.get(source_name)
        if isinstance(source, dict):
            for key in ("biz_id", "bizId", "id"):
                value = source.get(key)
                if value not in (None, ""):
                    return value
    return None


def _normalize_id(value: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return ""
    normalized = re.sub(r"[^A-Za-z0-9._-]+", "_", raw).strip("._-")
    return normalized
