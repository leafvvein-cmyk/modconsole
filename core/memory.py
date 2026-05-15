from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from mod.core.database import WorkflowConversation, WorkflowConversationMessage, utc_now


DEFAULT_MEMORY_WINDOW_SIZE = 8
MAX_TITLE_LENGTH = 80


def prepare_conversation_memory(
    session: Session,
    workflow_id: str,
    inputs: dict[str, Any],
    meta: dict[str, Any],
    *,
    default_enabled: bool = False,
) -> dict[str, Any]:
    options = normalize_memory_options(meta.get("memory"), default_enabled=default_enabled, has_conversation_id=bool(meta.get("conversation_id")))
    if not options["enabled"]:
        return {}

    conversation = get_or_create_conversation(
        session,
        workflow_id,
        conversation_id=meta.get("conversation_id"),
        title_hint=extract_user_message(inputs),
        metadata={"source": "workflow_debug" if default_enabled else "workflow_run"},
    )
    payload = build_conversation_payload(session, conversation, int(options["window_size"]))
    payload["enabled"] = True
    payload["window_size"] = int(options["window_size"])
    payload["current_user_message"] = extract_user_message(inputs)
    meta["conversation_id"] = payload["conversation_id"]
    meta["conversation"] = payload
    return payload


def finalize_conversation_memory(
    session: Session,
    workflow_id: str,
    inputs: dict[str, Any],
    meta: dict[str, Any],
    outputs: dict[str, Any],
    traces: list[Any] | None = None,
    *,
    default_enabled: bool = False,
) -> dict[str, Any]:
    options = normalize_memory_options(meta.get("memory"), default_enabled=default_enabled, has_conversation_id=bool(meta.get("conversation_id")))
    if not options["enabled"]:
        return {}

    conversation = get_or_create_conversation(
        session,
        workflow_id,
        conversation_id=meta.get("conversation_id"),
        title_hint=extract_user_message(inputs),
        metadata={"source": "workflow_debug" if default_enabled else "workflow_run"},
    )
    user_message = extract_user_message(inputs)
    assistant_message = extract_assistant_message(outputs)
    token_usage = extract_token_usage(outputs, traces or [])
    run_id = str(meta.get("_run_id") or "")

    if user_message:
        append_message(session, conversation, "user", user_message, metadata={"run_id": run_id})
    if assistant_message:
        append_message(session, conversation, "assistant", assistant_message, metadata={"run_id": run_id}, token_usage=token_usage)

    conversation.updated_at = utc_now()
    session.flush()
    payload = build_conversation_payload(session, conversation, int(options["window_size"]))
    meta["conversation_id"] = payload["conversation_id"]
    meta["conversation"] = payload
    return payload


def normalize_memory_options(raw: Any, *, default_enabled: bool, has_conversation_id: bool) -> dict[str, Any]:
    if raw is False:
        return {"enabled": False, "window_size": DEFAULT_MEMORY_WINDOW_SIZE}
    if isinstance(raw, dict):
        enabled = raw.get("enabled")
        window_size = raw.get("window_size", raw.get("limit", DEFAULT_MEMORY_WINDOW_SIZE))
        if enabled is None:
            enabled = default_enabled or has_conversation_id
        return {"enabled": bool(enabled), "window_size": _positive_int(window_size, DEFAULT_MEMORY_WINDOW_SIZE)}
    return {"enabled": bool(default_enabled or has_conversation_id), "window_size": DEFAULT_MEMORY_WINDOW_SIZE}


def get_or_create_conversation(
    session: Session,
    workflow_id: str,
    *,
    conversation_id: Any = None,
    title_hint: str = "",
    metadata: dict[str, Any] | None = None,
) -> WorkflowConversation:
    parsed_id = parse_conversation_id(conversation_id)
    conversation = session.get(WorkflowConversation, parsed_id) if parsed_id else None
    if conversation is not None and conversation.workflow_id == workflow_id and conversation.enabled:
        conversation.updated_at = utc_now()
        return conversation

    conversation = WorkflowConversation(
        id=parsed_id or uuid.uuid4(),
        workflow_id=workflow_id,
        title=_title_from_text(title_hint),
        summary="",
        conversation_metadata=dict(metadata or {}),
        enabled=True,
    )
    session.add(conversation)
    session.flush()
    return conversation


