import { CSSProperties, MouseEvent, ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  CheckCircle2,
  Code2,
  Database,
  FileSearch,
  FileText,
  GitBranch,
  Globe2,
  ListFilter,
  LucideIcon,
  MoreHorizontal,
  PlayCircle,
  Plus,
  Puzzle,
  Workflow
} from "lucide-react";
import ReactFlow, {
  Background,
  BaseEdge,
  Connection,
  Controls,
  Edge,
  EdgeLabelRenderer,
  EdgeProps,
  Handle,
  Node,
  NodeChange,
  NodeDragHandler,
  NodeMouseHandler,
  NodeProps,
  Position,
  ReactFlowInstance,
  getBezierPath,
  useEdgesState,
  useNodesState
} from "reactflow";
import { WorkflowDefinition, WorkflowEdge, WorkflowNode } from "../api/workflow";

const TYPE_CLASS: Record<string, string> = {
  start: "node-start",
  llm: "node-llm",
  memory: "node-memory",
  http: "node-http",
  plugin: "node-plugin",
  condition: "node-condition",
  output: "node-output",
  template: "node-template",
  code: "node-code",
  select: "node-select",
  sub_workflow: "node-sub-workflow",
  foreach: "node-foreach",
  document_parse: "node-document-parse",
  batch_document_parse: "node-document-parse",
  file_warning_prepare: "node-file-warning-prepare"
};

const TYPE_ICON: Record<string, LucideIcon> = {
  start: PlayCircle,
  llm: Bot,
  memory: Database,
  http: Globe2,
  plugin: Puzzle,
  condition: GitBranch,
  output: CheckCircle2,
  template: FileText,
  code: Code2,
  select: ListFilter,
  sub_workflow: Workflow,
  foreach: ListFilter,
  document_parse: FileSearch,
  batch_document_parse: FileSearch,
  file_warning_prepare: Database
};

const CONNECTOR_ICON_SIZE = 13;
const CONNECTOR_STYLE = {
  "--connector-hit-size": "28px",
  "--connector-dot-size": "7px",
  "--connector-plus-size": "20px"
} as CSSProperties;

export type CanvasPosition = {
  x: number;
  y: number;
};

type WorkflowCanvasProps = {
  workflow: WorkflowDefinition;
  selectedNodeId: string | null;
  executedNodeIds?: Set<string>;
  nodeRunStates?: Record<string, CanvasNodeRunState>;
  editable?: boolean;
  locked?: boolean;
  nodePositions?: Record<string, CanvasPosition>;
  onSelectNode: (node: WorkflowNode) => void;
  onNodePositionChange?: (nodeId: string, position: CanvasPosition) => void;
  onConnectNodes?: (sourceId: string, targetId: string) => void;
  onDisconnectNodes?: (sourceId: string, targetId: string) => void;
  onDuplicateNode?: (nodeId: string) => void;
  onDeleteNode?: (nodeId: string) => void;
  onOpenAddNode?: (sourceId: string, targetId?: string | null) => void;
  onPaneClick?: () => void;
  addMenuSourceId?: string | null;
  addMenuTargetId?: string | null;
  addNodeMenu?: ReactNode;
  fitViewSignal?: number;
};

export type CanvasNodeRunState = {
  status: "idle" | "running" | "succeeded" | "failed" | "skipped";
  startedAt?: number;
  elapsedMs?: number;
  durationMs?: number;
  error?: string;
};

type WorkflowEdgeData = {
  editable: boolean;
  linked: boolean;
  addMenuOpen: boolean;
  addNodeMenu: ReactNode;
  onOpenAddNode?: (sourceId: string, targetId?: string | null) => void;
  onDeleteEdge?: (sourceId: string, targetId: string) => void;
};

type WorkflowCanvasNodeData = {
  label: ReactNode;
};

function WorkflowCanvasNode({ data }: NodeProps<WorkflowCanvasNodeData>) {
  return <>{data.label}</>;
}

