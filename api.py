from __future__ import annotations

import asyncio
import re
import uuid
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import select

from mod.core.auth import authenticate_user, create_token, require_user, user_payload
from mod.core.config import get_api_keys, get_llm_settings, update_llm_settings
from mod.core.database import Project, WorkflowApp, WorkflowConversation, WorkflowIcon, WorkflowVersion, session_scope
from mod.core.engine import WorkflowEngine
from mod.core.memory import finalize_conversation_memory, load_conversation_payload, prepare_conversation_memory
from mod.core.models import WorkflowDefinition
from mod.core.normalizer import normalize_run_request
from mod.core.utils import encode_sse
from mod.core.workflow_compiler import compile_workflow
from mod.core.workflow_loader import create_workflow, delete_workflow, get_workflow_relative_path, list_workflows, load_workflow, save_workflow
from mod.core.workflow_metadata import list_node_type_metadata, list_plugin_metadata, list_projects, list_workflow_metadata


router = APIRouter()
engine = WorkflowEngine()
STREAM_HEARTBEAT_SECONDS = 5.0
UNASSIGNED_PROJECT_CODE = "unassigned"


def _extract_bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer":
        return None
    return token.strip() or None


async def require_auth(
    authorization: str | None = Header(default=None),
    x_api_key: str | None = Header(default=None),
) -> None:
    allowed_keys = get_api_keys()
    if allowed_keys:
        candidates = [_extract_bearer_token(authorization), x_api_key.strip() if x_api_key else None]
        if any(token in allowed_keys for token in candidates if token):
            return
    await require_user(authorization)


@router.get("/")
async def root() -> dict[str, Any]:
    return {
        "service": "mod-workflow-api",
        "endpoints": ["/v1/apps", "/v1/projects", "/v1/nodes", "/v1/plugins", "/v1/apps/{app_id}/run"],
    }


@router.post("/v1/auth/login")
async def login(request: Request) -> dict[str, Any]:
    payload = await request.json()
    username = str(payload.get("username") or "").strip()
    password = str(payload.get("password") or "")
    user = authenticate_user(username, password)
    if user is None:
        raise HTTPException(status_code=401, detail={"message": "用户名或密码错误"})
    return {"token": create_token(user), "user": user_payload(user)}


@router.get("/v1/auth/me")
async def current_user(user=Depends(require_user)) -> dict[str, Any]:
    return {"user": user_payload(user)}


@router.get("/v1/settings/llm", dependencies=[Depends(require_auth)])
async def get_llm_runtime_settings() -> dict[str, Any]:
    return {"item": get_llm_settings()}


@router.put("/v1/settings/llm", dependencies=[Depends(require_auth)])
async def update_llm_runtime_settings(request: Request) -> dict[str, Any]:
    payload = await request.json()
    if not isinstance(payload, dict):
        raise HTTPException(status_code=422, detail={"message": "配置必须是对象"})
    return {"item": update_llm_settings(payload)}


@router.get("/v1/apps", dependencies=[Depends(require_auth)])
async def list_apps() -> dict[str, Any]:
    metadata_by_id = {item.workflow_id: item for item in list_workflow_metadata()}
    items = []
    for workflow_id in metadata_by_id.keys() or list_workflows():
        metadata = metadata_by_id.get(workflow_id)
        definition = load_workflow(workflow_id)
        items.append(
            {
                "app_id": definition.id,
                "name": metadata.name if metadata else definition.name,
                "node_count": len(definition.nodes),
                "description": metadata.description if metadata else "",
                "category": metadata.category if metadata else "未分类",
                "icon_key": metadata.icon_key if metadata else "brain_circuit",
                "icon_color": metadata.icon_color if metadata else "#9333ea",
                "tags": metadata.tags if metadata else [],
                "status": metadata.status if metadata else "published",
                "version": metadata.version if metadata else 1,
                "owner": metadata.owner if metadata else "系统",
                "updated_at": metadata.updated_at.isoformat() if metadata and metadata.updated_at else None,
                "definition_path": metadata.definition_path if metadata else "",
                "project": _public_project_payload(metadata.project) if metadata else None,
            }
        )
    return {"items": items}