def build_conversation_payload(session: Session, conversation: WorkflowConversation, window_size: int = DEFAULT_MEMORY_WINDOW_SIZE) -> dict[str, Any]:
    size = max(0, window_size)
    statement = (
        select(WorkflowConversationMessage)
        .where(WorkflowConversationMessage.conversation_id == conversation.id)
        .order_by(WorkflowConversationMessage.created_at.desc())
        .limit(size)
    )
    recent = list(reversed(session.execute(statement).scalars().all()))
    message_count = session.execute(
        select(func.count(WorkflowConversationMessage.id)).where(WorkflowConversationMessage.conversation_id == conversation.id)
    ).scalar_one()
    messages = [
        {
            "id": str(message.id),
            "role": message.role,
            "content": message.content,
            "metadata": message.message_metadata,
            "token_usage": message.token_usage,
            "created_at": message.created_at.isoformat() if message.created_at else None,
        }
        for message in recent
    ]
    return {
        "conversation_id": str(conversation.id),
        "workflow_id": conversation.workflow_id,
        "title": conversation.title or "",
        "summary": conversation.summary or "",
        "messages": messages,
        "message_count": int(message_count or 0),
    }


def load_conversation_payload(
    session: Session,
    workflow_id: str,
    conversation_id: Any,
    window_size: int = DEFAULT_MEMORY_WINDOW_SIZE,
) -> dict[str, Any] | None:
    parsed_id = parse_conversation_id(conversation_id)
    if not parsed_id:
        return None
    conversation = session.get(WorkflowConversation, parsed_id)
    if conversation is None or conversation.workflow_id != workflow_id or not conversation.enabled:
        return None
    return build_conversation_payload(session, conversation, window_size)


def append_message(
    session: Session,
    conversation: WorkflowConversation,
    role: str,
    content: str,
    *,
    metadata: dict[str, Any] | None = None,
    token_usage: dict[str, Any] | None = None,
) -> WorkflowConversationMessage:
    message = WorkflowConversationMessage(
        conversation_id=conversation.id,
        role=role,
        content=content,
        message_metadata=dict(metadata or {}),
        token_usage=dict(token_usage or {}),
    )
    session.add(message)
    if role == "user" and not conversation.title:
        conversation.title = _title_from_text(content)
    conversation.updated_at = utc_now()
    session.flush()
    return message


def parse_conversation_id(value: Any) -> uuid.UUID | None:
    if value in (None, ""):
        return None
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError):
        return None


def extract_user_message(inputs: dict[str, Any]) -> str:
    preferred_keys = ("query", "question", "message", "input", "text", "prompt")
    for key in preferred_keys:
        value = inputs.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    for value in inputs.values():
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def extract_assistant_message(outputs: dict[str, Any]) -> str:
    preferred_keys = ("answer", "text", "message", "content", "result", "output")
    direct = _extract_text_from_mapping(outputs, preferred_keys)
    if direct:
        return direct
    for value in outputs.values():
        nested = _extract_text(value, preferred_keys)
        if nested:
            return nested
    return ""


def extract_token_usage(outputs: dict[str, Any], traces: list[Any]) -> dict[str, Any]:
    output_usage = _find_usage(outputs)
    if output_usage:
        return output_usage
    for trace in reversed(traces):
        trace_output = getattr(trace, "output", None)
        if trace_output is None and isinstance(trace, dict):
            trace_output = trace.get("output")
        usage = _find_usage(trace_output)
        if usage:
            return usage
    return {}


def _find_usage(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        usage = value.get("usage")
        if isinstance(usage, dict):
            return usage
        for item in value.values():
            nested = _find_usage(item)
            if nested:
                return nested
    if isinstance(value, list):
        for item in value:
            nested = _find_usage(item)
            if nested:
                return nested
    return {}


def _extract_text(value: Any, keys: tuple[str, ...]) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, dict):
        return _extract_text_from_mapping(value, keys)
    return ""


def _extract_text_from_mapping(value: dict[str, Any], keys: tuple[str, ...]) -> str:
    for key in keys:
        candidate = value.get(key)
        if isinstance(candidate, str) and candidate.strip():
            return candidate.strip()
        if isinstance(candidate, dict):
            nested = _extract_text_from_mapping(candidate, keys)
            if nested:
                return nested
    return ""


def _title_from_text(text: str) -> str:
    clean = " ".join(str(text or "").split())
    return clean[:MAX_TITLE_LENGTH] if clean else "New conversation"


def _positive_int(value: Any, fallback: int) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError):
        return fallback
    return number if number > 0 else fallback
