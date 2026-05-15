from __future__ import annotations

from typing import Any


async def run(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    candidates = node_input.get("candidates") or []
    if not isinstance(candidates, list):
        candidates = [candidates]

    for candidate in candidates:
        if _is_available(candidate):
            return {"result": candidate}

    default = config.get("default")
    return {"result": default}


def _is_available(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, dict) and value.get("skipped") is True:
        return False
    return True
