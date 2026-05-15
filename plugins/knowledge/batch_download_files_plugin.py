from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from mod.plugins.knowledge.download_file_plugin import run as run_download_file_plugin


async def run(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    raw_files = plugin_input.get("files") or config.get("files") or []
    if not isinstance(raw_files, list):
        raise ValueError("batch_download_files_plugin requires files list")

    save_dir = plugin_input.get("save_dir") or config.get("save_dir")
    if not save_dir:
        raise ValueError("batch_download_files_plugin requires save_dir")

    overwrite = bool(plugin_input.get("overwrite", config.get("overwrite", True)))
    timeout = float(plugin_input.get("timeout") or config.get("timeout") or 120)
    verify = bool(plugin_input.get("verify", config.get("verify", True)))
    auth_token = plugin_input.get("auth_token") or config.get("auth_token")

    results: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    used_names: set[str] = set()

    for index, item in enumerate(raw_files, 1):
        if not isinstance(item, dict):
            errors.append({"index": index, "error": "file item must be object"})
            continue

        url = str(item.get("url") or "").strip()
        if not url:
            errors.append({"index": index, "error": "missing url", "item": item})
            continue

        filename = _choose_filename(item, index, used_names)
        try:
            result = await run_download_file_plugin(
                {
                    "url": url,
                    "save_dir": save_dir,
                    "filename": filename,
                    "auth_token": auth_token,
                    "timeout": timeout,
                    "verify": verify,
                    "overwrite": overwrite,
                },
                {},
            )
            file_meta = result.get("file") or {}
            results.append(
                {
                    "index": index,
                    "file_id": item.get("file_id"),
                    "file_name": item.get("file_name") or item.get("filename") or filename,
                    "url": url,
                    "status": result.get("status"),
                    "file": file_meta,
                }
            )
        except Exception as exc:
            errors.append(
                {
                    "index": index,
                    "file_id": item.get("file_id"),
                    "file_name": item.get("file_name") or item.get("filename"),
                    "url": url,
                    "error": str(exc),
                }
            )

    if results and not errors:
        status = "completed"
    elif results:
        status = "partial_failed"
    else:
        status = "failed"

    return {
        "status": status,
        "save_dir": str(Path(str(save_dir))),
        "files": [item["file"] for item in results if isinstance(item.get("file"), dict)],
        "items": results,
        "downloaded_count": len(results),
        "error_count": len(errors),
        "errors": errors,
    }


def _choose_filename(item: dict[str, Any], index: int, used_names: set[str]) -> str:
    raw_name = str(item.get("file_name") or item.get("filename") or "").strip()
    if not raw_name:
        raw_name = f"file_{index}.bin"

    candidate = _sanitize_filename(Path(raw_name).name or f"file_{index}.bin", index)
    stem = Path(candidate).stem or f"file_{index}"
    suffix = Path(candidate).suffix
    unique_name = candidate
    counter = 1
    while unique_name.lower() in used_names:
        unique_name = f"{stem}_{counter}{suffix}"
        counter += 1
    used_names.add(unique_name.lower())
    return unique_name


def _sanitize_filename(filename: str, index: int) -> str:
    path = Path(filename)
    stem = re.sub(r'[<>:"/\\\\|?*\\x00-\\x1f]+', "_", path.stem).strip(" ._")
    suffix = path.suffix if path.suffix else ".bin"
    if not stem:
        stem = f"file_{index}"
    return f"{stem}{suffix}"
