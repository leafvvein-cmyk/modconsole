from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import joinedload

from mod.core.auth import seed_default_admin
from mod.core.database import (
    NodeTypeRegistration,
    PluginRegistration,
    Project,
    UserAccount,
    UserProjectAccess,
    WorkflowApp,
    WorkflowIcon,
    init_database,
    session_scope,
)
from mod.core.workflow_loader import get_workflow_relative_path, list_workflows, load_workflow
from mod.registries.node_registry import NODE_STREAM_REGISTRY, list_node_types
from mod.registries.plugin_registry import PLUGIN_REGISTRY, list_plugins


@dataclass(frozen=True)
class WorkflowSeed:
    name: str
    project_code: str
    category: str
    icon_key: str
    icon_color: str
    tags: list[str]
    description: str
    sort_order: int
    owner: str = "系统"
    status: str = "published"
    version: int = 1


PROJECT_SEEDS = [
    {
        "code": "gaobiao",
        "name": "高标准农田",
        "description": "高标准农田数字化监管相关工作流。",
        "icon_key": "landmark",
        "color": "#2563eb",
        "sort_order": 10,
    },
    {
        "code": "customer_service",
        "name": "客户服务",
        "description": "客户投诉、工单与服务分析相关工作流。",
        "icon_key": "messages_square",
        "color": "#16a34a",
        "sort_order": 20,
    },
]


ICON_SEEDS = [
    ("construction", "施工进度", "HardHat", "#2563eb", "#eff6ff", 10),
    ("shield_check", "监理履职", "ShieldCheck", "#0f766e", "#ecfdf5", 20),
    ("map_pinned", "巡田管护", "MapPinned", "#15803d", "#f0fdf4", 30),
    ("wallet_cards", "资金管理", "WalletCards", "#b45309", "#fffbeb", 40),
    ("calendar_clock", "时间节点", "CalendarClock", "#7c3aed", "#f5f3ff", 50),
    ("file_warning", "文件预警", "FileWarning", "#dc2626", "#fef2f2", 60),
    ("compass", "导航助手", "Compass", "#0369a1", "#f0f9ff", 70),
    ("messages_square", "客诉分析", "MessagesSquare", "#16a34a", "#f0fdf4", 80),
    ("database_zap", "知识库", "DatabaseZap", "#4f46e5", "#eef2ff", 90),
    ("brain_circuit", "智能分析", "BrainCircuit", "#9333ea", "#faf5ff", 100),
    ("landmark", "项目", "Landmark", "#2563eb", "#eff6ff", 110),
]


WORKFLOW_SEEDS: dict[str, WorkflowSeed] = {
    "construction_progress_supervision": WorkflowSeed("施工进度监督", "gaobiao", "建设管理", "construction", "#2563eb", ["施工", "进度", "监督"], "施工进度上报、打卡、节点核验和风险分析。", 10),
    "supervision_duty_analysis": WorkflowSeed("监理履职分析", "gaobiao", "建设管理", "shield_check", "#0f766e", ["监理", "履职", "打卡"], "监理打卡时长、履职合规和违规风险分析。", 20),
    "patrol_management_analysis": WorkflowSeed("建后巡田管理分析", "gaobiao", "建后管护", "map_pinned", "#15803d", ["巡田", "管护", "建后"], "建后管护巡田记录、履职合规和风险分析。", 30),
    "time_node_management_analysis": WorkflowSeed("时间节点管理分析", "gaobiao", "进度管理", "calendar_clock", "#7c3aed", ["时间节点", "超期", "预警"], "时间节点顺序、超期、预警和流程逻辑分析。", 40),
    "funds_management_analysis": WorkflowSeed("资金管理分析", "gaobiao", "资金管理", "wallet_cards", "#b45309", ["资金", "拨付", "合规"], "资金管理环节合规性、违规判定与风险预警。", 50),
    "survey_design_analysis": WorkflowSeed("勘测设计分析", "gaobiao", "前期管理", "brain_circuit", "#9333ea", ["勘测", "设计", "资料"], "勘测设计资料完整性、时间逻辑和履职风险分析。", 60),
    "gaobiao_mod": WorkflowSeed("高标招投标分析", "gaobiao", "招投标", "landmark", "#2563eb", ["招投标", "合规", "风险"], "高标准农田招投标合规分析与风险预警。", 70),
    "navigation_assistant": WorkflowSeed("导航助手", "gaobiao", "平台导航", "compass", "#0369a1", ["导航", "页面", "助手"], "识别页面导航意图并返回候选页面。", 80),
    "file_warning_from_api": WorkflowSeed("文件预警分析", "gaobiao", "知识库", "file_warning", "#dc2626", ["文件", "预警", "知识库"], "获取多文件地址后批量下载、解析并完成文件预警分析。", 90),
    "file_warning_submit": WorkflowSeed("文件预警提交异步任务", "gaobiao", "知识库", "database_zap", "#4f46e5", ["文件", "异步", "知识库"], "提交文件预警异步分析任务并返回 job_id。", 100),
    "file_warning_job_status": WorkflowSeed("文件预警查询异步结果", "gaobiao", "知识库", "database_zap", "#4f46e5", ["文件", "任务", "查询"], "根据 job_id 查询文件预警异步任务状态和结果。", 110),
    "customer_complaint_analysis": WorkflowSeed("客户投诉分析", "customer_service", "客户服务", "messages_square", "#16a34a", ["投诉", "客服", "分析"], "分析客户投诉优先级、问题类型、派单建议和处理部门。", 10),
}