@router.post("/v1/apps", dependencies=[Depends(require_auth)])
async def create_app(request: Request) -> dict[str, Any]:
    payload = await request.json()
    name = str(payload.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=422, detail={"message": "工作流名称不能为空"})

    description = str(payload.get("description") or "").strip()
    category = str(payload.get("category") or "").strip() or "未分类"
    workflow_id = _normalize_workflow_id(str(payload.get("workflow_id") or payload.get("id") or "").strip(), name)
    input_fields = _workflow_input_fields(payload.get("inputs"))
    definition = _initial_workflow_definition(workflow_id, name, input_fields)

    with session_scope() as session:
        project = _resolve_optional_project(session, payload.get("project_id"))
        icon = _resolve_icon(session, payload.get("icon_key"))
        _remove_disabled_workflow_metadata(session, workflow_id)
        exists = session.execute(select(WorkflowApp).where(WorkflowApp.workflow_id == workflow_id)).scalar_one_or_none()
        if exists is not None:
            raise HTTPException(status_code=409, detail={"message": "工作流标识已存在", "workflow_id": workflow_id})

        try:
            create_workflow(workflow_id, definition, project.code)
        except FileExistsError as exc:
            raise HTTPException(status_code=409, detail={"message": str(exc), "workflow_id": workflow_id}) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail={"message": str(exc), "workflow_id": workflow_id}) from exc

        app = WorkflowApp(
            workflow_id=workflow_id,
            project_id=project.id,
            name=name,
            description=description,
            category=category,
            icon_key=icon.key,
            icon_color=icon.color,
            tags=[],
            definition_path=get_workflow_relative_path(workflow_id),
            status="draft",
            version=1,
            owner="系统",
            enabled=True,
            sort_order=999,
        )
        session.add(app)
        session.flush()
        return {
            "item": {
                "app_id": workflow_id,
                "name": name,
                "node_count": len(definition.nodes),
                "description": description,
                "category": category,
                "icon_key": app.icon_key,
                "icon_color": app.icon_color,
                "tags": app.tags,
                "status": app.status,
                "version": app.version,
                "owner": app.owner,
                "updated_at": app.updated_at.isoformat() if app.updated_at else None,
                "definition_path": app.definition_path,
                "project": _public_project_payload(project),
            },
            "workflow": definition.model_dump(),
        }


@router.post("/v1/apps/import", dependencies=[Depends(require_auth)])
async def import_app(request: Request) -> dict[str, Any]:
    payload = await request.json()
    raw_workflow = payload.get("workflow")
    if not isinstance(raw_workflow, dict):
        raise HTTPException(status_code=422, detail={"message": "导入 JSON 必须是工作流对象"})

    try:
        definition = compile_workflow(WorkflowDefinition.model_validate(raw_workflow))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail={"message": "工作流 JSON 结构不正确"}) from exc
    _validate_workflow_definition(definition)

    name = str(payload.get("name") or definition.name or definition.id).strip()
    workflow_id = _normalize_workflow_id(str(payload.get("workflow_id") or definition.id or "").strip(), name)

    with session_scope() as session:
        workflow_id = _unique_workflow_id(session, workflow_id)
        _remove_disabled_workflow_metadata(session, workflow_id)
        project = _resolve_optional_project(session, payload.get("project_id"))
        icon = _resolve_icon(session, payload.get("icon_key"))
        definition = definition.model_copy(update={"id": workflow_id, "name": name})

        try:
            create_workflow(workflow_id, definition, project.code)
        except FileExistsError as exc:
            raise HTTPException(status_code=409, detail={"message": str(exc), "workflow_id": workflow_id}) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail={"message": str(exc), "workflow_id": workflow_id}) from exc

        app = WorkflowApp(
            workflow_id=workflow_id,
            project_id=project.id,
            name=name,
            description=str(payload.get("description") or "").strip(),
            category="未分类",
            icon_key=icon.key,
            icon_color=icon.color,
            tags=[],
            definition_path=get_workflow_relative_path(workflow_id),
            status="draft",
            version=1,
            owner="系统",
            enabled=True,
            sort_order=999,
        )
        session.add(app)
        session.flush()
        return {"item": _workflow_app_payload(app, definition, project), "workflow": definition.model_dump()}


