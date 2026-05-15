from __future__ import annotations

from typing import Any


FIELD_MAP = {
    "id": "项目ID",
    "name": "项目标段名称",
    "number": "项目编号",
    "taskName": "建设任务名称",
    "taskNumber": "任务编号",
    "regionName": "区域",
    "projectArea": "建设面积(亩)",
    "projectBudget": "项目预算(万元)",
    "projectIntroduction": "项目介绍",
    "status": "项目状态",
    "operatorName": "操作人",
    "createTime": "创建时间",
    "updateTime": "更新时间",
}


async def run(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    api_result = plugin_input.get("data") or plugin_input.get("body") or {}
    if not isinstance(api_result, dict):
        return {"output": "接口返回不是 JSON 对象", "records": [], "count": 0}

    if api_result.get("code") not in (None, 0):
        return {"output": f"API错误：{api_result.get('msg')}", "records": [], "count": 0}

    records = _extract_records(api_result)
    if not records:
        return {"output": "暂无项目任务记录", "records": [], "count": 0}

    limit = _parse_limit(config.get("limit"))
    selected = records if limit is None else records[:limit]
    return {
        "output": _format_records(selected),
        "records": selected,
        "count": len(records),
        "selected_count": len(selected),
    }


def _parse_limit(raw_limit: Any) -> int | None:
    if raw_limit in (None, "", 0, "0"):
        return None

    if isinstance(raw_limit, str) and raw_limit.strip().lower() in {"all", "*", "none", "unlimited"}:
        return None

    limit = int(raw_limit)
    return limit if limit > 0 else None


def _extract_records(api_result: dict[str, Any]) -> list[dict[str, Any]]:
    data = api_result.get("data") or {}
    if isinstance(data, dict):
        records = data.get("records") or []
        if isinstance(records, list):
            return [item for item in records if isinstance(item, dict)]
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    return []


def _format_records(records: list[dict[str, Any]]) -> str:
    lines: list[str] = []
    for index, record in enumerate(records, 1):
        lines.append(f"===== 第{index}条项目任务记录 =====")
        for key, label in FIELD_MAP.items():
            value = record.get(key)
            if value not in (None, "", "[]", "{}"):
                lines.append(f"{label}：{value}")
        lines.append("")
    return "\n".join(lines).strip()