PLUGIN_SEEDS: dict[str, dict[str, Any]] = {
    "complaint_parser_plugin": {"display_name": "投诉解析插件", "domain": "客户服务", "project_code": "customer_service", "description": "解析模型输出的客户投诉分析结果。", "icon_key": "messages_square", "sort_order": 10},
    "funds_compliance_filter_plugin": {"display_name": "资金合规筛查插件", "domain": "高标准农田", "project_code": "gaobiao", "description": "筛查资金管理数据中的项目、拨付、凭证和使用异常。", "icon_key": "wallet_cards", "sort_order": 20},
    "gaobiao_project_filter_plugin": {"display_name": "高标项目筛查插件", "domain": "高标准农田", "project_code": "gaobiao", "description": "筛查高标准农田项目基础数据。", "icon_key": "landmark", "sort_order": 30},
    "patrol_clock_filter_plugin": {"display_name": "打卡巡护筛查插件", "domain": "高标准农田", "project_code": "gaobiao", "description": "筛查巡护、施工和监理打卡记录。", "icon_key": "map_pinned", "sort_order": 40},
    "survey_design_filter_plugin": {"display_name": "勘测设计筛查插件", "domain": "高标准农田", "project_code": "gaobiao", "description": "筛查勘测设计资料、时间和关联项目数据。", "icon_key": "brain_circuit", "sort_order": 50},
    "time_node_filter_plugin": {"display_name": "时间节点筛查插件", "domain": "高标准农田", "project_code": "gaobiao", "description": "筛查项目节点顺序、超期和预警状态。", "icon_key": "calendar_clock", "sort_order": 60},
    "batch_download_files_plugin": {"display_name": "批量文件下载插件", "domain": "知识库", "project_code": "gaobiao", "description": "批量下载文件并准备文档解析输入。", "icon_key": "database_zap", "sort_order": 70},
    "download_file_plugin": {"display_name": "文件下载插件", "domain": "知识库", "project_code": "gaobiao", "description": "下载单个文件并返回本地文件信息。", "icon_key": "database_zap", "sort_order": 80},
    "knowledge_service_plugin": {"display_name": "知识库服务插件", "domain": "知识库", "project_code": "gaobiao", "description": "调用知识库服务完成注册、检索、分析和任务查询。", "icon_key": "database_zap", "sort_order": 90},
}


