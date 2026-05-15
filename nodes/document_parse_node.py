from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path
from typing import Any

import httpx


DEFAULT_BASE_URL = "http://172.16.123.205:8004"
DEFAULT_SAVE_DIR = Path(__file__).resolve().parent.parent / ".runtime" / "parsed_results"


async def run(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    file_meta = _first_file(node_input.get("file") or node_input.get("files"))
    if not file_meta:
        raise ValueError("document_parse node requires inputs.file or inputs.files")

    file_path = Path(str(file_meta.get("path") or ""))
    if not file_path.is_file():
        raise ValueError(f"document_parse file not found: {file_path}")

    filename = str(node_input.get("filename") or file_meta.get("name") or file_path.name)
    upload_filename = _ascii_header_filename(filename)
    base_url = str(config.get("base_url") or DEFAULT_BASE_URL).rstrip("/")
    timeout = float(config.get("timeout", 60))
    poll_interval = float(config.get("poll_interval_seconds", 2))
    max_wait = float(config.get("max_wait_seconds", 120))
    delete_after_read = bool(config.get("delete_after_read", False))
    delete_remote_job = bool(config.get("delete_remote_job", False))
    save_dir = Path(
        str(
            node_input.get("parsed_dir")
            or node_input.get("save_dir")
            or config.get("save_dir")
            or DEFAULT_SAVE_DIR
        )
    )

    params = {
        "enable_ocr": bool(config.get("enable_ocr", True)),
        "enable_tables": bool(config.get("enable_tables", False)),
        "include_doc_json": bool(config.get("include_doc_json", False)),
    }

    async with httpx.AsyncClient(timeout=timeout, trust_env=False, verify=bool(config.get("verify", True))) as client:
        submit = await client.post(
            f"{base_url}/v1/parse_async",
            params=params,
            headers={
                "Content-Type": "application/octet-stream",
                "X-Filename": upload_filename,
            },
            content=file_path.read_bytes(),
        )
        submit_body = _read_response_body(submit)
        if submit.status_code >= 400:
            return {
                "status": "submit_failed",
                "status_code": submit.status_code,
                "filename": filename,
                "upload_filename": upload_filename,
                "submit": submit_body,
                "saved": False,
            }

        job_id = submit_body.get("job_id") if isinstance(submit_body, dict) else None
        if not job_id:
            return {
                "status": "submit_failed",
                "status_code": submit.status_code,
                "filename": filename,
                "upload_filename": upload_filename,
                "submit": submit_body,
                "saved": False,
                "error": "submit response missing job_id",
            }

        job_status = await _wait_for_job(client, base_url, str(job_id), poll_interval, max_wait)
        if job_status.get("status") != "completed":
            return {
                "status": job_status.get("status") or "failed",
                "job_id": job_id,
                "filename": filename,
                "upload_filename": upload_filename,
                "submit": submit_body,
                "job": job_status,
                "saved": False,
            }

        result_response = await client.get(
            f"{base_url}/v1/jobs/{job_id}/result",
            params={"delete_after_read": delete_after_read},
        )
        result_body = _read_response_body(result_response)
        if result_response.status_code >= 400:
            return {
                "status": "result_failed",
                "job_id": job_id,
                "filename": filename,
                "upload_filename": upload_filename,
                "submit": submit_body,
                "job": job_status,
                "result_status_code": result_response.status_code,
                "result": result_body,
                "saved": False,
            }

        saved_files = _save_result(save_dir, str(job_id), filename, result_body)

        if delete_remote_job:
            await client.delete(f"{base_url}/v1/jobs/{job_id}")

    return {
        "status": "completed",
        "job_id": job_id,
        "filename": filename,
        "upload_filename": upload_filename,
        "submit": submit_body,
        "job": job_status,
        "result": result_body,
        "saved": True,
        "saved_files": saved_files,
    }


async def _wait_for_job(
    client: httpx.AsyncClient,
    base_url: str,
    job_id: str,
    poll_interval: float,
    max_wait: float,
) -> dict[str, Any]:
    deadline = asyncio.get_running_loop().time() + max_wait
    last_status: dict[str, Any] = {}

    while True:
        response = await client.get(f"{base_url}/v1/jobs/{job_id}")
        body = _read_response_body(response)
        last_status = body if isinstance(body, dict) else {"status": "unknown", "body": body}
        status = str(last_status.get("status") or "").lower()
        if status in {"completed", "failed"}:
            return last_status
        if asyncio.get_running_loop().time() >= deadline:
            return {**last_status, "status": "timeout", "error": f"job did not complete within {max_wait} seconds"}
        await asyncio.sleep(poll_interval)


def _save_result(save_dir: Path, job_id: str, filename: str, result: Any) -> dict[str, str]:
    safe_name = _safe_filename(Path(filename).stem or job_id)
    target_dir = save_dir / f"{safe_name}_{job_id}"
    target_dir.mkdir(parents=True, exist_ok=True)

    result_path = target_dir / "result.json"
    result_path.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

    saved = {"result_json": str(result_path)}
    if isinstance(result, dict):
        markdown = result.get("markdown")
        if isinstance(markdown, str):
            markdown_path = target_dir / "result.md"
            markdown_path.write_text(markdown, encoding="utf-8")
            saved["markdown"] = str(markdown_path)
    return saved


def _first_file(value: Any) -> dict[str, Any] | None:
    if isinstance(value, dict):
        return value
    if isinstance(value, list):
        for item in value:
            if isinstance(item, dict):
                return item
    return None


def _safe_filename(value: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", value).strip("._")
    return cleaned or "document"


def _ascii_header_filename(filename: str) -> str:
    path = Path(filename)
    stem = _safe_filename(path.stem)
    suffix = path.suffix if re.fullmatch(r"\.[A-Za-z0-9]+", path.suffix) else ".pdf"
    return f"{stem}{suffix}"


def _read_response_body(response: httpx.Response) -> Any:
    content_type = response.headers.get("content-type", "")
    if "application/json" in content_type:
        try:
            return response.json()
        except ValueError:
            return response.text
    return response.text
