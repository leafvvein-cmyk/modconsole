from __future__ import annotations

from typing import Any


async def run(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    conversation = _as_dict(node_input.get("conversation") or node_input.get("memory"))
    window_size = _positive_int(config.get("window_size") or config.get("limit"), 8)
    include_summary = _bool_value(config.get("include_summary"), True)
    role_filter = _string_list(config.get("roles") or config.get("role_filter"), ["user", "assistant"])
    include_keywords = _string_list(config.get("include_keywords"), [])
    exclude_keywords = _string_list(config.get("exclude_keywords"), [])
    max_message_chars = _positive_int(config.get("max_message_chars"), 0)
    messages = _normalize_messages(
        conversation.get("messages"),
        window_size,
        role_filter=role_filter,
        include_keywords=include_keywords,
        exclude_keywords=exclude_keywords,
        max_message_chars=max_message_chars,
    )
    summary = str(conversation.get("summary") or "") if include_summary else ""
    prompt_context = _format_prompt_context(summary, messages)

    return {
        "conversation_id": str(conversation.get("conversation_id") or ""),
        "summary": summary,
        "messages": messages,
        "message_count": int(conversation.get("message_count") or len(messages)),
        "prompt_context": prompt_context,
        "last_user_message": _last_message(messages, "user"),
        "last_assistant_message": _last_message(messages, "assistant"),
        "filters": {
            "roles": role_filter,
            "include_keywords": include_keywords,
            "exclude_keywords": exclude_keywords,
            "max_message_chars": max_message_chars,
        },
    }


def _normalize_messages(
    raw_messages: Any,
    window_size: int,
    *,
    role_filter: list[str],
    include_keywords: list[str],
    exclude_keywords: list[str],
    max_message_chars: int,
) -> list[dict[str, str]]:
    if not isinstance(raw_messages, list):
        return []
    normalized: list[dict[str, str]] = []
    for item in raw_messages[-window_size:]:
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


def _format_prompt_context(summary: str, messages: list[dict[str, str]]) -> str:
    parts: list[str] = []
    if summary.strip():
        parts.append(f"Conversation summary:\n{summary.strip()}")
    if messages:
        history = "\n".join(f"{message['role']}: {message['content']}" for message in messages)
        parts.append(f"Recent conversation:\n{history}")
    return "\n\n".join(parts)


def _last_message(messages: list[dict[str, str]], role: str) -> str:
    for message in reversed(messages):
        if message["role"] == role:
            return message["content"]
    return ""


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