export function WorkflowCanvas({
  workflow,
  selectedNodeId,
  executedNodeIds = new Set(),
  nodeRunStates = {},
  editable = false,
  locked = false,
  nodePositions = {},
  onSelectNode,
  onNodePositionChange,
  onConnectNodes,
  onDisconnectNodes,
  onDuplicateNode,
  onDeleteNode,
  onOpenAddNode,
  onPaneClick,
  addMenuSourceId = null,
  addMenuTargetId = null,
  addNodeMenu = null,
  fitViewSignal = 0
}: WorkflowCanvasProps) {
  const [nodeMenuId, setNodeMenuId] = useState<string | null>(null);
  const flowInstanceRef = useRef<ReactFlowInstance | null>(null);
  const initialNodes = useMemo(
    () => buildNodes(workflow, selectedNodeId, executedNodeIds, nodeRunStates, nodePositions, editable && !locked, addMenuSourceId, addNodeMenu, nodeMenuId, setNodeMenuId, onOpenAddNode, onDuplicateNode, onDeleteNode),
    [workflow, selectedNodeId, executedNodeIds, nodeRunStates, nodePositions, editable, locked, addMenuSourceId, addNodeMenu, nodeMenuId, onOpenAddNode, onDuplicateNode, onDeleteNode]
  );
  const initialEdges = useMemo(
    () => buildEdges(workflow, selectedNodeId, nodeRunStates, editable && !locked, addMenuSourceId, addMenuTargetId, addNodeMenu, onOpenAddNode, onDisconnectNodes),
    [workflow, selectedNodeId, nodeRunStates, editable, locked, addMenuSourceId, addMenuTargetId, addNodeMenu, onOpenAddNode, onDisconnectNodes]
  );
  const edgeTypes = useMemo(() => ({ workflow: WorkflowAddableEdge }), []);
  const nodeTypes = useMemo(() => ({ workflow: WorkflowCanvasNode }), []);
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState(initialNodes);
  const [flowEdges, setFlowEdges, onEdgesChange] = useEdgesState(initialEdges);

  useEffect(() => {
    setFlowNodes(initialNodes);
  }, [initialNodes, setFlowNodes]);

  useEffect(() => {
    setFlowEdges(initialEdges);
  }, [initialEdges, setFlowEdges]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      flowInstanceRef.current?.fitView({ padding: 0.22, maxZoom: 0.95, duration: 260 });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [workflow.id, fitViewSignal, flowNodes.length]);

  const handleNodeDragStop: NodeDragHandler = (_, node) => {
    if (locked) return;
    onNodePositionChange?.(node.id, node.position);
  };

  const handleNodeClick: NodeMouseHandler = (_, flowNode) => {
    if (locked) return;
    setNodeMenuId(null);
    const node = workflow.nodes.find((item) => item.id === flowNode.id);
    if (node) onSelectNode(node);
  };

  function handleConnect(connection: Connection) {
    if (locked) return;
    if (!connection.source || !connection.target || connection.source === connection.target) return;
    onConnectNodes?.(connection.source, connection.target);
  }

  function handleEdgesDelete(edges: Edge[]) {
    if (locked) return;
    edges.forEach((edge) => {
      onDisconnectNodes?.(edge.source, edge.target);
    });
  }

  function handleNodesChange(changes: NodeChange[]) {
    onNodesChange(changes);
  }

  return (
    <ReactFlow
      nodes={flowNodes}
      edges={flowEdges}
      onNodesChange={handleNodesChange}
      onEdgesChange={onEdgesChange}
      onEdgesDelete={handleEdgesDelete}
      onNodeClick={handleNodeClick}
      onNodeDragStop={handleNodeDragStop}
      onConnect={handleConnect}
      onInit={(instance) => {
        flowInstanceRef.current = instance;
        window.setTimeout(() => instance.fitView({ padding: 0.22, maxZoom: 0.95 }), 80);
      }}
      onPaneClick={() => {
        setNodeMenuId(null);
        onPaneClick?.();
      }}
      edgeTypes={edgeTypes}
      nodeTypes={nodeTypes}
      defaultViewport={{ x: 28, y: 42, zoom: 0.88 }}
      fitView
      fitViewOptions={{ padding: 0.22, maxZoom: 0.95 }}
      nodesDraggable={editable && !locked}
      nodesConnectable={editable && !locked}
      edgesFocusable={editable && !locked}
      elementsSelectable
      deleteKeyCode={editable && !locked ? ["Backspace", "Delete"] : null}
    >
      <Background gap={18} size={1} />
      <Controls showInteractive={editable} />
    </ReactFlow>
  );
}

