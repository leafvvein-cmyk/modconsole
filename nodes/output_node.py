from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any


async def run(node_input: dict, config: dict) -> dict:
    if "result" in node_input:
        return {"result": node_input["result"]}
    return {"result": node_input}


async def stream(node_input: dict[str, Any], config: dict[str, Any]) -> AsyncIterator[dict[str, Any]]:
    output = await run(node_input, config)
    result = output.get("result")
    text = _extract_public_text(result, config)

    if text:
        for chunk in _iter_chunks(text, int(config.get("stream_chunk_size") or 80)):
            yield {"type": "delta", "delta": chunk, "content": text}

    yield {"type": "output", "output": output}


def _extract_public_text(result: Any, config: dict[str, Any]) -> str:
    if result is None:
        return ""

    preferred_keys = config.get("stream_keys") or ["text", "message", "answer", "content"]
    if isinstance(result, dict):
        for key in preferred_keys:
            value = result.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
        return ""

    if isinstance(result, str):
        return result.strip()

    try:
        return json.dumps(result, ensure_ascii=False)
    except TypeError:
        return str(result).strip()


def _iter_chunks(text: str, chunk_size: int) -> list[str]:
    clean_text = text.strip()
    if not clean_text:
        return []
    if chunk_size <= 0:
        return [clean_text]

    chunks: list[str] = []
    current = ""
    for line in clean_text.splitlines(keepends=True):
        if len(current) + len(line) <= chunk_size:
            current += line
            continue
        if current:
            chunks.append(current)
            current = ""
        if len(line) <= chunk_size:
            current = line
            continue
        start = 0
        while start < len(line):
            chunks.append(line[start : start + chunk_size])
            start += chunk_size

    if current:
        chunks.append(current)
    return chunks
