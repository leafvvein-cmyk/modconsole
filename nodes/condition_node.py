from __future__ import annotations

from typing import Any


async def run(node_input: dict, config: dict) -> dict:
    actual = node_input.get("actual")
    operator = str(config.get("operator", "equals"))
    expected = config.get("value")

    matched = _match(actual, operator, expected)

    return {
        "actual": actual,
        "expected": expected,
        "operator": operator,
        "matched": matched,
    }


def _match(actual: Any, operator: str, expected: Any) -> bool:
    if operator == "equals":
        return actual == expected
    if operator == "not_equals":
        return actual != expected
    if operator == "contains":
        return str(expected) in str(actual)
    if operator == "not_contains":
        return str(expected) not in str(actual)
    if operator == "contains_any":
        if not isinstance(expected, list):
            return False
        actual_text = str(actual)
        return any(str(item) in actual_text for item in expected)
    if operator == "in":
        return actual in expected if isinstance(expected, list) else False
    if operator == "not_in":
        return actual not in expected if isinstance(expected, list) else False
    if operator == "exists":
        return actual is not None and actual != ""
    if operator == "not_exists":
        return actual is None or actual == ""
    if operator == "gt":
        return _to_number(actual) > _to_number(expected)
    if operator == "gte":
        return _to_number(actual) >= _to_number(expected)
    if operator == "lt":
        return _to_number(actual) < _to_number(expected)
    if operator == "lte":
        return _to_number(actual) <= _to_number(expected)
    raise ValueError(f"unsupported condition operator: {operator}")


def _to_number(value: Any) -> float:
    try:
        return float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"value is not numeric: {value}") from exc