function buildNodes(
  workflow: WorkflowDefinition,
  selectedNodeId: string | null,
  executedNodeIds: Set<string>,
  nodeRunStates: Record<string, CanvasNodeRunState>,
  nodePositions: Record<string, CanvasPosition>,
  editable: boolean,
  addMenuSourceId: string | null,
  addNodeMenu: ReactNode,
  nodeMenuId: string | null,
  setNodeMenuId: (nodeId: string | null) => void,
  onOpenAddNode?: (sourceId: string) => void,
  onDuplicateNode?: (nodeId: string) => void,
  onDeleteNode?: (nodeId: string) => void
): Node[] {
  const levels = computeLevels(workflow.nodes);
  const outgoingNodeIds = new Set((workflow.edges?.length ? workflow.edges : edgesFromDependencies(workflow)).map((edge) => edge.source));
  return workflow.nodes.map((node, index) => {
    const level = levels.get(node.id) ?? 0;
    const Icon = TYPE_ICON[node.type] || Workflow;
    const peersBefore = workflow.nodes
      .slice(0, index)
      .filter((item) => (levels.get(item.id) ?? 0) === level).length;
    const summary = buildNodeSummary(workflow, node);
    const runState = nodeRunStates[node.id];
    const isStartNode = node.type === "start";
    const isLeafNode = !isStartNode && !outgoingNodeIds.has(node.id);
    return {
      id: node.id,
      type: "workflow",
      data: {
        label: (
          <div className="canvas-node-content">
            {isStartNode ? <span className="canvas-node-terminal-mark canvas-node-terminal-start" /> : null}
            {isLeafNode ? <span className="canvas-node-terminal-mark canvas-node-terminal-end" /> : null}
            {node.type !== "start" ? (
              <Handle id="node-input" type="target" position={Position.Left} className="canvas-node-connector canvas-node-input-connector" style={CONNECTOR_STYLE} />
            ) : null}
            <div className="canvas-node-top">
              <span className="canvas-node-icon">
                <Icon size={14} />
              </span>
              <span className="canvas-node-id">{node.id}</span>
            </div>
            {runState && runState.status !== "idle" ? (
              <span className={`canvas-node-run-timer ${runState.status}`}>
                {runState.status === "running" ? <i className="canvas-node-run-spinner" /> : null}
                {runState.status === "running" ? formatCanvasDuration(Date.now() - (runState.startedAt || Date.now())) : formatCanvasDuration(runState.durationMs ?? runState.elapsedMs ?? 0)}
              </span>
            ) : null}
            {editable && !isStartNode ? (
              <div className="canvas-node-menu">
                <button
                  className="canvas-node-menu-button"
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    setNodeMenuId(nodeMenuId === node.id ? null : node.id);
                  }}
                  aria-label="节点操作"
                >
                  <MoreHorizontal size={15} />
                </button>
                {nodeMenuId === node.id ? (
                  <div className="canvas-node-menu-popover" onClick={(event) => event.stopPropagation()}>
                    <button type="button" onClick={() => { setNodeMenuId(null); onDuplicateNode?.(node.id); }}>
                      复制
                    </button>
                    <button type="button" onClick={() => { setNodeMenuId(null); onDeleteNode?.(node.id); }}>
                      删除
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {summary ? <span className="canvas-node-summary">{summary}</span> : null}
            {editable && node.type !== "output" ? (
              <Handle
                id="node-output"
                type="source"
                position={Position.Right}
                className="canvas-node-connector canvas-node-output-connector"
                style={CONNECTOR_STYLE}
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenAddNode?.(node.id);
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  if (node.type !== "start") onDeleteNode?.(node.id);
                }}
                aria-label="添加后续节点"
              >
                <Plus className="canvas-node-handle-plus" size={CONNECTOR_ICON_SIZE} />
              </Handle>
            ) : null}
            {addMenuSourceId === node.id ? (
              <div className="canvas-node-add-popover" onClick={(event) => event.stopPropagation()}>
                {addNodeMenu}
              </div>
            ) : null}
          </div>
        )
      },
      position: nodePositions[node.id] || { x: 36 + level * 286, y: 72 + peersBefore * 164 },
      zIndex: addMenuSourceId === node.id ? 1000 : selectedNodeId === node.id ? 20 : 1,
      className: [
        "workflow-node",
        TYPE_CLASS[node.type] || "node-default",
        summary ? "has-summary" : "compact",
        isStartNode ? "terminal-start" : "",
        isLeafNode ? "terminal-end" : "",
        executedNodeIds.has(node.id) ? "executed" : "",
        runState?.status ? `run-${runState.status}` : "",
        selectedNodeId === node.id ? "selected" : "",
        addMenuSourceId === node.id ? "adding" : ""
      ].join(" ")
    };
  });
}