@router.post("/v1/apps/{app_id}/copy", dependencies=[Depends(require_auth)])
async def copy_app(app_id: str) -> dict[str, Any]:
    try:
        source_definition = load_workflow(app_id)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail={"message": str(exc), "app_id": app_id}) from exc

    with session_scope() as session:
        source = session.execute(select(WorkflowApp).where(WorkflowApp.workflow_id == app_id)).scalar_one_or_none()
        project = source.project if source is not None else _ensure_unassigned_project(session)
        copy_name = f"{source.name if source else source_definition.name} 副本"
        workflow_id = _unique_workflow_id(session, _normalize_workflow_id("", copy_name))
        _remove_disabled_workflow_metadata(session, workflow_id)
        definition = source_definition.model_copy(update={"id": workflow_id, "name": copy_name})

        try:
            create_workflow(workflow_id, definition, project.code)
        except (FileExistsError, ValueError) as exc:
            raise HTTPException(status_code=422, detail={"message": str(exc), "workflow_id": workflow_id}) from exc

        app = WorkflowApp(
            workflow_id=workflow_id,
            project_id=project.id,
            name=copy_name,
            description=source.description if source else "",
            category=source.category if source else "未分类",
            icon_key=source.icon_key if source else "brain_circuit",
            icon_color=source.icon_color if source else "#9333ea",
            tags=[],
            definition_path=get_workflow_relative_path(workflow_id),
            status="draft",
            version=1,
            owner="系统",
            enabled=True,
            sort_order=999,
        )
        session.add(app)
        session.flush()
        return {"item": _workflow_app_payload(app, definition, project), "workflow": definition.model_dump()}


@router.delete("/v1/apps/{app_id}", dependencies=[Depends(require_auth)])
async def delete_app(app_id: str) -> dict[str, Any]:
    with session_scope() as session:
        app = session.execute(select(WorkflowApp).where(WorkflowApp.workflow_id == app_id)).scalar_one_or_none()
        if app is None:
            raise HTTPException(status_code=404, detail={"message": "工作流不存在", "app_id": app_id})
        try:
            delete_workflow(app_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail={"message": str(exc), "app_id": app_id}) from exc
        _delete_workflow_metadata(session, app_id)
        session.flush()
        return {"item": {"app_id": app_id, "deleted": True}}


@router.patch("/v1/apps/{app_id}/metadata", dependencies=[Depends(require_auth)])
async def update_app_metadata(app_id: str, request: Request) -> dict[str, Any]:
    payload = await request.json()
    with session_scope() as session:
        app = session.execute(select(WorkflowApp).where(WorkflowApp.workflow_id == app_id)).scalar_one_or_none()
        if app is None:
            raise HTTPException(status_code=404, detail={"message": "工作流不存在", "app_id": app_id})

        if "project_id" in payload:
            project = _resolve_optional_project(session, payload.get("project_id"))
            app.project_id = project.id

        if "category" in payload:
            category = str(payload.get("category") or "").strip()
            app.category = category or "未分类"

        if "name" in payload:
            name = str(payload.get("name") or "").strip()
            if name:
                app.name = name

        if "status" in payload:
            status = str(payload.get("status") or "").strip()
            if status:
                app.status = status

        session.flush()
        session.refresh(app)
        return {"item": {"app_id": app.workflow_id, "project_id": str(app.project_id), "category": app.category, "name": app.name}}


@router.get("/v1/apps/{app_id}", dependencies=[Depends(require_auth)])
async def get_app(app_id: str) -> dict[str, Any]:
    try:
        definition = load_workflow(app_id)
        return definition.model_dump()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail={"message": str(exc), "app_id": app_id}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail={"message": str(exc), "app_id": app_id}) from exc