NODE_TYPE_SEEDS: dict[str, dict[str, Any]] = {
    "start": {"display_name": "开始", "category": "流程控制", "description": "将初始输入写入工作流上下文。", "icon_key": "compass", "color": "#087443", "sort_order": 10},
    "llm": {"display_name": "大模型", "category": "智能能力", "description": "调用已配置的大模型对话能力，支持流式输出。", "icon_key": "brain_circuit", "color": "#6941c6", "sort_order": 20},
    "http": {"display_name": "HTTP 请求", "category": "数据接入", "description": "调用外部 HTTP 接口并返回响应数据。", "icon_key": "database_zap", "color": "#c2410c", "sort_order": 30},
    "plugin": {"display_name": "插件", "category": "扩展能力", "description": "运行已经注册的 Python 插件。", "icon_key": "landmark", "color": "#175cd3", "sort_order": 40},
    "template": {"display_name": "模板", "category": "数据处理", "description": "使用工作流数据渲染文本模板。", "icon_key": "file_warning", "color": "#475467", "sort_order": 50},
    "condition": {"display_name": "条件判断", "category": "流程控制", "description": "执行简单条件表达式判断。", "icon_key": "shield_check", "color": "#a16207", "sort_order": 60},
    "select": {"display_name": "结果选择", "category": "流程控制", "description": "从候选列表中选择第一个可用结果。", "icon_key": "compass", "color": "#0369a1", "sort_order": 70},
    "sub_workflow": {"display_name": "子工作流", "category": "流程控制", "description": "调用另一个已注册工作流，用于拆分复杂流程。", "icon_key": "compass", "color": "#2563eb", "sort_order": 75},
    "foreach": {"display_name": "循环批处理", "category": "流程控制", "description": "遍历数组并按项调用子工作流，适合批量处理。", "icon_key": "database_zap", "color": "#0e7490", "sort_order": 76},
    "output": {"display_name": "输出", "category": "流程控制", "description": "规范化最终输出，并支持流式输出片段。", "icon_key": "messages_square", "color": "#15803d", "sort_order": 80},
    "code": {"display_name": "内置代码", "category": "数据处理", "description": "执行内置工具动作，例如 JSON 解析或文件读取。", "icon_key": "brain_circuit", "color": "#9333ea", "sort_order": 90},
    "document_parse": {"display_name": "文档解析", "category": "知识库", "description": "通过文档解析服务处理上传文档。", "icon_key": "file_warning", "color": "#dc2626", "sort_order": 100},
    "batch_document_parse": {"display_name": "批量文档解析", "category": "知识库", "description": "批量执行多个文件的文档解析。", "icon_key": "database_zap", "color": "#4f46e5", "sort_order": 110},
    "file_warning_prepare": {"display_name": "文件预警准备", "category": "知识库", "description": "为文件预警工作流准备存储路径和业务 ID。", "icon_key": "file_warning", "color": "#dc2626", "sort_order": 120},
}


NODE_TYPE_SEEDS["memory"] = {
    "display_name": "Memory",
    "category": "Intelligence",
    "description": "Reads workflow conversation history for multi-turn debugging and chat workflows.",
    "icon_key": "database_zap",
    "color": "#0f766e",
    "sort_order": 25,
}


