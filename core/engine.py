from __future__ import annotations

import asyncio
from time import perf_counter
from collections import defaultdict, deque
from collections.abc import AsyncIterator
from typing import Any

from mod.core.models import EdgeDefinition, NodeDefinition, NodeTrace, RunRequest, RunResult, WorkflowContext, WorkflowDefinition
from mod.core.utils import resolve_value
from mod.core.workflow_compiler import compile_workflow
from mod.registries.node_registry import get_node_runner, get_node_streamer


class WorkflowEngine:
    async def execute(self, definition: WorkflowDefinition, request: RunRequest) -> RunResult:
        definition = compile_workflow(definition)
        self._validate_inputs(definition, request.inputs)
        meta = self._runtime_meta(definition, request.meta)
        context = WorkflowContext(
            inputs=request.inputs,
            files=[item.model_dump() for item in request.files],
            meta=meta,
        )
        traces: list[NodeTrace] = []

        for node in self._order_nodes(definition.nodes):
            snapshot = context.model_dump()
            if node.run_if and not self._should_run(node.run_if, snapshot):
                node_output = {
                    "skipped": True,
                    "reason": "run_if_not_matched",
                    "run_if": node.run_if,
                }
                context.nodes[node.id] = node_output
                traces.append(
                    NodeTrace(
                        node_id=node.id,
                        node_type=node.type,
                        input={},
                        output=node_output,
                    )
                )
                continue
            edge_decision = self._edge_decision(node, definition.edges, snapshot, context.nodes)
            if not edge_decision["run"]:
                node_output = {
                    "skipped": True,
                    "reason": edge_decision["reason"],
                    "edge_id": edge_decision.get("edge_id"),
                    "parent_id": edge_decision.get("parent_id"),
                }
                context.nodes[node.id] = node_output
                traces.append(
                    NodeTrace(
                        node_id=node.id,
                        node_type=node.type,
                        input={},
                        output=node_output,
                    )
                )
                continue

            node_input = {key: resolve_value(snapshot, value) for key, value in node.inputs.items()}
            node_config = self._resolve_config(node, snapshot)
            self._attach_runtime_context(node, node_input, context)
            node_output = await self._run_node_with_policy(node, node_input, node_config)
            context.nodes[node.id] = node_output
            traces.append(
                NodeTrace(
                    node_id=node.id,
                    node_type=node.type,
                    input=node_input,
                    output=node_output,
                )
            )

        snapshot = context.model_dump()
        outputs = {key: resolve_value(snapshot, value) for key, value in definition.output.items()}
        context.outputs = outputs
        return RunResult(outputs=outputs, context=context.model_dump(), traces=traces)

    async def execute_stream(self, definition: WorkflowDefinition, request: RunRequest) -> AsyncIterator[dict[str, Any]]:
        definition = compile_workflow(definition)
        self._validate_inputs(definition, request.inputs)
        meta = self._runtime_meta(definition, request.meta)
        run_id = str(meta.get("_run_id") or "")
        context = WorkflowContext(
            inputs=request.inputs,
            files=[item.model_dump() for item in request.files],
            meta=meta,
        )
        traces: list[NodeTrace] = []

        for node in self._order_nodes(definition.nodes):
            snapshot = context.model_dump()
            if node.run_if and not self._should_run(node.run_if, snapshot):
                started_at = perf_counter()
                node_output = {
                    "skipped": True,
                    "reason": "run_if_not_matched",
                    "run_if": node.run_if,
                }
                context.nodes[node.id] = node_output
                trace = NodeTrace(node_id=node.id, node_type=node.type, input={}, output=node_output)
                traces.append(trace)
                yield {"event": "node.skipped", "data": self._node_event_data(run_id, node, {}, node_output, started_at, perf_counter())}
                yield {"event": "node.completed", "data": self._trace_data(trace, run_id=run_id, status="skipped", duration_ms=self._duration_ms(started_at, perf_counter()))}
                continue
            edge_decision = self._edge_decision(node, definition.edges, snapshot, context.nodes)
            if not edge_decision["run"]:
                started_at = perf_counter()
                node_output = {
                    "skipped": True,
                    "reason": edge_decision["reason"],
                    "edge_id": edge_decision.get("edge_id"),
                    "parent_id": edge_decision.get("parent_id"),
                }
                context.nodes[node.id] = node_output
                trace = NodeTrace(node_id=node.id, node_type=node.type, input={}, output=node_output)
                traces.append(trace)
                yield {"event": "node.skipped", "data": self._node_event_data(run_id, node, {}, node_output, started_at, perf_counter())}
                yield {"event": "node.completed", "data": self._trace_data(trace, run_id=run_id, status="skipped", duration_ms=self._duration_ms(started_at, perf_counter()))}
                continue

            node_input = {key: resolve_value(snapshot, value) for key, value in node.inputs.items()}
            node_config = self._resolve_config(node, snapshot)
            self._attach_runtime_context(node, node_input, context)
            started_at = perf_counter()
            yield {"event": "node.started", "data": self._node_event_data(run_id, node, node_input, None, started_at, None)}
            streamer = get_node_streamer(node.type)
            if streamer:
                try:
                    node_output = None
                    async for stream_event in streamer(node_input, node_config):
                        event_type = stream_event.get("type")
                        if event_type == "delta":
                            delta_data = {
                                "run_id": run_id,
                                "node_id": node.id,
                                "node_type": node.type,
                                "node_name": node.name,
                                "delta": stream_event.get("delta", ""),
                                "elapsed_ms": self._duration_ms(started_at, perf_counter()),
                            }
                            stream_output_path = node_config.get("stream_output_path")
                            if stream_output_path:
                                delta_data["output_path"] = str(stream_output_path)
                                delta_data["output_mode"] = str(node_config.get("stream_output_mode") or "append")
                            yield {"event": "node.delta", "data": delta_data}
                            if self._bool_value(node_config.get("stream_to_output"), False):
                                yield {"event": "output.delta", "data": delta_data}
                        if event_type == "thinking":
                            thinking_data = {
                                "run_id": run_id,
                                "node_id": node.id,
                                "node_type": node.type,
                                "node_name": node.name,
                                "status": stream_event.get("status") or "thinking",
                                "delta": stream_event.get("delta") or "",
                                "content": stream_event.get("content") or "",
                                "elapsed_ms": self._duration_ms(started_at, perf_counter()),
                            }
                            yield {"event": "node.thinking", "data": thinking_data}
                            if self._bool_value(node_config.get("stream_to_output"), False):
                                yield {"event": "output.thinking", "data": thinking_data}
                        if event_type == "output":
                            node_output = stream_event.get("output")

                    if node_output is None:
                        node_output = {}
                except Exception as exc:
                    try:
                        node_output = self._handle_node_error(node, exc, 1)
                    except Exception:
                        finished_at = perf_counter()
                        yield {"event": "node.failed", "data": self._node_error_data(run_id, node, node_input, exc, started_at, finished_at)}
                        raise
                    if isinstance(node_output, dict) and node_output.get("failed"):
                        yield {"event": "node.failed", "data": self._node_error_data(run_id, node, node_input, exc, started_at, perf_counter(), output=node_output)}
            else:
                try:
                    node_output = await self._run_node_with_policy(node, node_input, node_config)
                except Exception as exc:
                    finished_at = perf_counter()
                    yield {"event": "node.failed", "data": self._node_error_data(run_id, node, node_input, exc, started_at, finished_at)}
                    raise

            context.nodes[node.id] = node_output
            trace = NodeTrace(node_id=node.id, node_type=node.type, input=node_input, output=node_output)
            traces.append(trace)
            finished_at = perf_counter()
            status = "failed" if isinstance(node_output, dict) and node_output.get("failed") else "succeeded"
            yield {"event": "node.completed", "data": self._trace_data(trace, run_id=run_id, status=status, duration_ms=self._duration_ms(started_at, finished_at))}

        snapshot = context.model_dump()
        outputs = {key: resolve_value(snapshot, value) for key, value in definition.output.items()}
        context.outputs = outputs
        result = RunResult(outputs=outputs, context=context.model_dump(), traces=traces)
        yield {"event": "run.completed", "data": {"run_id": run_id, "outputs": result.outputs, "status": result.status, "traces": [trace.model_dump() for trace in traces]}}

    def _runtime_meta(self, definition: WorkflowDefinition, request_meta: dict[str, Any]) -> dict[str, Any]:
        meta = dict(request_meta)
        raw_stack = meta.get("_workflow_stack")
        stack = [str(item) for item in raw_stack] if isinstance(raw_stack, list) else []
        if definition.id in stack:
            chain = " -> ".join([*stack, definition.id])
            raise ValueError(f"recursive workflow call detected: {chain}")
        meta["_workflow_stack"] = [*stack, definition.id]
        return meta

    def _attach_runtime_context(self, node: NodeDefinition, node_input: dict[str, Any], context: WorkflowContext) -> None:
        if node.type in {"sub_workflow", "foreach"}:
            node_input.setdefault("meta", context.meta)
            node_input.setdefault("files", context.files)
        if node.type in {"llm", "memory"}:
            conversation = context.meta.get("conversation")
            if isinstance(conversation, dict):
                node_input.setdefault("conversation", conversation)
                node_input.setdefault("memory", conversation)

    def _resolve_config(self, node: NodeDefinition, snapshot: dict[str, Any]) -> dict[str, Any]:
        resolved = resolve_value(snapshot, node.config)
        return resolved if isinstance(resolved, dict) else dict(node.config)

    async def _run_node_with_policy(self, node: NodeDefinition, node_input: dict[str, Any], node_config: dict[str, Any]) -> dict[str, Any]:
        retry = self._retry_config(node)
        max_attempts = max(1, int(retry.get("max_attempts", 1)))
        interval_seconds = max(0.0, float(retry.get("interval_seconds", 0) or 0))
        timeout_seconds = self._timeout_seconds(node)
        last_error: Exception | None = None

        for attempt in range(1, max_attempts + 1):
            try:
                runner = get_node_runner(node.type)
                task = runner(node_input, node_config)
                if timeout_seconds:
                    return await asyncio.wait_for(task, timeout=timeout_seconds)
                return await task
            except Exception as exc:
                last_error = exc
                if attempt < max_attempts and interval_seconds:
                    await asyncio.sleep(interval_seconds)

        if last_error is None:
            return {}
        return self._handle_node_error(node, last_error, max_attempts)

    def _retry_config(self, node: NodeDefinition) -> dict[str, Any]:
        if isinstance(node.retry, dict):
            return node.retry
        retry = node.config.get("retry")
        return retry if isinstance(retry, dict) else {}

    def _timeout_seconds(self, node: NodeDefinition) -> float | None:
        raw_value = node.timeout_seconds if node.timeout_seconds is not None else node.config.get("timeout_seconds")
        if raw_value in (None, "", 0):
            return None
        value = float(raw_value)
        return value if value > 0 else None

    def _node_error_policy(self, node: NodeDefinition) -> str:
        policy = str(node.on_error or node.config.get("on_error") or "stop").strip().lower()
        return policy if policy in {"stop", "skip", "continue"} else "stop"

    def _handle_node_error(self, node: NodeDefinition, exc: Exception, attempts: int) -> dict[str, Any]:
        policy = self._node_error_policy(node)
        if policy == "stop":
            raise exc

        payload: dict[str, Any] = {
            "error": str(exc),
            "error_type": exc.__class__.__name__,
            "attempts": attempts,
        }
        if policy == "skip":
            payload.update({"skipped": True, "reason": "node_error_skipped"})
        else:
            payload.update({"failed": True, "reason": "node_error_continued"})
        return payload

    def _validate_inputs(self, definition: WorkflowDefinition, inputs: dict[str, Any]) -> None:
        required = definition.input_schema.get("required", [])
        missing = [name for name in required if inputs.get(name) in (None, "")]
        if missing:
            raise ValueError(f"missing required inputs: {', '.join(missing)}")

    def _should_run(self, rule: dict[str, Any], snapshot: dict[str, Any]) -> bool:
        ref = rule.get("ref")
        actual = resolve_value(snapshot, ref) if ref is not None else None

        if "equals" in rule:
            return actual == rule["equals"]
        if "not_equals" in rule:
            return actual != rule["not_equals"]
        if "exists" in rule:
            exists = actual is not None and actual != ""
            return exists is bool(rule["exists"])
        if "not_exists" in rule:
            return actual is None or actual == ""
        if "contains" in rule:
            return str(rule["contains"]) in str(actual)
        if "not_contains" in rule:
            return str(rule["not_contains"]) not in str(actual)
        if "contains_any" in rule:
            expected = rule["contains_any"]
            if not isinstance(expected, list):
                return False
            actual_text = str(actual)
            return any(str(item) in actual_text for item in expected)
        if "in" in rule:
            expected = rule["in"]
            return actual in expected if isinstance(expected, list) else False
        if "not_in" in rule:
            expected = rule["not_in"]
            return actual not in expected if isinstance(expected, list) else False
        if "gt" in rule:
            return self._to_number(actual) > self._to_number(rule["gt"])
        if "gte" in rule:
            return self._to_number(actual) >= self._to_number(rule["gte"])
        if "lt" in rule:
            return self._to_number(actual) < self._to_number(rule["lt"])
        if "lte" in rule:
            return self._to_number(actual) <= self._to_number(rule["lte"])

        return bool(actual)

    def _edge_decision(
        self,
        node: NodeDefinition,
        edges: list[EdgeDefinition],
        snapshot: dict[str, Any],
        node_outputs: dict[str, Any],
    ) -> dict[str, Any]:
        incoming = [edge for edge in edges if edge.target == node.id]
        conditional_edges = [edge for edge in incoming if edge.condition]
        required_edges = [edge for edge in incoming if not edge.condition]

        for edge in required_edges:
            parent_output = node_outputs.get(edge.source)
            if isinstance(parent_output, dict) and parent_output.get("skipped") is True:
                return {
                    "run": False,
                    "reason": "required_parent_skipped",
                    "edge_id": edge.id,
                    "parent_id": edge.source,
                }

        if not conditional_edges:
            return {"run": True}

        for edge in conditional_edges:
            parent_output = node_outputs.get(edge.source)
            if isinstance(parent_output, dict) and parent_output.get("skipped") is True:
                continue
            if edge.condition and self._should_run(edge.condition, snapshot):
                return {"run": True}
        return {
            "run": False,
            "reason": "edge_condition_not_matched",
            "edge_id": conditional_edges[0].id,
            "parent_id": conditional_edges[0].source,
        }

    def _to_number(self, value: Any) -> float:
        try:
            return float(value)
        except (TypeError, ValueError) as exc:
            raise ValueError(f"value is not numeric: {value}") from exc

    def _bool_value(self, value: Any, fallback: bool) -> bool:
        if isinstance(value, bool):
            return value
        if value is None:
            return fallback
        if isinstance(value, (int, float)):
            return value != 0
        if isinstance(value, str):
            normalized = value.strip().lower()
            if normalized in {"1", "true", "yes", "on"}:
                return True
            if normalized in {"0", "false", "no", "off", ""}:
                return False
        return fallback

    def _order_nodes(self, nodes: list[NodeDefinition]) -> list[NodeDefinition]:
        node_map = {node.id: node for node in nodes}
        adjacency: dict[str, list[str]] = defaultdict(list)
        in_degree = {node.id: 0 for node in nodes}

        for node in nodes:
            for parent_id in node.depends_on:
                if parent_id not in node_map:
                    raise ValueError(f"unknown dependency: {parent_id} -> {node.id}")
                adjacency[parent_id].append(node.id)
                in_degree[node.id] += 1

        queue = deque([node.id for node in nodes if in_degree[node.id] == 0])
        ordered: list[NodeDefinition] = []

        while queue:
            node_id = queue.popleft()
            ordered.append(node_map[node_id])
            for child_id in adjacency[node_id]:
                in_degree[child_id] -= 1
                if in_degree[child_id] == 0:
                    queue.append(child_id)

        if len(ordered) != len(nodes):
            raise ValueError("workflow contains circular dependencies")
        return ordered

    def _duration_ms(self, started_at: float, finished_at: float | None) -> float | None:
        if finished_at is None:
            return None
        return round((finished_at - started_at) * 1000, 3)

    def _node_event_data(
        self,
        run_id: str,
        node: NodeDefinition,
        node_input: dict[str, Any],
        output: dict[str, Any] | None,
        started_at: float,
        finished_at: float | None,
    ) -> dict[str, Any]:
        data: dict[str, Any] = {
            "run_id": run_id,
            "node_id": node.id,
            "node_type": node.type,
            "node_name": node.name,
            "input": node_input,
            "elapsed_ms": self._duration_ms(started_at, perf_counter()),
        }
        duration_ms = self._duration_ms(started_at, finished_at)
        if duration_ms is not None:
            data["duration_ms"] = duration_ms
        if output is not None:
            data["output"] = output
        return data

    def _node_error_data(
        self,
        run_id: str,
        node: NodeDefinition,
        node_input: dict[str, Any],
        exc: Exception,
        started_at: float,
        finished_at: float,
        output: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        data = self._node_event_data(run_id, node, node_input, output, started_at, finished_at)
        data.update(
            {
                "status": "failed",
                "error": str(exc),
                "error_type": exc.__class__.__name__,
            }
        )
        return data

    def _trace_data(self, trace: NodeTrace, run_id: str = "", status: str = "succeeded", duration_ms: float | None = None) -> dict[str, Any]:
        data = {
            "run_id": run_id,
            "node_id": trace.node_id,
            "node_type": trace.node_type,
            "status": status,
            "input": trace.input,
            "output": trace.output,
        }
        if duration_ms is not None:
            data["duration_ms"] = duration_ms
        return data