function buildCleanNodeSummary(workflow: WorkflowDefinition, node: WorkflowNode): string {
  if (node.type === "start") {
    const properties: Record<string, unknown> = isRecord(workflow.input_schema?.properties) ? workflow.input_schema.properties : {};
    const fields = Object.keys(properties).length ? Object.keys(properties) : Object.keys(node.inputs || {});
    return fields.length ? `变量：${cleanFormatList(fields)}` : "";
  }

  if (node.type === "output") {
    const result: Record<string, unknown> = isRecord(node.inputs.result) ? node.inputs.result : {};
    const source = Object.values(result)[0] ?? node.inputs.result ?? "";
    const summary = cleanFormatSummaryValue(source);
    return summary ? `输出：${summary}` : "";
  }

  if (node.type === "llm") {
    const model = stringValue(node.config.model) || stringValue(node.config.profile);
    if (!model) return "";
    const temperature = node.config.temperature === undefined ? "" : ` / temp ${node.config.temperature}`;
    return `模型：${model}${temperature}`;
  }

  if (node.type === "memory") {
    const windowSize = node.config.window_size || 8;
    return `Memory: ${windowSize} messages`;
  }

  if (node.type === "http") {
    const method = stringValue(node.config.method || "GET");
    const url = stringValue(node.config.url);
    return url ? `${method}：${truncateMiddle(url, 34)}` : "";
  }

  if (node.type === "plugin") {
    const pluginName = stringValue(node.config.plugin_name || node.config.name);
    return pluginName ? `插件：${pluginName}` : "";
  }

  if (node.type === "template") {
    const variables = extractTemplateVariables(stringValue(node.config.template));
    const fields = variables.length ? variables : Object.keys(node.inputs || {});
    return fields.length ? `变量：${cleanFormatList(fields)}` : "";
  }

  if (node.type === "condition") {
    return node.inputs.actual || node.config.value !== undefined ? `条件：${stringValue(node.config.operator || "equals")}` : "";
  }

  if (node.type === "select") {
    const candidateValue = node.inputs.candidates;
    const candidates = Array.isArray(candidateValue) ? candidateValue.length : 0;
    return candidates ? `候选：${candidates} 项` : "";
  }

  if (node.type === "sub_workflow") {
    const workflowId = stringValue(node.config.workflow_id);
    return workflowId ? `子流程：${workflowId}` : "";
  }

  if (node.type === "foreach") {
    const workflowId = stringValue(node.config.workflow_id);
    if (!workflowId && !node.inputs.items) return "";
    const limit = node.config.max_iterations === undefined ? "全部" : stringValue(node.config.max_iterations);
    return `循环：${workflowId || "未指定"} / ${limit}`;
  }

  if (node.type === "code") {
    const action = stringValue(node.config.action);
    return action ? `动作：${action}` : "";
  }

  if (node.type === "document_parse" || node.type === "batch_document_parse") {
    const baseUrl = stringValue(node.config.base_url);
    return baseUrl ? `解析：${baseUrl}` : "";
  }

  if (node.type === "file_warning_prepare") {
    const files = cleanFormatSummaryValue(node.inputs.files);
    return files ? `文件：${files}` : "";
  }

  const configCount = Object.keys(node.config || {}).length;
  return configCount ? `配置：${configCount} 项` : "";
}

