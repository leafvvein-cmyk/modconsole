from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from mod.core.models import WorkflowDefinition
from mod.core.workflow_compiler import compile_workflow


BASE_DIR = Path(__file__).resolve().parent.parent
WORKFLOWS_DIR = BASE_DIR / "workflows"


def _read_json(path: Path) -> str:
    return path.read_text(encoding="utf-8").lstrip("\ufeff")


def load_workflow(workflow_id: str) -> WorkflowDefinition:
    file_path = _find_workflow_file(workflow_id)
    return compile_workflow(WorkflowDefinition.model_validate_json(_read_json(file_path)))


def list_workflows() -> list[str]:
    items: list[str] = []
    for path in _iter_workflow_files():
        definition = WorkflowDefinition.model_validate_json(_read_json(path))
        items.append(definition.id)
    return sorted(items)


def get_workflow_relative_path(workflow_id: str) -> str:
    return str(_find_workflow_file(workflow_id).relative_to(WORKFLOWS_DIR)).replace("\\", "/")


def save_workflow(workflow_id: str, definition: WorkflowDefinition) -> Path:
    definition = compile_workflow(definition)
    if definition.id != workflow_id:
        raise ValueError(f"workflow id mismatch: {definition.id} != {workflow_id}")

    file_path = _find_workflow_file(workflow_id)
    backup_path = BASE_DIR / ".backup" / "workflows" / file_path.relative_to(WORKFLOWS_DIR)
    backup_path = backup_path.with_suffix(f".{datetime.now().strftime('%Y%m%d%H%M%S')}.json")
    backup_path.parent.mkdir(parents=True, exist_ok=True)
    backup_path.write_text(_read_json(file_path), encoding="utf-8")

    file_path.write_text(
        json.dumps(_workflow_to_json_dict(definition), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return file_path


def create_workflow(workflow_id: str, definition: WorkflowDefinition, project_code: str) -> Path:
    definition = compile_workflow(definition)
    if definition.id != workflow_id:
        raise ValueError(f"workflow id mismatch: {definition.id} != {workflow_id}")
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", workflow_id):
        raise ValueError("workflow id can only contain letters, numbers, underscores and hyphens")

    try:
        _find_workflow_file(workflow_id)
    except FileNotFoundError:
        pass
    else:
        raise FileExistsError(f"workflow already exists: {workflow_id}")

    safe_project_code = re.sub(r"[^a-zA-Z0-9_-]+", "_", project_code).strip("_").lower() or "default"
    file_path = WORKFLOWS_DIR / safe_project_code / f"{workflow_id}.json"
    if file_path.exists():
        raise FileExistsError(f"workflow file already exists: {file_path.name}")

    file_path.parent.mkdir(parents=True, exist_ok=True)
    file_path.write_text(
        json.dumps(_workflow_to_json_dict(definition), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return file_path


def delete_workflow(workflow_id: str) -> Path:
    file_path = _find_workflow_file(workflow_id)
    file_path.unlink()
    return file_path


def _workflow_to_json_dict(definition: WorkflowDefinition) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "id": definition.id,
        "name": definition.name,
        "input_schema": definition.input_schema,
        "nodes": [],
        "edges": [],
        "output": definition.output,
    }
    for node in definition.nodes:
        node_payload: dict[str, Any] = {
            "id": node.id,
            "type": node.type,
            "name": node.name,
            "depends_on": node.depends_on,
        }
        if node.run_if is not None:
            node_payload["run_if"] = node.run_if
        if node.retry is not None:
            node_payload["retry"] = node.retry
        if node.on_error is not None:
            node_payload["on_error"] = node.on_error
        if node.timeout_seconds is not None:
            node_payload["timeout_seconds"] = node.timeout_seconds
        node_payload["inputs"] = node.inputs
        node_payload["config"] = node.config
        payload["nodes"].append(node_payload)
    for edge in definition.edges:
        edge_payload: dict[str, Any] = {
            "id": edge.id,
            "source": edge.source,
            "target": edge.target,
        }
        if edge.source_handle:
            edge_payload["source_handle"] = edge.source_handle
        if edge.target_handle:
            edge_payload["target_handle"] = edge.target_handle
        if edge.condition is not None:
            edge_payload["condition"] = edge.condition
        if edge.label:
            edge_payload["label"] = edge.label
        if edge.data:
            edge_payload["data"] = edge.data
        payload["edges"].append(edge_payload)
    if definition.variables:
        payload["variables"] = definition.variables
    if definition.viewport:
        payload["viewport"] = definition.viewport
    if definition.stream:
        payload["stream"] = definition.stream
    return payload


def _find_workflow_file(workflow_id: str) -> Path:
    matched: list[Path] = []
    for path in _iter_workflow_files():
        if path.stem == workflow_id:
            matched.append(path)
            continue

        definition = WorkflowDefinition.model_validate_json(_read_json(path))
        if definition.id == workflow_id:
            matched.append(path)

    if not matched:
        raise FileNotFoundError(f"workflow not found: {workflow_id}")
    if len(matched) > 1:
        paths = ", ".join(str(path.relative_to(WORKFLOWS_DIR)) for path in matched)
        raise ValueError(f"duplicate workflow id: {workflow_id} ({paths})")
    return matched[0]


def _iter_workflow_files() -> list[Path]:
    return sorted(
        path
        for path in WORKFLOWS_DIR.rglob("*.json")
        if path.name != "index.json"
    )