NODE_TYPE_SCHEMA_SEEDS: dict[str, dict[str, Any]] = {
    "start": {
        "output_schema": {"type": "object", "additionalProperties": True},
    },
    "template": {
        "input_schema": {"type": "object", "additionalProperties": True},
        "config_schema": {"type": "object", "properties": {"template": {"type": "string"}}},
        "output_schema": {"type": "object", "properties": {"text": {"type": "string"}}},
    },
    "llm": {
        "input_schema": {"type": "object", "properties": {"prompt": {"type": "string"}}},
        "config_schema": {
            "type": "object",
            "properties": {
                "profile": {"type": "string"},
                "model": {"type": "string"},
                "system_prompt": {"type": "string"},
                "temperature": {"type": "number"},
                "stream": {"type": "boolean"},
                "memory_enabled": {"type": "boolean"},
                "max_memory_messages": {"type": "number"},
                "memory_roles": {"type": "string"},
                "memory_include_keywords": {"type": "string"},
                "memory_exclude_keywords": {"type": "string"},
                "memory_max_message_chars": {"type": "number"},
            },
        },
        "output_schema": {
            "type": "object",
            "properties": {
                "choices.0.message.content": {"type": "string"},
                "model": {"type": "string"},
                "usage": {"type": "object"},
            },
        },
    },
    "http": {
        "input_schema": {
            "type": "object",
            "properties": {
                "auth_token": {"type": "string"},
                "params": {"type": "object"},
                "json": {"type": "object"},
            },
        },
        "config_schema": {
            "type": "object",
            "properties": {
                "method": {"type": "string"},
                "url": {"type": "string"},
                "timeout": {"type": "number"},
                "body_type": {"type": "string"},
            },
        },
        "output_schema": {
            "type": "object",
            "properties": {
                "status_code": {"type": "number"},
                "body": {"type": "object"},
                "text": {"type": "string"},
                "headers": {"type": "object"},
                "url": {"type": "string"},
            },
        },
    },
    "plugin": {
        "input_schema": {"type": "object", "additionalProperties": True},
        "config_schema": {
            "type": "object",
            "properties": {
                "plugin_name": {"type": "string"},
                "plugin_config": {"type": "object"},
            },
        },
        "output_schema": {"type": "object", "additionalProperties": True},
    },
    "condition": {
        "input_schema": {"type": "object", "properties": {"actual": {}}},
        "config_schema": {
            "type": "object",
            "properties": {
                "operator": {"type": "string"},
                "value": {},
            },
        },
        "output_schema": {
            "type": "object",
            "properties": {
                "actual": {},
                "expected": {},
                "operator": {"type": "string"},
                "matched": {"type": "boolean"},
            },
        },
    },
    "select": {
        "input_schema": {"type": "object", "properties": {"candidates": {"type": "array"}}},
        "config_schema": {"type": "object", "properties": {"default": {}}},
        "output_schema": {"type": "object", "properties": {"result": {}}},
    },
    "sub_workflow": {
        "input_schema": {
            "type": "object",
            "properties": {
                "inputs": {"type": "object"},
                "files": {"type": "array"},
                "meta": {"type": "object"},
            },
        },
        "config_schema": {
            "type": "object",
            "properties": {
                "workflow_id": {"type": "string"},
                "timeout_seconds": {"type": "number"},
            },
        },
        "output_schema": {
            "type": "object",
            "properties": {
                "result": {"type": "object"},
                "outputs": {"type": "object"},
                "status": {"type": "string"},
                "traces": {"type": "array"},
            },
        },
    },
    "foreach": {
        "input_schema": {
            "type": "object",
            "properties": {
                "items": {"type": "array"},
                "base_inputs": {"type": "object"},
            },
        },
        "config_schema": {
            "type": "object",
            "properties": {
                "workflow_id": {"type": "string"},
                "item_key": {"type": "string"},
                "index_key": {"type": "string"},
                "max_iterations": {"type": "number"},
                "continue_on_error": {"type": "boolean"},
            },
        },
        "output_schema": {
            "type": "object",
            "properties": {
                "items": {"type": "array"},
                "count": {"type": "number"},
                "errors": {"type": "array"},
                "truncated": {"type": "boolean"},
            },
        },
    },
    "output": {
        "input_schema": {"type": "object", "properties": {"result": {}}},
        "config_schema": {"type": "object", "properties": {"stream_keys": {"type": "array"}}},
        "output_schema": {"type": "object", "properties": {"result": {"type": "object"}}},
    },
    "code": {
        "input_schema": {"type": "object", "additionalProperties": True},
        "config_schema": {"type": "object", "properties": {"action": {"type": "string"}}},
        "output_schema": {
            "type": "object",
            "properties": {
                "data": {},
                "output": {},
                "result": {},
            },
        },
    },
    "document_parse": {
        "input_schema": {"type": "object", "properties": {"file": {"type": "object"}}},
        "output_schema": {"type": "object", "properties": {"text": {"type": "string"}, "data": {"type": "object"}}},
    },
    "batch_document_parse": {
        "input_schema": {"type": "object", "properties": {"files": {"type": "array"}}},
        "output_schema": {"type": "object", "properties": {"items": {"type": "array"}, "text": {"type": "string"}}},
    },
    "file_warning_prepare": {
        "input_schema": {"type": "object", "properties": {"files": {"type": "array"}}},
        "output_schema": {"type": "object", "properties": {"files": {"type": "array"}, "download_dir": {"type": "string"}}},
    },
}