@router.put("/v1/apps/{app_id}", dependencies=[Depends(require_auth)])
async def save_app(app_id: str, request: Request) -> dict[str, Any]:
    payload = await request.json()
    try:
        definition = compile_workflow(WorkflowDefinition.model_validate(payload))
        _validate_workflow_definition(definition)
        path = save_workflow(app_id, definition)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail={"message": str(exc), "app_id": app_id}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail={"message": str(exc), "app_id": app_id}) from exc

    with session_scope() as session:
        app = session.execute(select(WorkflowApp).where(WorkflowApp.workflow_id == app_id)).scalar_one_or_none()
        if app is not None:
            app.name = definition.name
            app.definition_path = get_workflow_relative_path(app_id)
            session.flush()

    return {"item": definition.model_dump()}


@router.post("/v1/workflows/validate", dependencies=[Depends(require_auth)])
async def validate_workflow(request: Request) -> dict[str, Any]:
    payload = await request.json()
    try:
        definition = compile_workflow(WorkflowDefinition.model_validate(payload))
        _validate_workflow_definition(definition)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail={"message": str(exc)}) from exc

    return {
        "valid": True,
        "node_count": len(definition.nodes),
        "edge_count": len(definition.edges),
        "item": definition.model_dump(),
    }


@router.get("/v1/projects", dependencies=[Depends(require_auth)])
async def list_project_items() -> dict[str, Any]:
    return {"items": [_project_payload(project) for project in list_projects() if project.code != UNASSIGNED_PROJECT_CODE]}


@router.post("/v1/projects", dependencies=[Depends(require_auth)])
async def create_project(request: Request) -> dict[str, Any]:
    payload = await request.json()
    name = str(payload.get("name") or "").strip()
    if not name:
        raise HTTPException(status_code=422, detail={"message": "项目名称不能为空"})

    code = str(payload.get("code") or "").strip() or _slugify_project_code(name)
    color = str(payload.get("color") or "#2563eb").strip() or "#2563eb"
    description = str(payload.get("description") or "").strip()

    with session_scope() as session:
        exists = session.execute(select(Project).where(Project.code == code)).scalar_one_or_none()
        if exists is not None and exists.enabled:
            raise HTTPException(status_code=409, detail={"message": "项目编码已存在", "code": code})
        if exists is None:
            project = Project(
                code=code,
                name=name,
                description=description,
                icon_key="landmark",
                color=color,
                sort_order=999,
                enabled=True,
            )
            session.add(project)
        else:
            project = exists
            project.name = name
            project.description = description
            project.color = color
            project.enabled = True
        session.flush()
        return {"item": _project_payload(project)}


@router.delete("/v1/projects/{project_id}", dependencies=[Depends(require_auth)])
async def delete_project(project_id: str) -> dict[str, Any]:
    with session_scope() as session:
        project = session.get(Project, _parse_uuid(project_id))
        if project is None or project.code == UNASSIGNED_PROJECT_CODE:
            raise HTTPException(status_code=404, detail={"message": "项目不存在"})

        unassigned = _ensure_unassigned_project(session)
        workflows = session.execute(select(WorkflowApp).where(WorkflowApp.project_id == project.id)).scalars().all()
        for app in workflows:
            app.project_id = unassigned.id
            app.icon_color = app.icon_color or "#2563eb"
        project.enabled = False
        session.flush()
        return {"item": {"id": project_id, "deleted": True, "reassigned_workflows": len(workflows)}}


@router.get("/v1/nodes", dependencies=[Depends(require_auth)])
async def list_nodes() -> dict[str, Any]:
    return {
        "items": [
            {
                "type": node.type,
                "display_name": node.display_name,
                "category": node.category,
                "description": node.description,
                "input_schema": node.input_schema,
                "config_schema": node.config_schema,
                "output_schema": node.output_schema,
                "icon_key": node.icon_key,
                "color": node.color,
                "supports_stream": node.supports_stream,
                "available": node.available,
            }
            for node in list_node_type_metadata()
        ]
    }


