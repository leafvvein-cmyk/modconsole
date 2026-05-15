from __future__ import annotations

import json
import time
from collections.abc import AsyncIterator
from typing import Any

import httpx

from mod.core.config import get_llm_config


async def run(node_input: dict, config: dict) -> dict[str, Any]:
    llm = _prepare_llm_request(node_input, config)

    if not llm["api_key"]:
        if not llm["fallback_to_mock"]:
            raise ValueError("LLM api_key is not configured")
        return _build_mock_response(llm["model"], llm["system_prompt"], llm["prompt"], reason="missing_api_key")

    last_error: httpx.HTTPError | None = None
    async with httpx.AsyncClient(timeout=llm["timeout"], trust_env=False) as client:
        for api_url in llm["api_urls"]:
            try:
                response = await client.post(
                    api_url,
                    headers={
                        "Authorization": f"Bearer {llm['api_key']}",
                        "Content-Type": "application/json",
                    },
                    json=llm["payload"],
                )
                response.raise_for_status()
                data: dict[str, Any] = response.json()
                return data
            except httpx.HTTPError as exc:
                last_error = exc
                if not _should_try_next_api_url(exc):
                    break

    if last_error is not None:
        if not llm["fallback_to_mock"]:
            raise last_error
        return _build_mock_response(llm["model"], llm["system_prompt"], llm["prompt"], reason=str(last_error))
    return {}


async def stream(node_input: dict, config: dict) -> AsyncIterator[dict[str, Any]]:
    llm = _prepare_llm_request(node_input, config)

    if not _bool_value(config.get("stream"), True):
        yield {"type": "output", "output": await run(node_input, config)}
        return

    if not llm["api_key"]:
        if not llm["fallback_to_mock"]:
            raise ValueError("LLM api_key is not configured")
        yield {
            "type": "output",
            "output": _build_mock_response(llm["model"], llm["system_prompt"], llm["prompt"], reason="missing_api_key"),
        }
        return

    payload = dict(llm["payload"])
    payload["stream"] = True
    content_parts: list[str] = []
    reasoning_parts: list[str] = []
    emitted_public_delta = False
    response_id = f"stream-{int(time.time())}"
    created = int(time.time())

    last_error: httpx.HTTPError | None = None
    async with httpx.AsyncClient(timeout=llm["timeout"], trust_env=False) as client:
        for api_url in llm["api_urls"]:
            try:
                async with client.stream(
                    "POST",
                    api_url,
                    headers={
                        "Authorization": f"Bearer {llm['api_key']}",
                        "Content-Type": "application/json",
                    },
                    json=payload,
                ) as response:
                    response.raise_for_status()
                    async for line in response.aiter_lines():
                        if not line.startswith("data:"):
                            continue

                        raw = line.removeprefix("data:").strip()
                        if raw == "[DONE]":
                            break

                        chunk = json.loads(raw)
                        response_id = chunk.get("id") or response_id
                        created = chunk.get("created") or created
                        delta = _extract_stream_delta(chunk)
                        if not delta:
                            reasoning_delta = _extract_stream_reasoning(chunk)
                            if reasoning_delta and not emitted_public_delta:
                                reasoning_parts.append(reasoning_delta)
                                yield {
                                    "type": "thinking",
                                    "status": "reasoning",
                                    "delta": reasoning_delta,
                                    "content": "".join(reasoning_parts),
                                }
                            continue

                        content_parts.append(delta)
                        emitted_public_delta = True
                        yield {"type": "delta", "delta": delta, "content": "".join(content_parts)}
                last_error = None
                break
            except httpx.HTTPError as exc:
                last_error = exc
                if not _should_try_next_api_url(exc):
                    break

    if last_error is not None:
        if not llm["fallback_to_mock"]:
            raise last_error
        yield {
            "type": "output",
            "output": _build_mock_response(llm["model"], llm["system_prompt"], llm["prompt"], reason=str(last_error)),
        }
        return

    if not emitted_public_delta:
        final_output = await run(node_input, {**config, "stream": False})
        final_content = _extract_completion_content(final_output)
        if final_content:
            emitted = ""
            for chunk in _iter_text_chunks(final_content):
                emitted += chunk
                yield {"type": "delta", "delta": chunk, "content": emitted}
            content_parts = [final_content]
        yield {"type": "output", "output": final_output}
        return

    yield {
        "type": "output",
        "output": _build_completion_response(response_id, llm["model"], created, "".join(content_parts)),
    }


