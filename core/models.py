from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class FileAsset(BaseModel):
    name: str
    storage_key: str = ""
    content_type: str = "application/octet-stream"
    size: int = 0
    path: str | None = None
    url: str | None = None
    field_name: str | None = None


class NodeDefinition(BaseModel):
    id: str
    type: str
    name: str
    depends_on: list[str] = Field(default_factory=list)
    inputs: dict[str, Any] = Field(default_factory=dict)
    config: dict[str, Any] = Field(default_factory=dict)
    run_if: dict[str, Any] | None = None
    retry: dict[str, Any] | None = None
    on_error: str | None = None
    timeout_seconds: float | None = None


class EdgeDefinition(BaseModel):
    id: str | None = None
    source: str
    target: str
    source_handle: str | None = None
    target_handle: str | None = None
    condition: dict[str, Any] | None = None
    label: str | None = None
    data: dict[str, Any] = Field(default_factory=dict)


class WorkflowDefinition(BaseModel):
    id: str
    name: str
    input_schema: dict[str, Any] = Field(default_factory=dict)
    nodes: list[NodeDefinition] = Field(default_factory=list)
    edges: list[EdgeDefinition] = Field(default_factory=list)
    variables: dict[str, Any] = Field(default_factory=dict)
    viewport: dict[str, Any] = Field(default_factory=dict)
    output: dict[str, Any] = Field(default_factory=dict)
    stream: dict[str, Any] = Field(default_factory=dict)


class RunRequest(BaseModel):
    inputs: dict[str, Any] = Field(default_factory=dict)
    files: list[FileAsset] = Field(default_factory=list)
    meta: dict[str, Any] = Field(default_factory=dict)


class WorkflowContext(BaseModel):
    inputs: dict[str, Any] = Field(default_factory=dict)
    files: list[dict[str, Any]] = Field(default_factory=list)
    nodes: dict[str, Any] = Field(default_factory=dict)
    meta: dict[str, Any] = Field(default_factory=dict)
    outputs: dict[str, Any] = Field(default_factory=dict)


class NodeTrace(BaseModel):
    node_id: str
    node_type: str
    input: dict[str, Any] = Field(default_factory=dict)
    output: dict[str, Any] = Field(default_factory=dict)


class RunResult(BaseModel):
    status: str = "succeeded"
    outputs: dict[str, Any] = Field(default_factory=dict)
    context: dict[str, Any] = Field(default_factory=dict)
    traces: list[NodeTrace] = Field(default_factory=list)
