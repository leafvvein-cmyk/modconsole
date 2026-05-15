from __future__ import annotations

from collections import defaultdict, deque
from typing import Iterable

from mod.core.models import EdgeDefinition, NodeDefinition, WorkflowDefinition


def compile_workflow(definition: WorkflowDefinition) -> WorkflowDefinition:
    """Normalize visual DSL fields into the execution shape used by the engine."""
    edges = normalize_edges(definition)
    nodes = sync_node_dependencies(definition.nodes, edges)
    compiled = definition.model_copy(update={"nodes": nodes, "edges": edges})
    validate_dag(compiled.nodes)
    return compiled


def normalize_edges(definition: WorkflowDefinition) -> list[EdgeDefinition]:
    raw_edges = definition.edges or edges_from_dependencies(definition.nodes)
    node_ids = {node.id for node in definition.nodes}
    normalized: list[EdgeDefinition] = []
    seen: set[tuple[str, str, str | None, str | None]] = set()

    for edge in raw_edges:
        if edge.source not in node_ids or edge.target not in node_ids or edge.source == edge.target:
            continue
        key = (edge.source, edge.target, edge.source_handle, edge.target_handle)
        if key in seen:
            continue
        seen.add(key)
        normalized.append(
            edge.model_copy(
                update={
                    "id": edge.id or build_edge_id(edge.source, edge.target, edge.source_handle),
                    "data": dict(edge.data or {}),
                }
            )
        )

    return normalized


def edges_from_dependencies(nodes: Iterable[NodeDefinition]) -> list[EdgeDefinition]:
    edges: list[EdgeDefinition] = []
    for node in nodes:
        for parent in node.depends_on:
            edges.append(EdgeDefinition(id=build_edge_id(parent, node.id, None), source=parent, target=node.id))
    return edges


def sync_node_dependencies(nodes: list[NodeDefinition], edges: list[EdgeDefinition]) -> list[NodeDefinition]:
    parents_by_target: dict[str, list[str]] = defaultdict(list)
    for edge in edges:
        if edge.source not in parents_by_target[edge.target]:
            parents_by_target[edge.target].append(edge.source)

    return [
        node.model_copy(update={"depends_on": parents_by_target.get(node.id, [])})
        for node in nodes
    ]


def validate_dag(nodes: list[NodeDefinition]) -> None:
    node_ids = {node.id for node in nodes}
    for node in nodes:
        missing = [parent for parent in node.depends_on if parent not in node_ids]
        if missing:
            raise ValueError(f"node {node.id} depends on missing node: {', '.join(missing)}")

    adjacency: dict[str, list[str]] = defaultdict(list)
    in_degree = {node.id: 0 for node in nodes}
    for node in nodes:
        for parent in node.depends_on:
            adjacency[parent].append(node.id)
            in_degree[node.id] += 1

    queue = deque([node_id for node_id, degree in in_degree.items() if degree == 0])
    visited = 0
    while queue:
        current = queue.popleft()
        visited += 1
        for child in adjacency[current]:
            in_degree[child] -= 1
            if in_degree[child] == 0:
                queue.append(child)

    if visited != len(nodes):
        raise ValueError("workflow contains circular dependencies")


def build_edge_id(source: str, target: str, source_handle: str | None = None) -> str:
    suffix = f":{source_handle}" if source_handle else ""
    return f"{source}{suffix}->{target}"