@router.get("/v1/plugins", dependencies=[Depends(require_auth)])
async def list_registered_plugins() -> dict[str, Any]:
    return {
        "items": [
            {
                "key": plugin.key,
                "display_name": plugin.display_name,
                "domain": plugin.domain,
                "project_code": plugin.project_code,
                "description": plugin.description,
                "module_path": plugin.module_path,
                "function_name": plugin.function_name,
                "icon_key": plugin.icon_key,
                "available": plugin.available,
            }
            for plugin in list_plugin_metadata()
        ]
    }


@router.post("/v1/apps/{app_id}/run", dependencies=[Depends(require_auth)])
async def run_app(app_id: str, request: Request) -> JSONResponse:
    run_request, response_mode = await normalize_run_request(request)
    if response_mode == "streaming":
        return await _stream_response(app_id, run_request)
    result = await _execute_workflow(app_id, run_request)
    return JSONResponse(content=result["outputs"])


@router.post("/v1/apps/{app_id}/debug", dependencies=[Depends(require_auth)])
async def debug_app(app_id: str, request: Request) -> JSONResponse:
    run_request, _ = await normalize_run_request(request)
    result = await _execute_workflow(app_id, run_request, memory_default_enabled=True)
    return JSONResponse(content=result)


@router.post("/v1/apps/{app_id}/debug/stream", dependencies=[Depends(require_auth)])
async def debug_stream_app(app_id: str, request: Request) -> StreamingResponse:
    run_request, _ = await normalize_run_request(request)
    return await _stream_response(app_id, run_request, force_stream_mode="trace", memory_default_enabled=True)


@router.get("/v1/apps/{app_id}/conversations/{conversation_id}", dependencies=[Depends(require_auth)])
async def get_workflow_conversation(app_id: str, conversation_id: str, limit: int = 30) -> dict[str, Any]:
    with session_scope() as session:
        payload = load_conversation_payload(session, app_id, conversation_id, max(1, min(100, limit)))
    if payload is None:
        raise HTTPException(status_code=404, detail={"message": "conversation not found", "app_id": app_id})
    return {"item": payload}


@router.post("/v1/apps/{app_id}/stream", dependencies=[Depends(require_auth)])
async def stream_app(app_id: str, request: Request) -> StreamingResponse:
    run_request, _ = await normalize_run_request(request)
    return await _stream_response(app_id, run_request)


async def _stream_response(app_id: str, run_request, force_stream_mode: str | None = None, memory_default_enabled: bool = False) -> StreamingResponse:
    async def event_generator() -> AsyncIterator[str]:
        run_id = str(run_request.meta.get("_run_id") or uuid.uuid4())
        run_request.meta["_run_id"] = run_id
        try:
            definition = load_workflow(app_id)
            with session_scope() as session:
                memory_payload = prepare_conversation_memory(session, app_id, run_request.inputs, run_request.meta, default_enabled=memory_default_enabled)
            stream_mode = force_stream_mode or _resolve_stream_mode(definition.stream, run_request.meta)
            if stream_mode != "output_only":
                yield encode_sse("run.started", {"run_id": run_id, "app_id": app_id, "status": "running", **_memory_event_fields(memory_payload)})
            async for item in _with_heartbeat(engine.execute_stream(definition, run_request)):
                if not _should_emit_stream_event(stream_mode, item["event"]):
                    continue
                if item["event"] == "run.completed":
                    with session_scope() as session:
                        memory_payload = finalize_conversation_memory(
                            session,
                            app_id,
                            run_request.inputs,
                            run_request.meta,
                            item["data"].get("outputs") if isinstance(item["data"].get("outputs"), dict) else {},
                            item["data"].get("traces") if isinstance(item["data"].get("traces"), list) else [],
                            default_enabled=memory_default_enabled,
                        )
                    item["data"].update(_memory_event_fields(memory_payload))
                yield encode_sse(item["event"], item["data"])
                await asyncio.sleep(0)
        except FileNotFoundError as exc:
            yield encode_sse("run.failed", {"run_id": run_id, "message": str(exc), "app_id": app_id, "status": "failed"})
        except ValueError as exc:
            yield encode_sse("run.failed", {"run_id": run_id, "message": str(exc), "app_id": app_id, "status": "failed"})
        except Exception as exc:
            yield encode_sse(
                "run.failed",
                {
                    "run_id": run_id,
                    "message": str(exc),
                    "error_type": exc.__class__.__name__,
                    "app_id": app_id,
                    "status": "failed",
                },
            )

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


