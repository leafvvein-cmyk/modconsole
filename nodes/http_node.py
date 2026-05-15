from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx


async def run(node_input: dict, config: dict) -> dict:
    project_id = node_input.get("project_id", "")
    url = str(node_input.get("url") or config.get("url", "mock://project-service"))

    if url.startswith("mock://"):
        return {
            "status_code": 200,
            "body": {
                "data": {
                    "id": project_id,
                    "name": f"Project {project_id or 'unknown'}",
                    "status": "in_progress",
                    "owner": "mod-demo"
                }
            }
        }

    method = str(node_input.get("method") or config.get("method", "GET")).upper()
    timeout = float(node_input.get("timeout") or config.get("timeout", 30))
    headers = _merge_dicts(config.get("headers"), node_input.get("headers"))
    auth_token = node_input.get("auth_token") or config.get("auth_token")
    if auth_token:
        headers["Authorization"] = _build_bearer_token(str(auth_token))
    params = node_input.get("params", config.get("params"))
    body_type = str(node_input.get("body_type") or config.get("body_type") or "json").strip().lower()
    verify = bool(node_input.get("verify", config.get("verify", True)))
    request_kwargs: dict[str, Any] = {}
    if body_type == "raw_binary":
        raw_body, file_meta = _read_raw_binary_body(node_input, config)
        request_kwargs["content"] = raw_body
        headers.setdefault("Content-Type", str(config.get("content_type") or file_meta.get("content_type") or "application/octet-stream"))
        filename_header = str(config.get("filename_header") or "X-Filename")
        if filename_header:
            filename = str(node_input.get("filename") or config.get("filename") or file_meta.get("name") or "upload.bin")
            headers[filename_header] = _validate_header_value(filename, filename_header)
    elif body_type in {"none", "empty"}:
        request_kwargs = {}
    else:
        json_body = node_input.get("json", node_input.get("body", config.get("json", config.get("body"))))
        request_kwargs["json"] = json_body

    async with httpx.AsyncClient(timeout=timeout, trust_env=False, verify=verify) as client:
        response = await client.request(
            method=method,
            url=url,
            headers=headers or None,
            params=params,
            **request_kwargs,
        )

    return {
        "status_code": response.status_code,
        "headers": dict(response.headers),
        "body": _read_response_body(response),
        "text": response.text,
        "url": str(response.url),
    }


def _normalize_input(node_input: dict) -> dict[str, Any]:
    return {key: value for key, value in node_input.items()}


def _merge_dicts(*values: Any) -> dict[str, Any]:
    merged: dict[str, Any] = {}
    for value in values:
        if isinstance(value, dict):
            merged.update(value)
    return merged


def _read_raw_binary_body(node_input: dict[str, Any], config: dict[str, Any]) -> tuple[bytes, dict[str, Any]]:
    file_meta = _first_file(node_input.get("file") or node_input.get("files") or config.get("file"))
    if file_meta:
        path = file_meta.get("path")
        if not path:
            raise ValueError("raw_binary http node requires file.path")
        file_path = Path(str(path))
        if not file_path.is_file():
            raise ValueError(f"raw_binary file not found: {file_path}")
        return file_path.read_bytes(), file_meta

    raw_body = node_input.get("body", config.get("body"))
    if isinstance(raw_body, bytes):
        return raw_body, {}
    if isinstance(raw_body, str):
        return raw_body.encode("utf-8"), {}
    if raw_body is None:
        raise ValueError("raw_binary http node requires inputs.file, inputs.files, or body")
    raise ValueError("raw_binary body must be bytes or string when no file is provided")


def _first_file(value: Any) -> dict[str, Any] | None:
    if isinstance(value, dict):
        return value
    if isinstance(value, list):
        for item in value:
            if isinstance(item, dict):
                return item
    return None


def _build_bearer_token(token: str) -> str:
    token = token.strip()
    if token.lower().startswith("bearer "):
        return _validate_header_value(token, "auth_token")
    return _validate_header_value(f"Bearer {token}", "auth_token")


def _validate_header_value(value: str, field_name: str) -> str:
    try:
        value.encode("ascii")
    except UnicodeEncodeError as exc:
        raise ValueError(f"{field_name} must contain only ASCII characters for HTTP headers") from exc
    return value


def _read_response_body(response: httpx.Response) -> Any:
    content_type = response.headers.get("content-type", "")
    if "application/json" in content_type:
        try:
            return response.json()
        except ValueError:
            return response.text
    return response.text
