from __future__ import annotations

from typing import Any

from mod.core.models import FileAsset, RunRequest


async def run(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    workflow_id = str(config.get("workflow_id") or node_input.get("workflow_id") or "").strip()
    if not workflow_id:
        raise ValueError("sub_workflow requires workflow_id")

    child_inputs = node_input.get("inputs")
    if not isinstance(child_inputs, dict):
        child_inputs = {
            key: value
            for key, value in node_input.items()
            if key not in {"workflow_id", "inputs", "files", "meta"}
        }

    raw_files = node_input.get("files")
    files = [FileAsset.model_validate(item) for item in raw_files if isinstance(item, dict)] if isinstance(raw_files, list) else []
    meta = node_input.get("meta") if isinstance(node_input.get("meta"), dict) else {}

    from mod.core.engine import WorkflowEngine
    from mod.core.workflow_loader import load_workflow

    definition = load_workflow(workflow_id)
    result = await WorkflowEngine().execute(
        definition,
        RunRequest(inputs=child_inputs, files=files, meta=meta),
    )
    return {
        "workflow_id": workflow_id,
        "status": result.status,
        "outputs": result.outputs,
        "result": result.outputs,
        "traces": [trace.model_dump() for trace in result.traces],
    }