async def _with_heartbeat(items: AsyncIterator[dict[str, Any]]) -> AsyncIterator[dict[str, Any]]:
    pending = asyncio.create_task(anext(items))
    try:
        while True:
            done, _ = await asyncio.wait({pending}, timeout=STREAM_HEARTBEAT_SECONDS)
            if not done:
                yield {"event": "ping", "data": {"status": "running"}}
                continue
            try:
                item = pending.result()
            except StopAsyncIteration:
                break
            yield item
            pending = asyncio.create_task(anext(items))
    finally:
        if not pending.done():
            pending.cancel()


def _resolve_stream_mode(stream_config: dict[str, Any], meta: dict[str, Any]) -> str:
    requested = meta.get("stream_mode") or stream_config.get("mode") or "output_delta"
    mode = str(requested).strip().lower()
    if mode in {"output", "outputs", "output_only", "outputs_only", "final"}:
        return "output_only"
    if mode in {"output_delta", "delta", "answer", "frontend"}:
        return "output_delta"
    return "trace"


def _should_emit_stream_event(stream_mode: str, event_name: str) -> bool:
    if stream_mode == "output_only":
        return event_name in {"ping", "output.delta", "run.completed"}
    if stream_mode == "output_delta":
        return event_name in {"run.started", "ping", "output.thinking", "output.delta", "run.completed", "run.failed"}
    return True


async def _execute_workflow(app_id: str, run_request, memory_default_enabled: bool = False) -> dict[str, Any]:
    try:
        definition = load_workflow(app_id)
        with session_scope() as session:
            memory_payload = prepare_conversation_memory(session, app_id, run_request.inputs, run_request.meta, default_enabled=memory_default_enabled)
        result = await engine.execute(definition, run_request)
        result_payload = result.model_dump()
        with session_scope() as session:
            memory_payload = finalize_conversation_memory(
                session,
                app_id,
                run_request.inputs,
                run_request.meta,
                result_payload.get("outputs") if isinstance(result_payload.get("outputs"), dict) else {},
                result_payload.get("traces") if isinstance(result_payload.get("traces"), list) else [],
                default_enabled=memory_default_enabled,
            )
        if memory_payload:
            result_payload["conversation_id"] = memory_payload.get("conversation_id")
            result_payload["conversation"] = memory_payload
        return result_payload
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail={"message": str(exc), "app_id": app_id}) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail={"message": str(exc), "app_id": app_id}) from exc


def _memory_event_fields(memory_payload: dict[str, Any]) -> dict[str, Any]:
    if not memory_payload:
        return {}
    return {
        "conversation_id": memory_payload.get("conversation_id"),
        "conversation": {
            "conversation_id": memory_payload.get("conversation_id"),
            "message_count": memory_payload.get("message_count", 0),
            "title": memory_payload.get("title", ""),
        },
    }


def _resolve_optional_project(session, project_id: Any) -> Project:
    if project_id:
        project = session.get(Project, _parse_uuid(project_id))
        if project is None:
            raise HTTPException(status_code=404, detail={"message": "项目不存在"})
        return project

    return _ensure_unassigned_project(session)


