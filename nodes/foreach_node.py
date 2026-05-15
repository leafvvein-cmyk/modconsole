from __future__ import annotations

from typing import Any

from mod.core.models import FileAsset, RunRequest


async def run(node_input: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    items = node_input.get("items")
    if items is None:
        items = []
    if not isinstance(items, list):
        raise ValueError("foreach requires items list")

    workflow_id = str(config.get("workflow_id") or node_input.get("workflow_id") or "").strip()
    if not workflow_id:
        raise ValueError("foreach requires workflow_id")

    base_inputs = node_input.get("base_inputs")
    if not isinstance(base_inputs, dict):
        base_inputs = {}
    meta = node_input.get("meta") if isinstance(node_input.get("meta"), dict) else {}
    raw_files = node_input.get("files")
    files = [FileAsset.model_validate(item) for item in raw_files if isinstance(item, dict)] if isinstance(raw_files, list) else []

    item_key = str(config.get("item_key") or "item").strip() or "item"
    index_key = str(config.get("index_key") or "index").strip() or "index"
    max_iterations = max(0, int(config.get("max_iterations") or len(items)))
    continue_on_error = bool(config.get("continue_on_error"))

    from mod.core.engine import WorkflowEngine
    from mod.core.workflow_loader import load_workflow

    definition = load_workflow(workflow_id)
    engine = WorkflowEngine()
    results: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    selected_items = items[:max_iterations] if max_iterations else []

    for index, item in enumerate(selected_items):
        child_inputs = dict(base_inputs)
        child_inputs[item_key] = item
        child_inputs[index_key] = index
        try:
            result = await engine.execute(definition, RunRequest(inputs=child_inputs, files=files, meta=meta))
        except Exception as exc:
            if not continue_on_error:
                raise
            error_payload = {
                "index": index,
                "item": item,
                "error": str(exc),
                "error_type": exc.__class__.__name__,
            }
            errors.append(error_payload)
            results.append({"index": index, "item": item, "status": "failed", "error": str(exc)})
            continue

        results.append(
            {
                "index": index,
                "item": item,
                "status": result.status,
                "outputs": result.outputs,
            }
        )

    return {
        "items": results,
        "count": len(results),
        "errors": errors,
        "truncated": len(items) > len(selected_items),
    }
