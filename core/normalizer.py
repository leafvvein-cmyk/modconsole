from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

from fastapi import HTTPException, Request, UploadFile

from mod.core.models import FileAsset, RunRequest
from mod.core.utils import safe_json_loads


UPLOAD_ROOT = Path(__file__).resolve().parent.parent / ".runtime" / "uploads"


async def normalize_run_request(request: Request) -> tuple[RunRequest, str]:
    content_type = request.headers.get("content-type", "")
    payload: dict[str, Any] = {}
    files: list[FileAsset] = []
    inputs: dict[str, Any] = {}

    if "application/json" in content_type:
        payload = await request.json()
        inputs = payload.get("inputs") or {}
        files = [FileAsset(**item) for item in payload.get("files", [])]
    elif "application/x-www-form-urlencoded" in content_type:
        form = await request.form()
        payload = dict(form)
        inputs = _normalize_form_inputs(payload)
    elif "multipart/form-data" in content_type:
        form = await request.form()
        for key, value in form.multi_items():
            if isinstance(value, UploadFile) or hasattr(value, "filename"):
                filename = Path(getattr(value, "filename", None) or "upload.bin").name
                content_type_value = getattr(value, "content_type", None) or "application/octet-stream"
                file_bytes = await value.read()
                storage_key = f"uploads/{uuid.uuid4().hex}/{filename}"
                file_path = UPLOAD_ROOT / storage_key.removeprefix("uploads/")
                file_path.parent.mkdir(parents=True, exist_ok=True)
                file_path.write_bytes(file_bytes)
                files.append(
                    FileAsset(
                        name=filename,
                        content_type=content_type_value,
                        storage_key=storage_key,
                        size=len(file_bytes),
                        path=str(file_path),
                        field_name=key,
                    )
                )
            else:
                payload[key] = value
        inputs = _normalize_form_inputs(payload)
    else:
        raise HTTPException(
            status_code=415,
            detail={"message": "unsupported content type", "content_type": content_type or "unknown"},
        )

    response_mode = str(payload.get("response_mode") or "blocking").strip().strip("\"'")
    meta = payload.get("request_meta") or payload.get("meta") or {}
    if isinstance(meta, str):
        meta = safe_json_loads(meta, {})

    run_request = RunRequest(
        inputs=_apply_header_inputs(request, inputs),
        files=files,
        meta=meta if isinstance(meta, dict) else {},
    )
    return run_request, response_mode


def _normalize_form_inputs(payload: dict[str, Any]) -> dict[str, Any]:
    raw_inputs = payload.get("inputs")
    if raw_inputs is not None:
        parsed = safe_json_loads(str(raw_inputs), {})
        if isinstance(parsed, dict):
            return parsed

    reserved_keys = {"response_mode", "request_meta", "meta"}
    return {key: value for key, value in payload.items() if key not in reserved_keys}


def _apply_header_inputs(request: Request, inputs: dict[str, Any]) -> dict[str, Any]:
    normalized = dict(inputs)
    if normalized.get("token"):
        return normalized

    token = (
        _extract_header_token(request.headers.get("x-business-token"))
        or _extract_header_token(request.headers.get("x-upstream-token"))
        or _extract_header_token(request.headers.get("x-upstream-authorization"))
    )
    if not token and request.headers.get("x-api-key"):
        token = _extract_header_token(request.headers.get("authorization"))

    if token:
        normalized["token"] = token
    return normalized


def _extract_header_token(value: str | None) -> str | None:
    if not value:
        return None

    raw = value.strip()
    scheme, _, token = raw.partition(" ")
    if scheme.lower() == "bearer":
        return token.strip() or None
    return raw
