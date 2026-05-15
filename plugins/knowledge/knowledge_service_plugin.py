from __future__ import annotations

import asyncio
from typing import Any

import httpx


DEFAULT_TIMEOUT = 120.0
DEFAULT_POLL_INTERVAL = 3.0
DEFAULT_MAX_WAIT = 600.0


async def run(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    action = str(plugin_input.get("action") or config.get("action") or "").strip().lower()
    if not action:
        raise ValueError("knowledge_service_plugin requires action")

    base_url = str(plugin_input.get("base_url") or config.get("base_url") or "http://127.0.0.1:8011").rstrip("/")
    api_key = plugin_input.get("api_key") or config.get("api_key")
    timeout = float(plugin_input.get("timeout") or config.get("timeout") or DEFAULT_TIMEOUT)

    headers = {"Content-Type": "application/json; charset=utf-8"}
    if api_key:
        headers["X-API-Key"] = str(api_key)

    async with httpx.AsyncClient(timeout=timeout, trust_env=False) as client:
        if action == "register_corpus":
            payload = _build_register_payload(plugin_input, config)
            response = await client.post(f"{base_url}/v1/kb/corpora/register", headers=headers, json=payload)
            return _build_response(action, payload, response)

        if action == "corpus_status":
            corpus_id = _require_value(plugin_input.get("corpus_id") or config.get("corpus_id"), "corpus_id")
            response = await client.get(f"{base_url}/v1/kb/corpora/{corpus_id}/status", headers=_get_headers(headers))
            return _build_response(action, {"corpus_id": corpus_id}, response)

        if action == "data":
            payload = _build_data_payload(plugin_input, config)
            response = await client.post(f"{base_url}/v1/kb/data", headers=headers, json=payload)
            return _build_response(action, payload, response)

        if action == "facts":
            payload = _build_facts_payload(plugin_input, config)
            response = await client.post(f"{base_url}/v1/kb/facts", headers=headers, json=payload)
            return _build_response(action, payload, response)

        if action == "query":
            payload = _build_query_payload(plugin_input, config)
            response = await client.post(f"{base_url}/v1/kb/query", headers=headers, json=payload)
            return _build_response(action, payload, response)

        if action == "submit_query":
            payload = _build_query_payload(plugin_input, config)
            response = await client.post(f"{base_url}/v1/kb/query/submit", headers=headers, json=payload)
            return _build_response(action, payload, response)

        if action == "get_job":
            job_id = _require_value(plugin_input.get("job_id") or config.get("job_id"), "job_id")
            response = await client.get(f"{base_url}/v1/kb/jobs/{job_id}", headers=_get_headers(headers))
            return _build_response(action, {"job_id": job_id}, response)

        if action == "wait_job":
            job_id = _require_value(plugin_input.get("job_id") or config.get("job_id"), "job_id")
            result = await _wait_for_job(
                client=client,
                base_url=base_url,
                headers=_get_headers(headers),
                job_id=job_id,
                poll_interval=float(plugin_input.get("poll_interval_seconds") or config.get("poll_interval_seconds") or DEFAULT_POLL_INTERVAL),
                max_wait=float(plugin_input.get("max_wait_seconds") or config.get("max_wait_seconds") or DEFAULT_MAX_WAIT),
            )
            return {
                "action": action,
                "job_id": job_id,
                "status": result.get("status", ""),
                "response": result,
                "result": result.get("result", {}),
                "answer": ((result.get("result") or {}).get("answer") if isinstance(result.get("result"), dict) else None),
                "meta": ((result.get("result") or {}).get("meta") if isinstance(result.get("result"), dict) else None),
            }

        if action == "submit_and_wait_query":
            payload = _build_query_payload(plugin_input, config)
            submit_response = await client.post(f"{base_url}/v1/kb/query/submit", headers=headers, json=payload)
            submit_data = _decode_response(submit_response)
            _raise_for_error_if_needed(submit_response, submit_data)
            job_id = str(submit_data.get("job_id") or "")
            if not job_id:
                raise ValueError("submit_and_wait_query did not return job_id")
            result = await _wait_for_job(
                client=client,
                base_url=base_url,
                headers=_get_headers(headers),
                job_id=job_id,
                poll_interval=float(plugin_input.get("poll_interval_seconds") or config.get("poll_interval_seconds") or DEFAULT_POLL_INTERVAL),
                max_wait=float(plugin_input.get("max_wait_seconds") or config.get("max_wait_seconds") or DEFAULT_MAX_WAIT),
            )
            return {
                "action": action,
                "request": payload,
                "submit_response": submit_data,
                "job_id": job_id,
                "status": result.get("status", ""),
                "response": result,
                "result": result.get("result", {}),
                "answer": ((result.get("result") or {}).get("answer") if isinstance(result.get("result"), dict) else None),
                "meta": ((result.get("result") or {}).get("meta") if isinstance(result.get("result"), dict) else None),
            }

    raise ValueError(f"unsupported knowledge_service_plugin action: {action}")


def _build_register_payload(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    source_dir = _require_value(plugin_input.get("source_dir") or config.get("source_dir"), "source_dir")
    graph_dir = plugin_input.get("graph_dir") or config.get("graph_dir")
    if not graph_dir:
        normalized_source_dir = str(source_dir).rstrip("/\\")
        graph_dir = f"{normalized_source_dir}/graphify-out"
    return {
        "corpus_id": _require_value(plugin_input.get("corpus_id") or config.get("corpus_id"), "corpus_id"),
        "name": plugin_input.get("name", config.get("name")),
        "source_dir": source_dir,
        "graph_dir": graph_dir,
        "description": plugin_input.get("description", config.get("description")),
    }


def _build_data_payload(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    return {
        "corpus_id": _require_value(plugin_input.get("corpus_id") or config.get("corpus_id"), "corpus_id"),
        "question": str(plugin_input.get("question") or config.get("question") or ""),
        "processing_mode": str(plugin_input.get("processing_mode") or config.get("processing_mode") or "auto"),
        "budget": int(plugin_input.get("budget") or config.get("budget") or 2000),
    }


def _build_facts_payload(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    return {
        "corpus_id": _require_value(plugin_input.get("corpus_id") or config.get("corpus_id"), "corpus_id"),
        "question": _require_value(plugin_input.get("question") or config.get("question"), "question"),
        "profile": str(plugin_input.get("profile") or config.get("profile") or "generic"),
        "task_type": str(plugin_input.get("task_type") or config.get("task_type") or "extract_facts"),
        "processing_mode": str(plugin_input.get("processing_mode") or config.get("processing_mode") or "auto"),
        "budget": int(plugin_input.get("budget") or config.get("budget") or 2000),
    }


def _build_query_payload(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    return {
        "corpus_id": _require_value(plugin_input.get("corpus_id") or config.get("corpus_id"), "corpus_id"),
        "question": _require_value(plugin_input.get("question") or config.get("question"), "question"),
        "profile": str(plugin_input.get("profile") or config.get("profile") or "generic"),
        "task_type": str(plugin_input.get("task_type") or config.get("task_type") or "generate_report"),
        "processing_mode": str(plugin_input.get("processing_mode") or config.get("processing_mode") or "auto"),
        "top_k": int(plugin_input.get("top_k") or config.get("top_k") or 8),
        "budget": int(plugin_input.get("budget") or config.get("budget") or 2000),
        "answer_mode": str(plugin_input.get("answer_mode") or config.get("answer_mode") or "auto"),
        "return_contexts": bool(plugin_input.get("return_contexts", config.get("return_contexts", False))),
    }


def _build_response(action: str, payload: dict[str, Any], response: httpx.Response) -> dict[str, Any]:
    data = _decode_response(response)
    _raise_for_error_if_needed(response, data)
    result = data.get("result", data) if isinstance(data, dict) else data
    answer = data.get("answer") if isinstance(data, dict) else None
    meta = data.get("meta") if isinstance(data, dict) else None
    if isinstance(result, dict):
        if answer is None:
            answer = result.get("answer")
        if meta is None:
            meta = result.get("meta")
    return {
        "action": action,
        "request": payload,
        "status_code": response.status_code,
        "response": data,
        "result": result,
        "status": data.get("status", "") if isinstance(data, dict) else "",
        "answer": answer,
        "meta": meta,
        "job_id": data.get("job_id") if isinstance(data, dict) else None,
    }


async def _wait_for_job(
    *,
    client: httpx.AsyncClient,
    base_url: str,
    headers: dict[str, str] | None,
    job_id: str,
    poll_interval: float,
    max_wait: float,
) -> dict[str, Any]:
    elapsed = 0.0
    while True:
        response = await client.get(f"{base_url}/v1/kb/jobs/{job_id}", headers=headers)
        data = _decode_response(response)
        _raise_for_error_if_needed(response, data)
        status = str(data.get("status") or "").lower() if isinstance(data, dict) else ""
        if status in {"succeeded", "failed"}:
            return data
        if elapsed >= max_wait:
            raise TimeoutError(f"wait_job timed out after {max_wait} seconds: {job_id}")
        await asyncio.sleep(poll_interval)
        elapsed += poll_interval


def _decode_response(response: httpx.Response) -> Any:
    content_type = response.headers.get("content-type", "")
    if "application/json" in content_type:
        try:
            return response.json()
        except ValueError:
            return {"raw_text": response.text}
    return {"raw_text": response.text}


def _raise_for_error_if_needed(response: httpx.Response, data: Any) -> None:
    if response.is_success:
        return
    if isinstance(data, dict):
        detail = data.get("detail") or data.get("message") or data
        raise ValueError(f"knowledge-service request failed: {detail}")
    raise ValueError(f"knowledge-service request failed: HTTP {response.status_code}")


def _require_value(value: Any, field_name: str) -> Any:
    if value in (None, ""):
        raise ValueError(f"knowledge_service_plugin requires {field_name}")
    return value


def _get_headers(headers: dict[str, str]) -> dict[str, str]:
    return {key: value for key, value in headers.items() if key.lower() != "content-type"}
