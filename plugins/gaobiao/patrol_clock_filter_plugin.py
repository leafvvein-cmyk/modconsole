from __future__ import annotations

from typing import Any


CONSTRUCTION_FIELD_MAP = {
    "id": "打卡记录ID",
    "constructorName": "管护人员",
    "constructorMobile": "联系电话",
    "projectName": "项目名称",
    "lotsName": "标段",
    "address": "打卡地点",
    "clockType": "打卡类型",
    "scene": "巡查场景",
    "createTime": "打卡时间",
    "timeLength": "巡田时长(分钟)",
    "distance": "巡田距离(米)",
    "state": "状态",
}


SUPERVISOR_FIELD_MAP = {
    "id": "监理打卡ID",
    "supervisorName": "监理人员",
    "supervisorMobile": "联系电话",
    "projectName": "项目名称",
    "lotsName": "标段",
    "address": "打卡地点",
    "clockType": "打卡类型",
    "createTime": "打卡时间",
    "timeLength": "巡田时长(分钟)",
    "distance": "巡田距离(米)",
    "state": "状态",
}


async def run(plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    api_result = plugin_input.get("data") or plugin_input.get("body") or {}
    if not isinstance(api_result, dict):
        return {"output": "接口返回不是 JSON 对象", "records": [], "count": 0, "selected_count": 0}

    if api_result.get("code") not in (None, 0):
        return {"output": f"API错误：{api_result.get('msg')}", "records": [], "count": 0, "selected_count": 0}

    records = _extract_records(api_result)
    if not records:
        empty_message = str(config.get("empty_message") or "无有效日常打卡/巡护记录")
        return {"output": empty_message, "records": [], "count": 0, "selected_count": 0}

    mode = str(config.get("mode") or "construction").strip().lower()
    field_map = SUPERVISOR_FIELD_MAP if mode == "supervisor" else CONSTRUCTION_FIELD_MAP
    title = str(config.get("title") or ("监理巡护打卡记录" if mode == "supervisor" else "日常打卡巡护记录"))
    include_face_image = bool(config.get("include_face_image", mode == "supervisor"))
    limit = _parse_limit(config.get("limit"))
    selected = records if limit is None else records[:limit]

    return {
        "output": _format_records(selected, field_map, title, include_face_image),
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


def _parse_limit(raw_limit: Any) -> int | None:
    if raw_limit in (None, "", 0, "0"):
        return None

    if isinstance(raw_limit, str) and raw_limit.strip().lower() in {"all", "*", "none", "unlimited"}:
        return None

    limit = int(raw_limit)
    return limit if limit > 0 else None


def _format_records(
    records: list[dict[str, Any]],
    field_map: dict[str, str],
    title: str,
    include_face_image: bool,
) -> str:
    lines: list[str] = []
    for index, record in enumerate(records, 1):
        lines.append(f"===== 第{index}条{title} =====")
        for key, label in field_map.items():
            value = record.get(key)
            if value not in (None, "", "[]", "{}"):
                lines.append(f"{label}：{value}")

        lines.append(f"巡护轨迹：{_has_value(record.get('geoTrack'))}")
        lines.append(f"现场照片：{_has_value(record.get('imageFile'))}")
        lines.append(f"现场视频：{_has_value(record.get('videoFile'))}")
        if include_face_image:
            lines.append(f"人脸照片：{_has_value(record.get('faceImage'))}")
        lines.append("")

    return "\n".join(lines).strip()


def _has_value(value: Any) -> str:
    return "有" if value not in (None, "", "[]", "{}") else "无"
