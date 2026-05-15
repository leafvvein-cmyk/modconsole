from __future__ import annotations

from pathlib import Path
from typing import Any

from mod.nodes.document_parse_node import run as run_document_parse_node


async def run(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    files = node_input.get("files") or []
    if isinstance(files, dict):
        files = [files]
    if not isinstance(files, list) or not files:
        raise ValueError("batch_document_parse node requires inputs.files")

    save_dir = Path(
        str(
            node_input.get("save_dir")
            or config.get("save_dir")
            or ".runtime/file_warning_parsed_results"
        )
    )

    results: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []

    for index, file_meta in enumerate(files, 1):
        if not isinstance(file_meta, dict):
            errors.append({"index": index, "error": "file item must be object"})
            continue

        try:
            result = await run_document_parse_node(
                {
                    "file": file_meta,
                    "save_dir": str(save_dir),
                },
                config,
            )
            results.append(
                {
                    "index": index,
                    "file_name": file_meta.get("name"),
                    "status": result.get("status"),
                    "job_id": result.get("job_id"),
                    "saved": result.get("saved"),
                    "saved_files": result.get("saved_files"),
                    "result": result.get("result"),
                }
            )
        except Exception as exc:
            errors.append(
                {
                    "index": index,
                    "file_name": file_meta.get("name"),
                    "error": str(exc),
                }
            )

    if results and not errors and all(item.get("status") == "completed" for item in results):
        status = "completed"
    elif results:
        status = "partial_failed"
    else:
        status = "failed"

    return {
        "status": status,
        "save_dir": str(save_dir),
        "items": results,
        "parsed_count": len(results),
        "error_count": len(errors),
        "errors": errors,
    }
