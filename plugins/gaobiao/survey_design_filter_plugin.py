from __future__ import annotations

from datetime import datetime
from typing import Any


FIELD_MAP = {
    "id": "勘测记录ID",
    "name": "勘测记录名称",
    "projectId": "所属项目ID",
    "projectName": "所属项目",
    "designOrgId": "勘测设计单位ID",
    "designOrgName": "勘测设计单位",
    "beginTime": "开始时间",
    "endTime": "结束时间",
    "surveryReport": "勘测报告",
    "resultReport": "成果报告",
    "analyzeFile": "分析文件",
    "reviewAttachment": "审核附件",
    "status": "状态",
    "createBy": "创建人",
    "createByName": "创建人名称",
}


async def run(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    api_result = plugin_input.get("data") or plugin_input.get("body") or {}
    if not isinstance(api_result, dict):
        return {"output": "接口返回不是 JSON 对象", "records": [], "count": 0, "selected_count": 0}

    if api_result.get("code") not in (None, 0):
        return {"output": f"API错误：{api_result.get('msg')}", "records": [], "count": 0, "selected_count": 0}

    records = _extract_records(api_result)
    if not records:
        empty_message = str(config.get("empty_message") or "无有效勘测设计记录")
        return {"output": empty_message, "records": [], "count": 0, "selected_count": 0}

    top_limit = _parse_limit(config.get("top_risk_limit"), default=20)
    selected = _select_records(records, top_limit)
    return {
        "output": _format_summary(records, selected),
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
        if data:
            return [data]
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    return []


def _parse_time(value: Any) -> datetime | None:
    if not value:
        return None
    text = str(value).strip()
    if not text:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d"):
        try:
            if fmt == "%Y-%m-%d":
                return datetime.strptime(text[:10], fmt)
            return datetime.strptime(text[:19], fmt)
        except ValueError:
            continue
    return None


def _has_file(value: Any) -> bool:
    text = str(value or "").strip()
    return text not in ("", "[]", "{}", "null", "None")


def _check_violation(record: dict[str, Any]) -> str:
    project_id = str(record.get("projectId") or "").strip()
    project_name = str(record.get("projectName") or "").strip()
    design_org_id = str(record.get("designOrgId") or "").strip()
    design_org_name = str(record.get("designOrgName") or "").strip()
    begin_time = record.get("beginTime")
    end_time = record.get("endTime")
    survey_report = record.get("surveryReport")
    result_report = record.get("resultReport")
    analyze_file = record.get("analyzeFile")

    if not project_id or project_id == "0":
        return "违规（规则1：所属项目缺失/无效）"
    if not project_name:
        return "违规（规则1：所属项目名称缺失）"
    if not design_org_id or design_org_id == "0":
        return "违规（规则1：勘测设计单位缺失/无效）"
    if not design_org_name:
        return "违规（规则1：勘测设计单位名称缺失）"

    begin_dt = _parse_time(begin_time)
    end_dt = _parse_time(end_time)
    if not begin_dt:
        return "违规（规则2：勘测开始时间为空/无效）"
    if not end_dt:
        return "违规（规则2：勘测结束时间为空/无效）"
    if end_dt < begin_dt:
        return "违规（规则2：勘测结束时间早于开始时间）"

    if not _has_file(survey_report):
        return "违规（规则3：勘测报告缺失）"
    if not _has_file(result_report):
        return "违规（规则4：成果报告缺失）"
    if not _has_file(analyze_file):
        return "违规（规则4：分析文件缺失）"

    return "合规"


def _parse_limit(raw_limit: Any, default: int) -> int:
    if raw_limit in (None, "", 0, "0"):
        return default
    try:
        limit = int(raw_limit)
    except (TypeError, ValueError):
        return default
    return limit if limit > 0 else default


def _is_violation(label: str) -> bool:
    return "合规" not in label and "鍚堣" not in label


def _select_records(records: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    annotated = [(record, _check_violation(record)) for record in records]
    risky = [record for record, label in annotated if _is_violation(label)]
    normal = [record for record, label in annotated if not _is_violation(label)]
    return (risky + normal)[:limit]


def _format_summary(records: list[dict[str, Any]], selected: list[dict[str, Any]]) -> str:
    labels = [_check_violation(record) for record in records]
    risky_count = sum(1 for label in labels if _is_violation(label))
    return "\n".join(
        [
            "勘测设计数据筛选摘要：",
            f"- 总记录数：{len(records)}",
            f"- 疑似风险记录数：{risky_count}",
            f"- 合规或低风险记录数：{len(records) - risky_count}",
            f"- 已按疑似风险优先选取Top {len(selected)}条样本供大模型分析。",
            "",
            _format_records(selected),
        ]
    ).strip()


def _format_records(records: list[dict[str, Any]]) -> str:
    lines: list[str] = []
    for index, record in enumerate(records, 1):
        lines.append(f"===== 第{index}条勘测设计记录 =====")
        for key, label in FIELD_MAP.items():
            value = record.get(key)
            if value in (None, ""):
                value = "无"
            lines.append(f"{label}：{value}")
        lines.append(f"勘测设计审核判定：{_check_violation(record)}")
        lines.append("-" * 50)
    return "\n".join(lines)
