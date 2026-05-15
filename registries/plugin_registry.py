from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

from mod.plugins.customer_service.complaint_parser_plugin import run as run_complaint_parser_plugin
from mod.plugins.gaobiao.funds_compliance_filter_plugin import run as run_funds_compliance_filter_plugin
from mod.plugins.gaobiao.gaobiao_project_filter_plugin import run as run_gaobiao_project_filter_plugin
from mod.plugins.gaobiao.patrol_clock_filter_plugin import run as run_patrol_clock_filter_plugin
from mod.plugins.gaobiao.survey_design_filter_plugin import run as run_survey_design_filter_plugin
from mod.plugins.gaobiao.time_node_filter_plugin import run as run_time_node_filter_plugin
from mod.plugins.knowledge.batch_download_files_plugin import run as run_batch_download_files_plugin
from mod.plugins.knowledge.download_file_plugin import run as run_download_file_plugin
from mod.plugins.knowledge.knowledge_service_plugin import run as run_knowledge_service_plugin


PluginRunner = Callable[[dict[str, Any], dict[str, Any]], Awaitable[dict[str, Any]]]


PLUGIN_REGISTRY: dict[str, PluginRunner] = {
    "complaint_parser_plugin": run_complaint_parser_plugin,
    "complaint_parser": run_complaint_parser_plugin,
    "funds_compliance_filter_plugin": run_funds_compliance_filter_plugin,
    "funds_compliance_filter": run_funds_compliance_filter_plugin,
    "gaobiao_project_filter_plugin": run_gaobiao_project_filter_plugin,
    "gaobiao_project_filter": run_gaobiao_project_filter_plugin,
    "patrol_clock_filter_plugin": run_patrol_clock_filter_plugin,
    "patrol_clock_filter": run_patrol_clock_filter_plugin,
    "survey_design_filter_plugin": run_survey_design_filter_plugin,
    "survey_design_filter": run_survey_design_filter_plugin,
    "time_node_filter_plugin": run_time_node_filter_plugin,
    "time_node_filter": run_time_node_filter_plugin,
    "batch_download_files_plugin": run_batch_download_files_plugin,
    "batch_download_files": run_batch_download_files_plugin,
    "download_file_plugin": run_download_file_plugin,
    "download_file": run_download_file_plugin,
    "knowledge_service_plugin": run_knowledge_service_plugin,
    "knowledge_service": run_knowledge_service_plugin,
}


def list_plugins() -> list[str]:
    return sorted(PLUGIN_REGISTRY.keys())


def get_plugin_runner(plugin_name: str) -> PluginRunner:
    try:
        return PLUGIN_REGISTRY[plugin_name]
    except KeyError as exc:
        raise ValueError(f"unsupported plugin: {plugin_name}") from exc


async def run_plugin(plugin_name: str, plugin_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    runner = get_plugin_runner(plugin_name)
    return await runner(plugin_input, config)