function cleanFormatList(items: string[], max = 3): string {
  const clean = items.map((item) => item.trim()).filter(Boolean);
  if (!clean.length) return "";
  const shown = clean.slice(0, max).join("、");
  return clean.length > max ? `${shown} 等 ${clean.length} 项` : shown;
}

function cleanFormatSummaryValue(value: unknown): string {
  if (typeof value === "string") return truncateMiddle(value, 34);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.length ? `${value.length} 项` : "";
  if (isRecord(value)) {
    const count = Object.keys(value).length;
    return count ? `${count} 项` : "";
  }
  return "";
}

function buildNodeSummary(workflow: WorkflowDefinition, node: WorkflowNode): string {
  return buildCleanNodeSummary(workflow, node);
}

function formatList(items: string[], max = 3): string {
  const clean = items.map((item) => item.trim()).filter(Boolean);
  if (!clean.length) return "";
  const shown = clean.slice(0, max).join("、");
  return clean.length > max ? `${shown} 等 ${clean.length} 项` : shown;
}

function formatSummaryValue(value: unknown): string {
  if (typeof value === "string") return truncateMiddle(value, 34);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `${value.length} 项`;
  if (isRecord(value)) return `${Object.keys(value).length} 项`;
  return "";
}

function truncateMiddle(value: string, max: number): string {
  if (value.length <= max) return value;
  const keep = Math.max(6, Math.floor((max - 1) / 2));
  return `${value.slice(0, keep)}…${value.slice(-keep)}`;
}

function stringValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : String(value);
}