def _prepare_llm_request(node_input: dict, config: dict) -> dict[str, Any]:
    profile = config.get("profile")
    llm = get_llm_config(str(profile)) if profile else get_llm_config()
    prompt = str(node_input.get("prompt", ""))
    system_prompt = str(config.get("system_prompt", ""))
    model = str(config.get("model") or llm.get("model") or "gpt-4o-mini")
    base_url = _normalize_base_url(str(config.get("base_url") or llm.get("base_url") or "https://api.openai.com/v1"))
    api_url = _normalize_api_url(str(config.get("api_url") or config.get("url") or llm.get("api_url") or ""), base_url)
    api_key = str(config.get("api_key") or llm.get("api_key") or "")
    timeout = _float_value(config.get("timeout"), _float_value(llm.get("timeout"), 60.0))
    temperature = _float_value(config.get("temperature"), _float_value(llm.get("temperature"), 0.2))
    fallback_to_mock = _bool_value(config.get("fallback_to_mock", llm.get("fallback_to_mock", False)), False)
    memory_enabled = _bool_value(config.get("memory_enabled", config.get("use_memory", True)), True)
    messages = _build_messages(prompt, system_prompt, node_input, config, memory_enabled)

    payload: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "temperature": temperature,
    }

    return {
        "api_key": api_key,
        "api_url": api_url,
        "api_urls": _candidate_api_urls(api_url, base_url),
        "base_url": base_url,
        "fallback_to_mock": fallback_to_mock,
        "model": model,
        "payload": payload,
        "prompt": prompt,
        "system_prompt": system_prompt,
        "timeout": timeout,
    }


def _build_messages(prompt: str, system_prompt: str, node_input: dict[str, Any], config: dict[str, Any], memory_enabled: bool) -> list[dict[str, str]]:
    messages: list[dict[str, str]] = []
    if system_prompt.strip():
        messages.append({"role": "system", "content": system_prompt.strip()})

    if memory_enabled:
        conversation = _as_dict(node_input.get("conversation") or node_input.get("memory"))
        summary = str(node_input.get("memory_summary") or conversation.get("summary") or "").strip()
        if summary:
            messages.append({"role": "system", "content": f"Conversation memory summary:\n{summary}"})

        raw_history = node_input.get("history") or node_input.get("messages") or conversation.get("messages")
        history = _normalize_history_messages(
            raw_history,
            int(config.get("max_memory_messages") or 8),
            role_filter=_string_list(config.get("memory_roles"), ["user", "assistant"]),
            include_keywords=_string_list(config.get("memory_include_keywords"), []),
            exclude_keywords=_string_list(config.get("memory_exclude_keywords"), []),
            max_message_chars=_positive_int(config.get("memory_max_message_chars"), 0),
        )
        if history and history[-1]["role"] == "user" and history[-1]["content"].strip() == prompt.strip():
            history = history[:-1]
        messages.extend(history)

        prompt_context = str(node_input.get("memory_context") or node_input.get("prompt_context") or "").strip()
        if prompt_context:
            messages.append({"role": "system", "content": f"Workflow memory context:\n{prompt_context}"})

    messages.append({"role": "user", "content": prompt})
    return messages


def _normalize_history_messages(
    raw_messages: Any,
    limit: int,
    *,
    role_filter: list[str],
    include_keywords: list[str],
    exclude_keywords: list[str],
    max_message_chars: int,
) -> list[dict[str, str]]:
    if not isinstance(raw_messages, list):
        return []
    normalized: list[dict[str, str]] = []
    for item in raw_messages[-max(1, limit) :]:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "").strip().lower()
        if role not in {"system", "user", "assistant", "tool"} or (role_filter and role not in role_filter):
            continue
        content = str(item.get("content") or "").strip()
        searchable_content = content.lower()
        if include_keywords and not any(keyword in searchable_content for keyword in include_keywords):
            continue
        if exclude_keywords and any(keyword in searchable_content for keyword in exclude_keywords):
            continue
        if max_message_chars > 0 and len(content) > max_message_chars:
            content = content[:max_message_chars].rstrip()
        if content:
            normalized.append({"role": role, "content": content})
    return normalized