def _ensure_unassigned_project(session) -> Project:
    project = session.execute(select(Project).where(Project.code == UNASSIGNED_PROJECT_CODE)).scalar_one_or_none()
    if project is not None:
        return project

    project = Project(
        code=UNASSIGNED_PROJECT_CODE,
        name="未归属项目",
        description="未选择项目时使用的系统归属。",
        icon_key="landmark",
        color="#2563eb",
        sort_order=9999,
        enabled=False,
    )
    session.add(project)
    session.flush()
    return project


def _resolve_icon(session, icon_key: Any) -> WorkflowIcon:
    key = str(icon_key or "brain_circuit").strip() or "brain_circuit"
    icon = session.get(WorkflowIcon, key)
    if icon is None:
        icon = session.get(WorkflowIcon, "brain_circuit")
    if icon is None:
        raise HTTPException(status_code=422, detail={"message": "图标数据未初始化"})
    return icon


def _parse_uuid(value: Any) -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=422, detail={"message": "项目 ID 格式不正确"}) from exc


def _normalize_workflow_id(raw_id: str, name: str) -> str:
    base = re.sub(r"[^a-zA-Z0-9_-]+", "_", raw_id or name).strip("_").lower()
    if not base:
        base = f"workflow_{datetime.now().strftime('%Y%m%d%H%M%S')}"
    if base[0].isdigit():
        base = f"workflow_{base}"
    return base[:120]


def _unique_workflow_id(session, base_id: str) -> str:
    base = base_id[:100] or f"workflow_{datetime.now().strftime('%Y%m%d%H%M%S')}"
    existing = set(list_workflows())
    existing.update(row[0] for row in session.execute(select(WorkflowApp.workflow_id).where(WorkflowApp.enabled.is_(True))).all())
    if base not in existing:
        return base
    index = 2
    while True:
        candidate = f"{base}_{index}"
        if candidate not in existing:
            return candidate
        index += 1


def _delete_workflow_metadata(session, workflow_id: str) -> None:
    conversations = session.execute(select(WorkflowConversation).where(WorkflowConversation.workflow_id == workflow_id)).scalars().all()
    for conversation in conversations:
        session.delete(conversation)
    versions = session.execute(select(WorkflowVersion).where(WorkflowVersion.workflow_id == workflow_id)).scalars().all()
    for version in versions:
        session.delete(version)
    app = session.execute(select(WorkflowApp).where(WorkflowApp.workflow_id == workflow_id)).scalar_one_or_none()
    if app is not None:
        session.delete(app)


def _remove_disabled_workflow_metadata(session, workflow_id: str) -> None:
    app = session.execute(select(WorkflowApp).where(WorkflowApp.workflow_id == workflow_id)).scalar_one_or_none()
    if app is None:
        return
    if app.enabled:
        raise HTTPException(status_code=409, detail={"message": "工作流标识已存在", "workflow_id": workflow_id})
    _delete_workflow_metadata(session, workflow_id)
    session.flush()


def _workflow_app_payload(app: WorkflowApp, definition: WorkflowDefinition, project: Project) -> dict[str, Any]:
    return {
        "app_id": definition.id,
        "name": app.name,
        "node_count": len(definition.nodes),
        "description": app.description or "",
        "category": app.category or "未分类",
        "icon_key": app.icon_key,
        "icon_color": app.icon_color,
        "tags": app.tags,
        "status": app.status,
        "version": app.version,
        "owner": app.owner,
        "updated_at": app.updated_at.isoformat() if app.updated_at else None,
        "definition_path": app.definition_path,
        "project": _public_project_payload(project),
    }