function extractTemplateVariables(template: string): string[] {
  const variables = new Set<string>();
  const pattern = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
  let match = pattern.exec(template);
  while (match) {
    variables.add(match[1]);
    match = pattern.exec(template);
  }
  return Array.from(variables);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function WorkflowAddableEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  style,
  selected,
  data
}: EdgeProps<WorkflowEdgeData>) {
  const [hovered, setHovered] = useState(false);
  const hideTimerRef = useRef<number | null>(null);
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition
  });
  const showControls = Boolean(data?.editable && (hovered || data.addMenuOpen));
  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    };
  }, []);

  function showEdgeControls() {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setHovered(true);
  }

  function queueHideEdgeControls() {
    if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      setHovered(false);
      hideTimerRef.current = null;
    }, 180);
  }

  function deleteEdge(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    data?.onDeleteEdge?.(source, target);
  }

  return (
    <>
      <BaseEdge id={id} path={edgePath} markerEnd={markerEnd} style={style} interactionWidth={22} />
      {data?.editable ? (
        <path
          className="workflow-edge-hitbox"
          d={edgePath}
          fill="none"
          onMouseEnter={showEdgeControls}
          onMouseLeave={queueHideEdgeControls}
          onContextMenu={deleteEdge}
        />
      ) : null}
      {data?.editable ? (
        <EdgeLabelRenderer>
          <div
            className={`workflow-edge-actions nodrag nopan ${showControls ? "visible" : ""} ${data.addMenuOpen ? "adding" : ""}`}
            style={{ ...CONNECTOR_STYLE, transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            onMouseEnter={showEdgeControls}
            onMouseLeave={queueHideEdgeControls}
            onClick={(event) => event.stopPropagation()}
            onContextMenu={deleteEdge}
          >
            <button
              className="workflow-connector-control workflow-edge-plus"
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                data.onOpenAddNode?.(source, target);
              }}
              aria-label="在线路中新增节点"
            >
              <Plus size={CONNECTOR_ICON_SIZE} />
            </button>
            {data.addMenuOpen ? (
              <div className="workflow-edge-popover" onClick={(event) => event.stopPropagation()}>
                {data.addNodeMenu}
              </div>
            ) : null}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

function buildEdges(
  workflow: WorkflowDefinition,
  selectedNodeId: string | null,
  nodeRunStates: Record<string, CanvasNodeRunState>,
  editable: boolean,
  addMenuSourceId: string | null,
  addMenuTargetId: string | null,
  addNodeMenu: ReactNode,
  onOpenAddNode?: (sourceId: string, targetId?: string | null) => void,
  onDeleteEdge?: (sourceId: string, targetId: string) => void
): Edge<WorkflowEdgeData>[] {
  const workflowEdges = workflow.edges?.length ? workflow.edges : edgesFromDependencies(workflow);
  return workflowEdges.map((edge) => {
    const linked = Boolean(selectedNodeId && (edge.source === selectedNodeId || edge.target === selectedNodeId));
    const sourceStatus = nodeRunStates[edge.source]?.status;
    const targetStatus = nodeRunStates[edge.target]?.status;
    const runLinked = Boolean(sourceStatus && sourceStatus !== "idle" && targetStatus && targetStatus !== "idle");
    return {
      id: edge.id || `${edge.source}->${edge.target}`,
      source: edge.source,
      target: edge.target,
      sourceHandle: edge.source_handle || "node-output",
      targetHandle: edge.target_handle || "node-input",
      label: edge.label || undefined,
      animated: Boolean(edge.condition),
      type: "workflow",
      className: [edge.condition ? "conditional-edge" : "", runLinked ? "run-linked-edge" : "", linked ? "selected-linked-edge" : ""].filter(Boolean).join(" ") || undefined,
      data: {
        editable,
        linked,
        addMenuOpen: addMenuSourceId === edge.source && addMenuTargetId === edge.target,
        addNodeMenu,
        onOpenAddNode,
        onDeleteEdge
      }
    };
  });
}

function edgesFromDependencies(workflow: WorkflowDefinition): WorkflowEdge[] {
  return workflow.nodes.flatMap((node) =>
    node.depends_on.map((parent) => ({
      id: `${parent}->${node.id}`,
      source: parent,
      target: node.id
    }))
  );
}

function markSelectedEdges(edges: Edge[], selectedNodeId: string | null): Edge[] {
  return edges.map((edge) => {
    const linked = Boolean(selectedNodeId && (edge.source === selectedNodeId || edge.target === selectedNodeId));
    const classes = [edge.className || "", linked ? "selected-linked-edge" : ""].filter(Boolean).join(" ");
    return {
      ...edge,
      className: classes || undefined
    };
  });
}

function formatCanvasDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function computeLevels(nodes: WorkflowNode[]): Map<string, number> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const cache = new Map<string, number>();

  function levelOf(nodeId: string, seen = new Set<string>()): number {
    if (cache.has(nodeId)) {
      return cache.get(nodeId)!;
    }
    if (seen.has(nodeId)) {
      return 0;
    }
    seen.add(nodeId);
    const node = byId.get(nodeId);
    if (!node || node.depends_on.length === 0) {
      cache.set(nodeId, 0);
      return 0;
    }
    const level = Math.max(...node.depends_on.map((parent) => levelOf(parent, new Set(seen)))) + 1;
    cache.set(nodeId, level);
    return level;
  }

  nodes.forEach((node) => levelOf(node.id));
  return cache;
}