NODE_TYPE_SCHEMA_SEEDS["memory"] = {
    "input_schema": {"type": "object", "properties": {"conversation": {"type": "object"}}},
    "config_schema": {
        "type": "object",
        "properties": {
            "window_size": {"type": "number"},
            "include_summary": {"type": "boolean"},
            "roles": {"type": "string"},
            "include_keywords": {"type": "string"},
            "exclude_keywords": {"type": "string"},
            "max_message_chars": {"type": "number"},
        },
    },
    "output_schema": {
        "type": "object",
        "properties": {
            "conversation_id": {"type": "string"},
            "summary": {"type": "string"},
            "messages": {"type": "array"},
            "message_count": {"type": "number"},
            "prompt_context": {"type": "string"},
            "last_user_message": {"type": "string"},
            "last_assistant_message": {"type": "string"},
            "filters": {"type": "object"},
        },
    },
}


def initialize_workflow_metadata() -> None:
    init_database()
    with session_scope() as session:
        _sync_icons(session)
        projects = _sync_projects(session)
        seed_default_admin(session)
        _sync_admin_project_access(session, list(projects.values()))
        _sync_workflows(session, projects)
        _sync_plugins(session)
        _sync_node_types(session)


def list_workflow_metadata() -> list[WorkflowApp]:
    with session_scope() as session:
        return list(
            session.execute(
                select(WorkflowApp)
                .options(joinedload(WorkflowApp.project))
                .where(WorkflowApp.enabled.is_(True))
                .order_by(WorkflowApp.sort_order, WorkflowApp.workflow_id)
            )
            .scalars()
            .all()
        )


def list_projects() -> list[Project]:
    with session_scope() as session:
        return list(
            session.execute(select(Project).where(Project.enabled.is_(True)).order_by(Project.sort_order, Project.code))
            .scalars()
            .all()
        )


def list_plugin_metadata() -> list[PluginRegistration]:
    with session_scope() as session:
        return list(
            session.execute(
                select(PluginRegistration)
                .where(PluginRegistration.enabled.is_(True))
                .order_by(PluginRegistration.sort_order, PluginRegistration.key)
            )
            .scalars()
            .all()
        )


def list_node_type_metadata() -> list[NodeTypeRegistration]:
    with session_scope() as session:
        return list(
            session.execute(
                select(NodeTypeRegistration)
                .where(NodeTypeRegistration.enabled.is_(True))
                .order_by(NodeTypeRegistration.sort_order, NodeTypeRegistration.type)
            )
            .scalars()
            .all()
        )


def _sync_icons(session) -> None:
    for key, label, lucide_name, color, background, sort_order in ICON_SEEDS:
        icon = session.get(WorkflowIcon, key)
        values = {"label": label, "lucide_name": lucide_name, "color": color, "background": background, "sort_order": sort_order}
        if icon is None:
            session.add(WorkflowIcon(key=key, **values))
        else:
            for field, value in values.items():
                setattr(icon, field, value)


def _sync_projects(session) -> dict[str, Project]:
    projects: dict[str, Project] = {}
    for seed in PROJECT_SEEDS:
        project = session.execute(select(Project).where(Project.code == seed["code"])).scalar_one_or_none()
        if project is None:
            project = Project(**seed)
            session.add(project)
            session.flush()
        else:
            for field, value in seed.items():
                setattr(project, field, value)
        projects[project.code] = project
    return projects


def _sync_workflows(session, projects: dict[str, Project]) -> None:
    for workflow_id in list_workflows():
        definition = load_workflow(workflow_id)
        seed = WORKFLOW_SEEDS.get(workflow_id)
        project_code = seed.project_code if seed else workflow_id.split("_", 1)[0]
        project = projects.get(project_code) or projects["gaobiao"]
        app = session.execute(select(WorkflowApp).where(WorkflowApp.workflow_id == workflow_id)).scalar_one_or_none()
        values = _workflow_values(workflow_id, definition.name, project.id, seed)
        if app is None:
            session.add(WorkflowApp(**values))
        else:
            # Keep user-managed catalog fields stable after the workflow has been
            # registered. Startup sync should refresh runtime linkage only, not
            # overwrite project/category/name edits made from the UI.
            app.definition_path = values["definition_path"]
            app.enabled = True


