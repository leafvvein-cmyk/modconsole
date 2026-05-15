from __future__ import annotations

from datetime import datetime
from typing import Any


NODE_FIELDS = [
    ("surveyDesignTendersDate", "项目前期设计招投标"),
    ("surveyDate", "实地勘测"),
    ("projectDesignDate", "工程设计"),
    ("constructionTendersDate", "施工单位招投标"),
    ("supervisionTendersDate", "监理单位招投标"),
    ("completionAcceptanceDate", "竣工验收"),
]

FIELD_MAP = {
    "id": "时间节点ID",
    "projectName": "项目名称",
    "name": "名称",
    "taskName": "任务名称",
    "taskNumber": "任务编号",
    "regionName": "区域名称",
    "regionCode": "行政区划编码",
    "surveyDesignTendersDate": "项目前期设计招投标",
    "surveyDate": "实地勘测",
    "projectDesignDate": "工程设计",
    "constructionTendersDate": "施工单位招投标",
    "supervisionTendersDate": "监理单位招投标",
    "completionAcceptanceDate": "竣工验收",
    "alertLeadTime": "预警时间(天)",
    "alertType": "预警类型",
    "createTime": "创建时间",
    "updateTime": "更新时间"
}


async def run(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    api_result = plugin_input.get("data") or plugin_input.get("body") or {}
    if not isinstance(api_result, dict):
        return {"output": "接口返回不是 JSON 对象", "records": [], "count": 0, "selected_count": 0}

    if api_result.get("code") not in (None, 0):
        return {
            "output": f"API错误：{api_result.get('msg') or api_result.get('message') or '未知错误'}",
            "records": [],
            "count": 0,
            "selected_count": 0,
        }

    records = _extract_records(api_result)
    if not records:
        return {"output": "无有效时间节点管理记录", "records": [], "count": 0, "selected_count": 0}

    filters = _normalize_filters(plugin_input.get("filters"), config)
    filtered = [record for record in records if _matches_filters(record, filters)]
    if not filtered:
        return {"output": "未找到符合条件的时间节点管理记录", "records": [], "count": len(records), "selected_count": 0}

    limit = _parse_limit(config.get("limit"))
    selected = filtered if limit is None else filtered[:limit]
    return {
        "output": _format_records(selected),
        "records": selected,
        "count": len(records),
        "selected_count": len(selected),
    }


def _extract_records(api_result: dict[str, Any]) -> list[dict[str, Any]]:
    data = api_result.get("data") or {}
    if isinstance(data, dict):
        records = data.get("records") or []
        if isinstance(records, list):
            return [item for item in records if isinstance(item, dict)]
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    return []


def _normalize_filters(raw_filters: Any, config: dict[str, Any]) -> dict[str, str]:
    filters: dict[str, str] = {}
    if isinstance(config, dict):
        for key in ("name", "regionCode", "regionName", "alertType", "createStart"):
            value = config.get(key)
            if value not in (None, ""):
                filters[key] = str(value).strip()

    if isinstance(raw_filters, dict):
        for key in ("name", "regionCode", "regionName", "alertType", "createStart"):
            value = raw_filters.get(key)
            if value not in (None, ""):
                filters[key] = str(value).strip()

    return filters


def _matches_filters(record: dict[str, Any], filters: dict[str, str]) -> bool:
    name = filters.get("name")
    if name:
        joined = " ".join(
            str(item)
            for item in (
                record.get("name"),
                record.get("projectName"),
                record.get("taskName"),
                record.get("taskNumber"),
                record.get("number"),
            )
            if item not in (None, "")
        )
        if name not in joined:
            return False

    region_code = filters.get("regionCode")
    if region_code and region_code != str(record.get("regionCode", "")).strip():
        return False

    region_name = filters.get("regionName")
    if region_name and region_name not in str(record.get("regionName", "")).strip():
        return False

    alert_type = filters.get("alertType")
    if alert_type and alert_type != str(record.get("alertType", "")).strip():
        return False

    create_start = filters.get("createStart")
    if create_start:
        create_time = str(record.get("createTime", "")).strip()
        if create_time and create_time < create_start:
            return False

    return True


def _parse_limit(raw_limit: Any) -> int | None:
    if raw_limit in (None, "", 0, "0"):
        return None
    if isinstance(raw_limit, str) and raw_limit.strip().lower() in {"all", "*", "none", "unlimited"}:
        return None

    limit = int(raw_limit)
    return limit if limit > 0 else None


def _format_records(records: list[dict[str, Any]]) -> str:
    lines: list[str] = []
    for index, record in enumerate(records, 1):
        lines.append(f"===== 第{index}条时间节点记录 =====")
        for key, label in FIELD_MAP.items():
            value = record.get(key)
            if value not in (None, "", "[]", "{}", "null"):
                lines.append(f"{label}：{value}")

        audit = _audit_record(record)
        lines.append(f"时间节点审核判定：{audit['result']}")
        if audit["details"]:
            lines.append(f"风险说明：{'；'.join(audit['details'])}")
        lines.append("")

    return "\n".join(lines).strip()


def _audit_record(record: dict[str, Any]) -> dict[str, Any]:
    now = datetime.now()
    issues: list[str] = []
    warnings: list[str] = []
    parsed_nodes = [(label, _parse_date(record.get(field))) for field, label in NODE_FIELDS]

    for index in range(len(parsed_nodes) - 1):
        current_name, current_date = parsed_nodes[index]
        next_name, next_date = parsed_nodes[index + 1]
        if current_date is None and next_date is not None:
            issues.append(f"{current_name}未完成，但{next_name}已开始")
        if current_date is not None and next_date is not None and next_date < current_date:
            issues.append(f"{next_name}早于{current_name}，顺序错误")

    alert_lead_time = _parse_int(record.get("alertLeadTime"))
    for node_name, node_date in parsed_nodes:
        if node_date is None:
            continue
        if node_date.date() < now.date():
            warnings.append(f"{node_name}计划时间已过，需核验是否存在超期未完成")
            continue

        if alert_lead_time > 0:
            remaining_days = (node_date.date() - now.date()).days
            if 0 <= remaining_days <= alert_lead_time:
                warnings.append(f"{node_name}已进入预警期，剩余{remaining_days}天")

    if issues:
        return {"result": "违规", "details": _dedupe_keep_order(issues + warnings)}
    if warnings:
        return {"result": "预警", "details": _dedupe_keep_order(warnings)}
    return {"result": "合规", "details": []}


def _parse_date(value: Any) -> datetime | None:
    if value in (None, "", "null"):
        return None

    raw = str(value).strip()
    if not raw:
        return None
    raw = raw.replace("T", " ")

    for pattern in (
        "%Y-%m-%d",
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y/%m/%d",
        "%Y/%m/%d %H:%M:%S",
        "%Y/%m/%d %H:%M",
    ):
        try:
            return datetime.strptime(raw[:19], pattern)
        except ValueError:
            continue
    return None


def _parse_int(value: Any) -> int:
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return 0


def _dedupe_keep_order(items: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        if item in seen:
            continue
        seen.add(item)
        result.append(item)
    return result