def _validate_workflow_definition(definition: WorkflowDefinition) -> None:
    try:
        definition = compile_workflow(definition)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail={"message": str(exc)}) from exc
    allowed_types = {item.type for item in list_node_type_metadata()}
    allowed_plugins = {item.key for item in list_plugin_metadata()}
    node_ids: set[str] = set()
    start_nodes = [node for node in definition.nodes if node.type == "start"]
    if len(start_nodes) != 1:
        raise HTTPException(status_code=422, detail={"message": "工作流必须且只能包含一个开始节点"})
    for node in definition.nodes:
        if node.id in node_ids:
            raise HTTPException(status_code=422, detail={"message": f"节点 ID 重复：{node.id}"})
        node_ids.add(node.id)
        if node.type not in allowed_types:
            raise HTTPException(status_code=422, detail={"message": f"不支持的节点类型：{node.type}"})
        if node.type == "plugin":
            plugin_name = str(node.config.get("plugin_name") or node.config.get("name") or "").strip()
            if not plugin_name:
                raise HTTPException(status_code=422, detail={"message": f"插件节点 {node.id} 缺少 plugin_name"})
            if plugin_name not in allowed_plugins:
                raise HTTPException(status_code=422, detail={"message": f"插件节点 {node.id} 使用了未注册插件：{plugin_name}"})
    for node in definition.nodes:
        missing = [node_id for node_id in node.depends_on if node_id not in node_ids]
        if missing:
            raise HTTPException(status_code=422, detail={"message": f"节点 {node.id} 存在无效前置节点"})


def _workflow_input_fields(raw_inputs: Any) -> list[dict[str, Any]]:
    items = raw_inputs if isinstance(raw_inputs, list) else []
    fields: list[dict[str, Any]] = []
    seen: set[str] = set()

    for item in items:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        if not name or "." in name or name in seen:
            continue
        field_type = str(item.get("type") or "string").strip()
        if field_type not in {"string", "number", "boolean", "object", "array"}:
            field_type = "string"
        fields.append(
            {
                "name": name,
                "type": field_type,
                "description": str(item.get("description") or "").strip(),
                "required": bool(item.get("required", True)),
            }
        )
        seen.add(name)

    return fields


def _initial_workflow_definition(workflow_id: str, name: str, input_fields: list[dict[str, Any]]) -> WorkflowDefinition:
    properties: dict[str, Any] = {}
    required: list[str] = []
    start_inputs: dict[str, Any] = {}
    output_result: dict[str, Any] = {}
    workflow_output: dict[str, Any] = {}

    for field in input_fields:
        field_name = str(field["name"])
        schema: dict[str, Any] = {"type": field["type"]}
        if field.get("description"):
            schema["description"] = field["description"]
        properties[field_name] = schema
        start_inputs[field_name] = f"inputs.{field_name}"
        output_result[field_name] = f"nodes.start.{field_name}"
        workflow_output[field_name] = f"nodes.final_output.result.{field_name}"
        if field.get("required"):
            required.append(field_name)

    return WorkflowDefinition(
        id=workflow_id,
        name=name,
        input_schema={"required": required, "properties": properties},
        nodes=[
            {
                "id": "start",
                "type": "start",
                "name": "开始",
                "depends_on": [],
                "inputs": start_inputs,
                "config": {},
            },
            {
                "id": "final_output",
                "type": "output",
                "name": "输出",
                "depends_on": ["start"],
                "inputs": {"result": output_result},
                "config": {},
            },
        ],
        edges=[
            {
                "id": "start->final_output",
                "source": "start",
                "target": "final_output",
            }
        ],
        output=workflow_output,
        stream={"mode": "output_only"},
    )


def _parse_tags(raw_tags: Any) -> list[str]:
    if isinstance(raw_tags, list):
        values = raw_tags
    else:
        values = str(raw_tags or "").replace("，", ",").split(",")
    return [str(item).strip() for item in values if str(item).strip()][:8]


def _project_payload(project: Project) -> dict[str, Any]:
    return {
        "id": str(project.id),
        "code": project.code,
        "name": project.name,
        "description": project.description,
        "icon_key": project.icon_key,
        "color": project.color,
    }


def _public_project_payload(project: Project | None) -> dict[str, Any] | None:
    if project is None or project.code == UNASSIGNED_PROJECT_CODE:
        return None
    return _project_payload(project)


def _slugify_project_code(name: str) -> str:
    ascii_code = re.sub(r"[^a-zA-Z0-9]+", "_", name).strip("_").lower()
    return ascii_code or f"project_{abs(hash(name)) % 100000}"