def _workflow_values(workflow_id: str, fallback_name: str, project_id: Any, seed: WorkflowSeed | None) -> dict[str, Any]:
    return {
        "workflow_id": workflow_id,
        "project_id": project_id,
        "name": seed.name if seed else fallback_name,
        "description": seed.description if seed else "",
        "category": seed.category if seed else "未分类",
        "icon_key": seed.icon_key if seed else "brain_circuit",
        "icon_color": seed.icon_color if seed else "#9333ea",
        "tags": seed.tags if seed else [],
        "definition_path": get_workflow_relative_path(workflow_id),
        "status": seed.status if seed else "published",
        "version": seed.version if seed else 1,
        "owner": seed.owner if seed else "系统",
        "enabled": True,
        "sort_order": seed.sort_order if seed else 999,
    }


def _sync_plugins(session) -> None:
    runtime_keys = set(list_plugins())
    for plugin_key in runtime_keys:
        seed_key = plugin_key if plugin_key.endswith("_plugin") else f"{plugin_key}_plugin"
        seed = PLUGIN_SEEDS.get(seed_key, {})
        runner = PLUGIN_REGISTRY[plugin_key]
        plugin = session.get(PluginRegistration, plugin_key)
        values = {
            "display_name": seed.get("display_name") or plugin_key,
            "domain": seed.get("domain") or "未分类",
            "project_code": seed.get("project_code"),
            "description": seed.get("description") or "",
            "module_path": runner.__module__,
            "function_name": runner.__name__,
            "input_schema": seed.get("input_schema") or {},
            "output_schema": seed.get("output_schema") or {},
            "icon_key": seed.get("icon_key") or "brain_circuit",
            "enabled": True,
            "available": True,
            "sort_order": seed.get("sort_order") or 999,
        }
        if plugin is None:
            session.add(PluginRegistration(key=plugin_key, **values))
        else:
            for field, value in values.items():
                setattr(plugin, field, value)

    for plugin in session.execute(select(PluginRegistration)).scalars().all():
        if plugin.key not in runtime_keys:
            plugin.available = False


def _sync_node_types(session) -> None:
    runtime_types = set(list_node_types())
    for node_type in runtime_types:
        seed = NODE_TYPE_SEEDS.get(node_type, {})
        schema_seed = NODE_TYPE_SCHEMA_SEEDS.get(node_type, {})
        node = session.get(NodeTypeRegistration, node_type)
        values = {
            "display_name": seed.get("display_name") or node_type,
            "category": seed.get("category") or "未分类",
            "description": seed.get("description") or "",
            "input_schema": seed.get("input_schema") or schema_seed.get("input_schema") or {},
            "config_schema": seed.get("config_schema") or schema_seed.get("config_schema") or {},
            "output_schema": seed.get("output_schema") or schema_seed.get("output_schema") or {},
            "icon_key": seed.get("icon_key") or "brain_circuit",
            "color": seed.get("color") or "#475467",
            "supports_stream": node_type in NODE_STREAM_REGISTRY,
            "enabled": True,
            "available": True,
            "sort_order": seed.get("sort_order") or 999,
        }
        if node is None:
            session.add(NodeTypeRegistration(type=node_type, **values))
        else:
            for field, value in values.items():
                setattr(node, field, value)

    for node in session.execute(select(NodeTypeRegistration)).scalars().all():
        if node.type not in runtime_types:
            node.available = False


def _sync_admin_project_access(session, projects: list[Project]) -> None:
    admin = session.execute(select(UserAccount).where(UserAccount.username == "admin")).scalar_one_or_none()
    if admin is None:
        return
    for project in projects:
        exists = session.execute(
            select(UserProjectAccess).where(UserProjectAccess.user_id == admin.id, UserProjectAccess.project_id == project.id)
        ).scalar_one_or_none()
        if exists is None:
            session.add(UserProjectAccess(user_id=admin.id, project_id=project.id, role="owner"))