def _as_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _string_list(value: Any, fallback: list[str]) -> list[str]:
    if value in (None, ""):
        return list(fallback)
    if isinstance(value, str):
        return [item.strip().lower() for item in value.split(",") if item.strip()]
    if isinstance(value, list):
        return [str(item).strip().lower() for item in value if str(item).strip()]
    return list(fallback)


def _positive_int(value: Any, fallback: int) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError):
        return fallback
    return number if number > 0 else fallback


def _float_value(value: Any, fallback: float) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    return number


def _bool_value(value: Any, fallback: bool) -> bool:
    if isinstance(value, bool):
        return value
    if value is None:
        return fallback
    if isinstance(value, (int, float)):
        return value != 0
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"1", "true", "yes", "on"}:
            return True
        if normalized in {"0", "false", "no", "off", ""}:
            return False
    return fallback


def _normalize_base_url(base_url: str) -> str:
    normalized = base_url.rstrip("/")
    if not normalized.endswith("/v1"):
        normalized = f"{normalized}/v1"
    return normalized


def _normalize_api_url(api_url: str, base_url: str) -> str:
    normalized = api_url.strip().rstrip("/")
    if normalized:
        return normalized
    return f"{base_url}/chat/completions"


def _candidate_api_urls(api_url: str, base_url: str) -> list[str]:
    fallback = f"{base_url}/chat/completions"
    candidates = [api_url] if api_url else []
    if fallback not in candidates:
        candidates.append(fallback)
    return candidates


def _should_try_next_api_url(exc: httpx.HTTPError) -> bool:
    if isinstance(exc, (httpx.TimeoutException, httpx.ConnectError)):
        return True
    if not isinstance(exc, httpx.HTTPStatusError):
        return False
    return exc.response.status_code in {404, 405}


def _build_mock_response(model: str, system_prompt: str, prompt: str, reason: str) -> dict[str, Any]:
    content = f"[mock:{model}] {system_prompt} {prompt}".strip()
    return {
        "id": f"mock-{int(time.time())}",
        "model": model,
        "object": "chat.completion",
        "created": int(time.time()),
        "choices": [
            {
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": content,
                },
                "finish_reason": "stop",
            }
        ],
        "usage": {
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "total_tokens": 0,
        },
        "mocked": True,
        "error": reason,
    }


def _extract_stream_delta(chunk: dict[str, Any]) -> str:
    choices = chunk.get("choices") or []
    if not choices:
        return ""

    choice = choices[0]
    delta = choice.get("delta") or {}

    for candidate in (
        delta.get("content"),
        choice.get("message", {}).get("content") if isinstance(choice.get("message"), dict) else None,
        choice.get("text"),
    ):
        if candidate is not None:
            return str(candidate)
    return ""


def _extract_stream_reasoning(chunk: dict[str, Any]) -> str:
    choices = chunk.get("choices") or []
    if not choices:
        return ""

    choice = choices[0]
    delta = choice.get("delta") or {}
    message = choice.get("message") if isinstance(choice.get("message"), dict) else {}

    for candidate in (
        delta.get("reasoning_content"),
        delta.get("reasoning"),
        message.get("reasoning_content"),
        message.get("reasoning"),
    ):
        if candidate:
            return str(candidate)
    return ""


def _extract_completion_content(data: dict[str, Any]) -> str:
    choices = data.get("choices") or []
    if not choices:
        return ""

    choice = choices[0]
    message = choice.get("message") or {}
    content = message.get("content")
    if content is not None:
        return str(content)

    text = choice.get("text")
    if text is not None:
        return str(text)
    return ""


def _build_completion_response(response_id: str, model: str, created: int, content: str) -> dict[str, Any]:
    return {
        "id": response_id,
        "model": model,
        "object": "chat.completion",
        "created": created,
        "choices": [
            {
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": content,
                },
                "finish_reason": "stop",
            }
        ],
        "usage": {
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "total_tokens": 0,
        },
    }


def _iter_text_chunks(text: str, chunk_size: int = 48) -> list[str]:
    clean_text = str(text or "")
    if not clean_text:
        return []
    chunks: list[str] = []
    current = ""
    for part in clean_text.splitlines(keepends=True):
        if len(current) + len(part) <= chunk_size:
            current += part
            continue
        if current:
            chunks.append(current)
            current = ""
        start = 0
        while start < len(part):
            chunks.append(part[start : start + chunk_size])
            start += chunk_size
    if current:
        chunks.append(current)
    return chunks
