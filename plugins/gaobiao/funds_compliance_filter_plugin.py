from __future__ import annotations

from typing import Any


FIELD_MAP = {
    "id": "资金记录ID",
    "fundsYear": "年度",
    "regionCode": "地区编码",
    "regionName": "地区名称",
    "account": "资金科目",
    "accountId": "账户ID",
    "projectId": "项目ID",
    "projectName": "关联项目",
    "assignedFunds": "分配经费",
    "isArrived": "是否拨付到位",
    "transferVoucher": "财政拨付凭证",
    "fundsPlan": "资金使用方案",
    "usedFunds": "已使用经费",
    "fundsUsage": "资金使用说明",
    "dutyPerson": "责任人",
    "createBy": "创建人",
    "status": "状态",
}


async def run(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    api_result = plugin_input.get("data") or plugin_input.get("body") or {}
    if not isinstance(api_result, dict):
        return {"output": "接口返回不是 JSON 对象", "records": [], "count": 0, "selected_count": 0}

    if api_result.get("code") not in (None, 0):
        return {"output": f"API错误：{api_result.get('msg')}", "records": [], "count": 0, "selected_count": 0}

    records = _extract_records(api_result)
    if not records:
        empty_message = str(config.get("empty_message") or "无有效资金管理记录")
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
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    return []


def _check_violation(record: dict[str, Any]) -> str:
    funds_year = str(record.get("fundsYear") or "").strip()
    region_name = str(record.get("regionName") or "").strip()
    account = str(record.get("account") or "").strip()
    project_id = str(record.get("projectId") or "").strip()
    project_name = str(record.get("projectName") or "").strip()
    is_arrived = record.get("isArrived", 0)
    transfer_voucher = str(record.get("transferVoucher") or "").strip()
    funds_plan = str(record.get("fundsPlan") or "").strip()
    funds_usage = str(record.get("fundsUsage") or "").strip()

    if not funds_year or funds_year == "0":
        return "违规（规则1：年度为空/无效）"
    if not region_name:
        return "违规（规则1：地区名称缺失）"
    if not account:
        return "违规（规则1：资金科目为空）"
    if not project_id or project_id == "0" or not project_name:
        return "违规（规则1：关联项目缺失/未登记/无法匹配主体）"

    try:
        assign_amount = float(record.get("assignedFunds") or 0)
        use_amount = float(record.get("usedFunds") or 0)
    except (TypeError, ValueError):
        return "违规（规则2：资金金额格式错误）"

    if assign_amount <= 0:
        return "违规（规则2：分配资金未填报/为空）"
    if is_arrived not in (1, "1", True):
        return "违规（规则2：资金未拨付到位）"
    if not transfer_voucher or transfer_voucher in ("[]", "null"):
        return "违规（规则2：未上传财政拨付凭证/凭证无效）"
    if not funds_plan or len(funds_plan) < 10:
        return "违规（规则2：无资金使用方案/方案为空/与项目不符）"
    if use_amount > assign_amount:
        return "违规（规则2：已使用经费超过分配经费）"
    if not funds_usage:
        return "违规（规则2：资金用途未记录/与项目内容不一致）"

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
            "资金管理数据筛选摘要：",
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
        lines.append(f"===== 第{index}条资金管理记录 =====")
        for key, label in FIELD_MAP.items():
            value = record.get(key)
            if key == "isArrived":
                value = "是" if value in (1, "1", True) else "否"
            elif value is True:
                value = "是"
            elif value is False:
                value = "否"
            elif value in (None, ""):
                value = "无"
            lines.append(f"{label}：{value}")
        lines.append(f"资金管理审核判定：{_check_violation(record)}")
        lines.append("-" * 50)
    return "\n".join(lines)
