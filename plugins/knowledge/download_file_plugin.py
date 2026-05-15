from __future__ import annotations

from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx


DEFAULT_TIMEOUT = 120.0


async def run(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    url = str(plugin_input.get("url") or config.get("url") or "").strip()
    if not url:
        raise ValueError("download_file_plugin requires url")

    save_dir = Path(str(plugin_input.get("save_dir") or config.get("save_dir") or "")).expanduser()
    if not str(save_dir):
        raise ValueError("download_file_plugin requires save_dir")
    save_dir.mkdir(parents=True, exist_ok=True)

    filename = str(plugin_input.get("filename") or config.get("filename") or _filename_from_url(url)).strip()
    if not filename:
        raise ValueError("download_file_plugin could not determine filename")
    target_path = save_dir / filename

    headers = {}
    auth_token = plugin_input.get("auth_token") or config.get("auth_token")
    if auth_token:
        token = str(auth_token).strip()
        headers["Authorization"] = token if token.lower().startswith("bearer ") else f"Bearer {token}"

    timeout = float(plugin_input.get("timeout") or config.get("timeout") or DEFAULT_TIMEOUT)
    verify = bool(plugin_input.get("verify", config.get("verify", True)))
    overwrite = bool(plugin_input.get("overwrite", config.get("overwrite", True)))

    if target_path.exists() and not overwrite:
        return _build_result(
            status="exists",
            url=url,
            filename=filename,
            path=target_path,
            content_type=str(config.get("content_type") or "application/octet-stream"),
            size=target_path.stat().st_size,
        )

    async with httpx.AsyncClient(timeout=timeout, trust_env=False, verify=verify, follow_redirects=True) as client:
        response = await client.get(url, headers=headers or None)
        response.raise_for_status()
        target_path.write_bytes(response.content)
        content_type = response.headers.get("content-type", "application/octet-stream")

    return _build_result(
        status="completed",
        url=url,
        filename=filename,
        path=target_path,
        content_type=content_type,
        size=target_path.stat().st_size,
    )


def _filename_from_url(url: str) -> str:
    parsed = urlparse(url)
    name = Path(parsed.path).name
    return name or "download.bin"


def _build_result(
    *,
    status: str,
    url: str,
    filename: str,
    path: Path,
    content_type: str,
    size: int,
) -> dict[str, Any]:
    return {
        "status": status,
        "url": url,
        "file": {
            "name": filename,
            "path": str(path),
            "content_type": content_type,
            "size": size,
        },
    }
