import { CSSProperties, Dispatch, Fragment, KeyboardEvent, ReactNode, SetStateAction, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { Link, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import remarkGfm from "remark-gfm";
import {
  Activity,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ChevronDown,
  Code2,
  Clock3,
  Database,
  FileSearch,
  FileText,
  FileInput,
  FileJson,
  GitBranch,
  Globe2,
  History,
  Menu,
  ListChecks,
  ListFilter,
  ListTree,
  LucideIcon,
  Pencil,
  Play,
  Plus,
  Puzzle,
  RotateCcw,
  Rocket,
  Search,
  TerminalSquare,
  Trash2,
  Workflow,
  X
} from "lucide-react";
import {
  debugWorkflow,
  debugWorkflowStream,
  DebugStreamEvent,
  DebugRunResult,
  fetchNodeTypes,
  fetchPlugins,
  fetchLlmSettings,
  fetchWorkflow,
  fetchWorkflowConversation,
  fetchWorkflows,
  WorkflowEdge,
  LlmProfileSettings,
  LlmSettings,
  NodeTypeSummary,
  NodeTrace,
  PluginSummary,
  saveWorkflow,
  updateWorkflowMetadata,
  WorkflowDefinition,
  WorkflowInputField,
  WorkflowNode,
  WorkflowSummary
} from "../api/workflow";
import type { AppOutletContext } from "../components/AppLayout";
import { CanvasNodeRunState, CanvasPosition, WorkflowCanvas } from "../components/WorkflowCanvas";

type Tab = "detail" | "run";
type LayoutDirection = "horizontal" | "vertical";
type CanvasTheme = {
  lineColor: string;
  terminalColor: string;
  selectedColor: string;
};

const DEFAULT_CANVAS_THEME: CanvasTheme = {
  lineColor: "#b4bdc9",
  terminalColor: "#155eef",
  selectedColor: "#155eef"
};

const LEGACY_MUTED_CANVAS_THEME: CanvasTheme = {
  lineColor: "#b4bdc9",
  terminalColor: "#315f8c",
  selectedColor: "#315f8c"
};

const LEGACY_ALL_BLUE_CANVAS_THEME: CanvasTheme = {
  lineColor: "#155eef",
  terminalColor: "#155eef",
  selectedColor: "#155eef"
};

type InputField = {
  name: string;
  required: boolean;
  type: string;
  description: string;
};

type VariableOption = {
  value: string;
  nodeId: string;
  nodeName: string;
  nodeType: string;
  groupLabel: string;
  field: string;
  fieldLabel: string;
  source: "input" | "node" | "meta";
};

type DebugNodeRuntime = CanvasNodeRunState & {
  nodeId: string;
  nodeType?: string;
  nodeName?: string;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  thinking?: string;
  content?: string;
  usage?: Record<string, unknown> | null;
};

type DebugChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

export function WorkflowDetailPage() {
  const { appId = "" } = useParams();
  const [searchParams] = useSearchParams();
  const { setWorkflowNavName } = useOutletContext<AppOutletContext>();
  const [workflow, setWorkflow] = useState<WorkflowDefinition | null>(null);
  const [summary, setSummary] = useState<WorkflowSummary | null>(null);
  const [selectedNode, setSelectedNode] = useState<WorkflowNode | null>(null);
  const [tab, setTab] = useState<Tab>(searchParams.get("tab") === "run" ? "run" : "detail");
  const [inspectorOpen, setInspectorOpen] = useState(searchParams.get("tab") === "run");
  const [runInputs, setRunInputs] = useState<Record<string, string>>({});
  const [submittedRunInputs, setSubmittedRunInputs] = useState<Record<string, string>>({});
  const [conversationId, setConversationId] = useState("");
  const [debugMessages, setDebugMessages] = useState<DebugChatMessage[]>([]);
  const [runResult, setRunResult] = useState<DebugRunResult | null>(null);
  const [nodeRunStates, setNodeRunStates] = useState<Record<string, DebugNodeRuntime>>({});
  const [assistantOutput, setAssistantOutput] = useState("");
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
  const [nodeAddSourceId, setNodeAddSourceId] = useState<string | null>(null);
  const [nodeAddTargetId, setNodeAddTargetId] = useState<string | null>(null);
  const [nodeAddQuery, setNodeAddQuery] = useState("");
  const [nodePositions, setNodePositions] = useState<Record<string, CanvasPosition>>({});
  const [auxiliaryMenuOpen, setAuxiliaryMenuOpen] = useState(false);
  const [fitViewSignal, setFitViewSignal] = useState(0);
  const [canvasTheme, setCanvasTheme] = useState<CanvasTheme>(() => loadCanvasTheme());
  const [plugins, setPlugins] = useState<PluginSummary[]>([]);
  const [nodeTypes, setNodeTypes] = useState<NodeTypeSummary[]>([]);
  const [llmSettings, setLlmSettings] = useState<LlmSettings | null>(null);
  const workflowRef = useRef<WorkflowDefinition | null>(null);
  const debugAbortRef = useRef<AbortController | null>(null);
  const assistantOutputRef = useRef("");
  const assistantPendingRef = useRef("");
  const assistantTypeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!appId) return;
    load();
  }, [appId]);

  useEffect(() => {
    setWorkflowNavName(summary?.name || workflow?.name || appId || "");
    return () => setWorkflowNavName("");
  }, [appId, setWorkflowNavName, summary?.name, workflow?.name]);

  useEffect(() => {
    workflowRef.current = workflow;
  }, [workflow]);

  useEffect(() => {
    return () => {
      debugAbortRef.current?.abort();
      stopAssistantTypewriter();
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setNodeRunStates((current) => {
        let changed = false;
        const next = Object.fromEntries(
          Object.entries(current).map(([nodeId, state]) => {
            if (state.status !== "running" || !state.startedAt) return [nodeId, state];
            changed = true;
            return [nodeId, { ...state, elapsedMs: now - state.startedAt }];
          })
        );
        return changed ? next : current;
      });
    }, 250);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (!running) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      handleStopRun();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [running]);

  useEffect(() => {
    window.localStorage.setItem("mod_workflow_canvas_theme", JSON.stringify(canvasTheme));
  }, [canvasTheme]);

  useEffect(() => {
    if (!dirty || !workflow || saving || publishing) return;
    const timer = window.setTimeout(() => {
      void saveDraftWorkflow(workflow);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [dirty, workflow, saving, publishing]);

  async function load() {
    setError("");
    try {
      const [definition, summaries, pluginItems, nodeTypeItems, llmRuntimeSettings] = await Promise.all([
        fetchWorkflow(appId),
        fetchWorkflows(),
        fetchPlugins(),
        fetchNodeTypes(),
        fetchLlmSettings()
      ]);
      setWorkflow(definition);
      setSummary(summaries.find((item) => item.app_id === definition.id) || null);
      setPlugins(pluginItems);
      setNodeTypes(nodeTypeItems);
      setLlmSettings(llmRuntimeSettings);
      setSelectedNode(null);
      setInspectorOpen(searchParams.get("tab") === "run");
      setRunInputs(buildDefaultInputs(definition));
      const storedConversationId = loadDebugConversationId(definition.id);
      setConversationId(storedConversationId);
      if (storedConversationId) {
        try {
          const conversation = await fetchWorkflowConversation(definition.id, storedConversationId);
          setDebugMessages(conversation.messages.filter((message) => message.role === "user" || message.role === "assistant").map((message) => ({ id: message.id || `${message.role}-${message.created_at || Math.random()}`, role: message.role as "user" | "assistant", content: message.content })));
        } catch {
          setDebugMessages([]);
          setConversationId("");
          persistDebugConversationId(definition.id, "");
        }
      } else {
        setDebugMessages([]);
      }
      setRunResult(null);
      setNodeRunStates({});
      setAssistantOutput("");
      assistantOutputRef.current = "";
      assistantPendingRef.current = "";
      setRunStartedAt(null);
      setDurationMs(null);
      setDirty(false);
      const arrangedPositions = computeWorkflowLayout(definition, "horizontal");
      setNodePositions(arrangedPositions);
      saveNodePositions(definition.id, arrangedPositions);
      setFitViewSignal((value) => value + 1);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    }
  }

  const inputFields = useMemo(() => (workflow ? buildInputFields(workflow) : []), [workflow]);

  const tracedNodeIds = useMemo(() => {
    return new Set([...Object.keys(nodeRunStates).filter((nodeId) => nodeRunStates[nodeId]?.status !== "idle"), ...(runResult?.traces?.map((trace) => trace.node_id) || [])]);
  }, [nodeRunStates, runResult]);

  const selectedNodeTrace = useMemo(() => {
    if (!selectedNode || !runResult?.traces?.length) return null;
    return runResult.traces.find((trace) => trace.node_id === selectedNode.id) || null;
  }, [runResult, selectedNode]);

  function selectNodeById(nodeId: string) {
    if (running) return;
    const node = workflow?.nodes.find((item) => item.id === nodeId);
    if (node) {
      openNodeInspector(node);
    }
  }

  function openNodeInspector(node: WorkflowNode) {
    if (running) return;
    setSelectedNode(node);
    setTab("detail");
    setInspectorOpen(true);
  }

  function openRunPanel() {
    setTab("run");
    setInspectorOpen(true);
  }

  function handleResetRunInputs() {
    if (!workflow) return;
    setRunInputs(buildDefaultInputs(workflow));
    setSubmittedRunInputs({});
    setRunResult(null);
    setNodeRunStates({});
    setAssistantOutput("");
    assistantOutputRef.current = "";
    assistantPendingRef.current = "";
    stopAssistantTypewriter(false);
    assistantPendingRef.current = "";
    setDurationMs(null);
  }

  function updateWorkflowNode(nodeId: string, patch: Partial<WorkflowNode>) {
    if (running) return;
    setWorkflow((current) => {
      if (!current) return current;
      const nodes = current.nodes.map((node) => (node.id === nodeId ? { ...node, ...patch } : node));
      const updated = nodes.find((node) => node.id === nodeId) || null;
      setSelectedNode(updated);
      return { ...current, nodes };
    });
    setDirty(true);
  }

  function updateWorkflowDefinition(patch: Partial<WorkflowDefinition>) {
    if (running) return;
    setWorkflow((current) => (current ? { ...current, ...patch } : current));
    setDirty(true);
  }

  function handleAddNode(type?: string, sourceNodeId?: string | null, targetNodeId?: string | null) {
    if (running) return;
    if (!workflow) return;
    const nextType = type || firstNodeType(nodeTypes);
    if (nextType === "start" && workflow.nodes.some((node) => node.type === "start")) return;
    const sourceNode = sourceNodeId ? workflow.nodes.find((node) => node.id === sourceNodeId) || null : selectedNode;
    const anchorNode = resolveNodeAddAnchor(workflow, sourceNode);
    const currentEdges = ensureWorkflowEdges(workflow);
    const outgoingEdges = anchorNode ? currentEdges.filter((edge) => edge.source === anchorNode.id) : [];
    const explicitEdge = anchorNode && targetNodeId ? outgoingEdges.find((edge) => edge.target === targetNodeId) || null : null;
    const insertEdge = explicitEdge || (outgoingEdges.length === 1 && !outgoingEdges[0].condition ? outgoingEdges[0] : null);
    const newNode: WorkflowNode = {
      id: createNodeId(nextType, workflow.nodes),
      type: nextType,
      name: defaultNodeName(nextType, nodeTypes),
      depends_on: anchorNode ? [anchorNode.id] : [],
      inputs: defaultNodeInputs(nextType, anchorNode),
      config: defaultNodeConfig(nextType)
    };
    const edges = anchorNode
      ? [
          ...currentEdges.filter((edge) => !insertEdge || !sameWorkflowEdge(edge, insertEdge)),
          insertEdge ? retargetWorkflowEdge(insertEdge, newNode.id) : createWorkflowEdge(anchorNode.id, newNode.id),
          ...(insertEdge ? [createWorkflowEdge(newNode.id, insertEdge.target)] : [])
        ]
      : currentEdges;
    setWorkflow({ ...workflow, nodes: syncNodesWithEdges([...workflow.nodes, newNode], edges), edges });
    setSelectedNode(newNode);
    setTab("detail");
    setInspectorOpen(true);
    setNodeAddSourceId(null);
    setNodeAddTargetId(null);
    setNodeAddQuery("");
    setNodePositions((current) => {
      const base = anchorNode ? current[anchorNode.id] || defaultCanvasPosition(workflow, anchorNode, current) : null;
      const targetNode = targetNodeId ? workflow.nodes.find((node) => node.id === targetNodeId) || null : null;
      const targetPosition = targetNode ? current[targetNode.id] || defaultCanvasPosition(workflow, targetNode, current) : null;
      const next = {
        ...current,
        [newNode.id]: base && targetPosition ? { x: Math.round((base.x + targetPosition.x) / 2), y: Math.round((base.y + targetPosition.y) / 2) } : base ? { x: base.x + 320, y: base.y } : { x: 120 + workflow.nodes.length * 18, y: 120 + workflow.nodes.length * 12 }
      };
      saveNodePositions(workflow.id, next);
      return next;
    });
    setDirty(true);
  }

  function handleDeleteNode(nodeId: string) {
    if (running) return;
    if (!workflow) return;
    if (workflow.nodes.find((node) => node.id === nodeId)?.type === "start") return;
    const remaining = workflow.nodes.filter((node) => node.id !== nodeId);
    const edges = ensureWorkflowEdges(workflow).filter((edge) => edge.source !== nodeId && edge.target !== nodeId);
    setWorkflow({
      ...workflow,
      nodes: syncNodesWithEdges(remaining, edges),
      edges
    });
    setSelectedNode(null);
    setInspectorOpen(false);
    setNodePositions((current) => {
      const next = { ...current };
      delete next[nodeId];
      saveNodePositions(workflow.id, next);
      return next;
    });
    setDirty(true);
  }

  function handleDuplicateNode(nodeId: string) {
    if (running) return;
    if (!workflow) return;
    const sourceNode = workflow.nodes.find((node) => node.id === nodeId);
    if (!sourceNode) return;
    if (sourceNode.type === "start") return;
    const newNode: WorkflowNode = {
      ...sourceNode,
      id: createNodeId(sourceNode.type, workflow.nodes),
      name: `${sourceNode.name || nodeTypeLabel(sourceNode.type, nodeTypes)} 鍓湰`,
      depends_on: [...sourceNode.depends_on],
      inputs: cloneRecord(sourceNode.inputs),
      config: cloneRecord(sourceNode.config)
    };
    setWorkflow({
      ...workflow,
      nodes: syncNodesWithEdges([...workflow.nodes, newNode], ensureWorkflowEdges(workflow)),
      edges: ensureWorkflowEdges(workflow)
    });
    setSelectedNode(newNode);
    setTab("detail");
    setInspectorOpen(true);
    setNodePositions((current) => {
      const base = current[sourceNode.id] || defaultCanvasPosition(workflow, sourceNode, current);
      const next = { ...current, [newNode.id]: { x: base.x + 48, y: base.y + 48 } };
      saveNodePositions(workflow.id, next);
      return next;
    });
    setDirty(true);
  }

  function handleArrangeWorkflow(direction: LayoutDirection) {
    if (!workflow) return;
    const next = computeWorkflowLayout(workflow, direction);
    setNodePositions(next);
    saveNodePositions(workflow.id, next);
    setFitViewSignal((value) => value + 1);
    setAuxiliaryMenuOpen(false);
  }

  function handleNodePositionChange(nodeId: string, position: CanvasPosition) {
    if (running) return;
    if (!workflow) return;
    setNodePositions((current) => {
      const next = { ...current, [nodeId]: position };
      saveNodePositions(workflow.id, next);
      return next;
    });
  }

  function handleConnectNodes(sourceId: string, targetId: string) {
    if (running) return;
    if (!workflow) return;
    setWorkflow((current) => {
      if (!current) return current;
      const edges = ensureWorkflowEdges(current);
      if (edges.some((edge) => edge.source === sourceId && edge.target === targetId)) return current;
      const nextEdges = [...edges, createWorkflowEdge(sourceId, targetId)];
      return { ...current, nodes: syncNodesWithEdges(current.nodes, nextEdges), edges: nextEdges };
    });
    setDirty(true);
  }

  function handleDisconnectNodes(sourceId: string, targetId: string) {
    if (running) return;
    if (!workflow) return;
    setWorkflow((current) => {
      if (!current) return current;
      const nextEdges = ensureWorkflowEdges(current).filter((edge) => !(edge.source === sourceId && edge.target === targetId));
      return { ...current, nodes: syncNodesWithEdges(current.nodes, nextEdges), edges: nextEdges };
    });
    setDirty(true);
  }

  async function saveDraftWorkflow(target: WorkflowDefinition | null = workflow): Promise<WorkflowDefinition | null> {
    if (!target) return null;
    setSaving(true);
    setError("");
    try {
      const saved = await saveWorkflow(target.id, target);
      if (workflowRef.current === target) {
        setWorkflow(saved);
        setDirty(false);
      } else {
        setDirty(true);
      }
      setSummary((current) => (current ? { ...current, name: saved.name, node_count: saved.nodes.length } : current));
      return saved;
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function handlePublishWorkflow() {
    if (!workflow || publishing || saving) return;
    setPublishing(true);
    setError("");
    try {
      const saved = dirty ? await saveDraftWorkflow(workflow) : workflow;
      if (!saved) return;
      await updateWorkflowMetadata(saved.id, { status: "published" });
      setSummary((current) => (current ? { ...current, status: "published", name: saved.name, node_count: saved.nodes.length } : current));
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setPublishing(false);
    }
  }

  function pushAssistantDelta(delta: string) {
    if (!delta) return;
    assistantPendingRef.current += delta;
    if (assistantTypeTimerRef.current !== null) return;
    assistantTypeTimerRef.current = window.setInterval(() => {
      const pending = assistantPendingRef.current;
      if (!pending) {
        stopAssistantTypewriter(false);
        return;
      }
      const chunkSize = pending.length > 80 ? 10 : 4;
      const nextChunk = pending.slice(0, chunkSize);
      assistantPendingRef.current = pending.slice(nextChunk.length);
      assistantOutputRef.current = `${assistantOutputRef.current}${nextChunk}`;
      setAssistantOutput(assistantOutputRef.current);
    }, 22);
  }

  function stopAssistantTypewriter(renderStopped = false) {
    if (assistantTypeTimerRef.current !== null) {
      window.clearInterval(assistantTypeTimerRef.current);
      assistantTypeTimerRef.current = null;
    }
    assistantPendingRef.current = "";
    if (renderStopped && !assistantOutputRef.current.trim()) {
      assistantOutputRef.current = "已停止输出";
      setAssistantOutput(assistantOutputRef.current);
    }
  }

  function flushAssistantTypewriter() {
    if (assistantPendingRef.current) {
      assistantOutputRef.current = `${assistantOutputRef.current}${assistantPendingRef.current}`;
      assistantPendingRef.current = "";
      setAssistantOutput(assistantOutputRef.current);
    }
    stopAssistantTypewriter(false);
  }

  function archiveLiveAssistantOutput(fallback = "") {
    flushAssistantTypewriter();
    const content = (assistantOutputRef.current || stringifyMainOutput(runResult?.outputs) || fallback).trim();
    if (!content) return;
    setDebugMessages((messages) => {
      const last = messages[messages.length - 1];
      if (last?.role === "assistant" && last.content === content) return messages;
      return [...messages, { id: `assistant-${Date.now()}`, role: "assistant", content }];
    });
    assistantOutputRef.current = "";
    setAssistantOutput("");
  }

  function handleStopRun() {
    debugAbortRef.current?.abort();
    flushAssistantTypewriter();
    if (!assistantOutputRef.current.trim()) {
      assistantOutputRef.current = "已停止输出";
      setAssistantOutput(assistantOutputRef.current);
    }
    setRunning(false);
  }

  async function handleRun() {
    if (!workflow) return;
    debugAbortRef.current?.abort();
    archiveLiveAssistantOutput();
    const controller = new AbortController();
    debugAbortRef.current = controller;
    setRunning(true);
    setSelectedNode(null);
    setNodeAddSourceId(null);
    setNodeAddTargetId(null);
    const submittedInputs = { ...runInputs };
    setSubmittedRunInputs(submittedInputs);
    const submittedText = primaryDebugInputText(inputFields, submittedInputs);
    if (submittedText) {
      setDebugMessages((messages) => [...messages, { id: `user-${Date.now()}`, role: "user", content: submittedText }]);
    }
    setRunResult(null);
    setNodeRunStates({});
    setAssistantOutput("");
    assistantOutputRef.current = "";
    setRunStartedAt(Date.now());
    setDurationMs(null);
    setError("");
    const started = performance.now();
    try {
      await debugWorkflowStream(
        workflow.id,
        submittedInputs,
        (event) => applyDebugStreamEvent(event, workflow),
        controller.signal,
        {
          ...(conversationId ? { conversation_id: conversationId } : {}),
          memory: { enabled: true, window_size: 8 }
        }
      );
    } catch (exc) {
      if (!(exc instanceof DOMException && exc.name === "AbortError")) {
        setError(exc instanceof Error ? exc.message : String(exc));
      }
    } finally {
      if (debugAbortRef.current === controller) {
        setDurationMs(Math.round(performance.now() - started));
        setRunning(false);
        debugAbortRef.current = null;
      }
    }
  }

  function applyDebugStreamEvent(event: DebugStreamEvent, definition: WorkflowDefinition) {
    const nextConversationId = stringValue(event.data.conversation_id);
    if (nextConversationId) {
      setConversationId(nextConversationId);
      persistDebugConversationId(definition.id, nextConversationId);
    }
    const nodeId = stringValue(event.data.node_id);
    if (event.event === "node.started" && nodeId) {
      const node = definition.nodes.find((item) => item.id === nodeId);
      setNodeRunStates((current) => ({
        ...current,
        [nodeId]: {
          nodeId,
          nodeType: stringValue(event.data.node_type) || node?.type,
          nodeName: stringValue(event.data.node_name) || node?.name,
          status: "running",
          startedAt: Date.now(),
          elapsedMs: 0,
          input: objectValue(event.data.input)
        }
      }));
      return;
    }

    if ((event.event === "node.thinking" || event.event === "node.delta") && nodeId) {
      setNodeRunStates((current) => {
        const previous = current[nodeId] || { nodeId, status: "running" as const, startedAt: Date.now() };
        const delta = stringValue(event.data.delta);
        return {
          ...current,
          [nodeId]: {
            ...previous,
            status: previous.status === "idle" ? "running" : previous.status,
            elapsedMs: optionalNumberValue(event.data.elapsed_ms) ?? previous.elapsedMs,
            thinking: event.event === "node.thinking" ? stringValue(event.data.content) || `${previous.thinking || ""}${delta}` : previous.thinking,
            content: event.event === "node.delta" ? `${previous.content || ""}${delta}` : previous.content
          }
        };
      });
      if (event.event === "node.delta") {
        pushAssistantDelta(stringValue(event.data.delta));
      }
      return;
    }

    if ((event.event === "node.completed" || event.event === "node.skipped") && nodeId) {
      setNodeRunStates((current) => {
        const previous = current[nodeId] || { nodeId, status: "running" as const, startedAt: Date.now() };
        const output = objectValue(event.data.output);
        return {
          ...current,
          [nodeId]: {
            ...previous,
            status: event.event === "node.skipped" || event.data.status === "skipped" ? "skipped" : event.data.status === "failed" ? "failed" : "succeeded",
            elapsedMs: optionalNumberValue(event.data.duration_ms) ?? previous.elapsedMs,
            durationMs: optionalNumberValue(event.data.duration_ms) ?? previous.durationMs,
            input: objectValue(event.data.input) || previous.input,
            output: output || previous.output,
            usage: extractUsage(output || previous.output)
          }
        };
      });
      return;
    }

    if (event.event === "node.failed" && nodeId) {
      setNodeRunStates((current) => {
        const previous = current[nodeId] || { nodeId, status: "running" as const, startedAt: Date.now() };
        return {
          ...current,
          [nodeId]: {
            ...previous,
            status: "failed",
            elapsedMs: optionalNumberValue(event.data.duration_ms) ?? previous.elapsedMs,
            durationMs: optionalNumberValue(event.data.duration_ms) ?? previous.durationMs,
            input: objectValue(event.data.input) || previous.input,
            output: objectValue(event.data.output) || previous.output,
            error: stringValue(event.data.error) || "节点运行失败"
          }
        };
      });
      return;
    }

    if (event.event === "run.completed") {
      const traces = Array.isArray(event.data.traces) ? (event.data.traces as NodeTrace[]) : [];
      const outputs = objectValue(event.data.outputs) || {};
      flushAssistantTypewriter();
      const finalText = assistantOutputRef.current || stringifyMainOutput(outputs);
      if (finalText) {
        assistantOutputRef.current = finalText;
        setAssistantOutput(finalText);
      }
      setRunResult({
        status: stringValue(event.data.status) || "succeeded",
        outputs,
        context: {},
        traces
      });
      setRunning(false);
      return;
    }

    if (event.event === "run.failed") {
      setError(stringValue(event.data.message) || "Workflow run failed");
      setRunning(false);
    }
  }

  return (
    <div className="detail-page workflow-detail-page">
      {error ? <div className="error-banner">{error}</div> : null}
      {workflow ? (
        <div className={`detail-workspace refined ${inspectorOpen ? "inspector-open" : "inspector-closed"} ${tab === "run" ? "run-mode" : ""}`} style={canvasThemeStyle(canvasTheme)}>
          <div className="page-actions workflow-detail-actions floating">
            <div className="auxiliary-menu-wrap">
              <button className="toolbar-button icon-only" type="button" onClick={() => setAuxiliaryMenuOpen((open) => !open)} aria-label="辅助设置">
                <Menu size={16} />
              </button>
              {auxiliaryMenuOpen ? (
                <div className="auxiliary-menu">
                  <button type="button" onClick={() => handleArrangeWorkflow("horizontal")}>横向整理</button>
                  <button type="button" onClick={() => handleArrangeWorkflow("vertical")}>纵向整理</button>
                  <div className="auxiliary-color-controls">
                    <div className="auxiliary-color-title">颜色设置</div>
                    <div className="auxiliary-color-row">
                      <span>线条</span>
                      <input
                        type="color"
                        value={canvasTheme.lineColor}
                        onInput={(event) => setCanvasTheme((theme) => ({ ...theme, lineColor: event.currentTarget.value }))}
                        onChange={(event) => setCanvasTheme((theme) => ({ ...theme, lineColor: event.currentTarget.value }))}
                      />
                      <button type="button" className="auxiliary-color-reset" onClick={() => setCanvasTheme((theme) => ({ ...theme, lineColor: DEFAULT_CANVAS_THEME.lineColor }))} aria-label="恢复线条默认颜色">
                        <RotateCcw size={13} />
                      </button>
                    </div>
                    <div className="auxiliary-color-row">
                      <span>起止区域</span>
                      <input
                        type="color"
                        value={canvasTheme.terminalColor}
                        onInput={(event) => setCanvasTheme((theme) => ({ ...theme, terminalColor: event.currentTarget.value }))}
                        onChange={(event) => setCanvasTheme((theme) => ({ ...theme, terminalColor: event.currentTarget.value }))}
                      />
                      <button type="button" className="auxiliary-color-reset" onClick={() => setCanvasTheme((theme) => ({ ...theme, terminalColor: DEFAULT_CANVAS_THEME.terminalColor }))} aria-label="恢复起止区域默认颜色">
                        <RotateCcw size={13} />
                      </button>
                    </div>
                    <div className="auxiliary-color-row">
                      <span>选中边框</span>
                      <input
                        type="color"
                        value={canvasTheme.selectedColor}
                        onInput={(event) => setCanvasTheme((theme) => ({ ...theme, selectedColor: event.currentTarget.value }))}
                        onChange={(event) => setCanvasTheme((theme) => ({ ...theme, selectedColor: event.currentTarget.value }))}
                      />
                      <button type="button" className="auxiliary-color-reset" onClick={() => setCanvasTheme((theme) => ({ ...theme, selectedColor: DEFAULT_CANVAS_THEME.selectedColor }))} aria-label="恢复选中边框默认颜色">
                        <RotateCcw size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
            <button className="toolbar-button icon-only" type="button" onClick={openRunPanel} aria-label="Debug console">
              <TerminalSquare size={16} />
            </button>
            <button className="toolbar-button icon-only primary-ish" type="button" onClick={handlePublishWorkflow} aria-label="发布" disabled={saving || publishing || running || !workflow}>
              <Rocket size={16} />
            </button>
            <button className="toolbar-button icon-only" type="button" onClick={() => setVersionHistoryOpen(true)} aria-label="版本历史">
              <History size={16} />
            </button>
            <Link className="toolbar-button icon-only" to="/workflows" aria-label="返回">
              <ArrowLeft size={16} />
            </Link>
          </div>
          <section className="canvas-panel embedded">
            <div className="canvas-body">
              <WorkflowCanvas
                workflow={workflow}
                selectedNodeId={selectedNode?.id || null}
                executedNodeIds={tracedNodeIds}
                nodeRunStates={nodeRunStates}
                editable={!running}
                locked={running}
                nodePositions={nodePositions}
                onSelectNode={openNodeInspector}
                onNodePositionChange={handleNodePositionChange}
                onConnectNodes={handleConnectNodes}
                onDisconnectNodes={handleDisconnectNodes}
                onDuplicateNode={handleDuplicateNode}
                onDeleteNode={handleDeleteNode}
                onOpenAddNode={(nodeId, targetNodeId = null) => {
                  setNodeAddSourceId((current) => (current === nodeId && nodeAddTargetId === targetNodeId ? null : nodeId));
                  setNodeAddTargetId((current) => (nodeAddSourceId === nodeId && current === targetNodeId ? null : targetNodeId));
                  setNodeAddQuery("");
                }}
                onPaneClick={() => {
                  setNodeAddSourceId(null);
                  setNodeAddTargetId(null);
                  setAuxiliaryMenuOpen(false);
                }}
                addMenuSourceId={nodeAddSourceId}
                addMenuTargetId={nodeAddTargetId}
                fitViewSignal={fitViewSignal}
                addNodeMenu={
                  <NodeAddPopover
                    nodeTypes={nodeTypes}
                    query={nodeAddQuery}
                    onQueryChange={setNodeAddQuery}
                    onSelect={(type) => handleAddNode(type, nodeAddSourceId, nodeAddTargetId)}
                  />
                }
              />
            </div>
          </section>
          {inspectorOpen ? (
          <aside className="inspector embedded">
            <div className="inspector-shell-header">
              <span>
                {tab === "run" ? <Activity size={15} /> : <ListTree size={15} />}
                {tab === "run" ? "Debug" : "Node settings"}
              </span>
              <button className="inspector-close" type="button" onClick={() => setInspectorOpen(false)} aria-label="关闭右侧面板">
                <X size={15} />
              </button>
            </div>
            {tab === "detail" ? (
              <NodeInspector
                node={selectedNode}
                workflow={workflow}
                trace={selectedNodeTrace}
                editable
                plugins={plugins}
                nodeTypes={nodeTypes}
                llmProfiles={llmSettings?.profiles || []}
                onUpdateNode={updateWorkflowNode}
                onUpdateWorkflow={updateWorkflowDefinition}
              />
            ) : null}
            {tab === "run" ? (
              <RunPanelFixed
                inputFields={inputFields}
                runInputs={runInputs}
                submittedInputs={submittedRunInputs}
                messages={debugMessages}
                setRunInputs={setRunInputs}
                onRun={handleRun}
                onStop={handleStopRun}
                onReset={handleResetRunInputs}
                onSelectNode={selectNodeById}
                running={running}
                result={runResult}
                nodeRunStates={nodeRunStates}
                assistantOutput={assistantOutput}
                runStartedAt={runStartedAt}
                durationMs={durationMs}
                selectedNodeId={selectedNode?.id || null}
              />
            ) : null}
          </aside>
          ) : null}
        </div>
      ) : (
        <div className="empty-state">加载中...</div>
      )}
      {versionHistoryOpen ? <VersionHistoryDialog summary={summary} workflow={workflow} onClose={() => setVersionHistoryOpen(false)} /> : null}
    </div>
  );
}

function loadCanvasTheme(): CanvasTheme {
  try {
    const raw = window.localStorage.getItem("mod_workflow_canvas_theme");
    if (!raw) return DEFAULT_CANVAS_THEME;
    const parsed = JSON.parse(raw) as Partial<CanvasTheme>;
    const storedTheme = {
      lineColor: isHexColor(parsed.lineColor) ? parsed.lineColor : DEFAULT_CANVAS_THEME.lineColor,
      terminalColor: isHexColor(parsed.terminalColor) ? parsed.terminalColor : DEFAULT_CANVAS_THEME.terminalColor,
      selectedColor: isHexColor(parsed.selectedColor) ? parsed.selectedColor : DEFAULT_CANVAS_THEME.selectedColor
    };
    if (
      (storedTheme.lineColor === LEGACY_MUTED_CANVAS_THEME.lineColor &&
        storedTheme.terminalColor === LEGACY_MUTED_CANVAS_THEME.terminalColor &&
        storedTheme.selectedColor === LEGACY_MUTED_CANVAS_THEME.selectedColor) ||
      (storedTheme.lineColor === LEGACY_ALL_BLUE_CANVAS_THEME.lineColor &&
        storedTheme.terminalColor === LEGACY_ALL_BLUE_CANVAS_THEME.terminalColor &&
        storedTheme.selectedColor === LEGACY_ALL_BLUE_CANVAS_THEME.selectedColor)
    ) {
      return DEFAULT_CANVAS_THEME;
    }
    return storedTheme;
  } catch {
    return DEFAULT_CANVAS_THEME;
  }
}

function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
}

function canvasThemeStyle(theme: CanvasTheme): CSSProperties {
  return {
    "--workflow-line-color": theme.lineColor,
    "--workflow-terminal-color": theme.terminalColor,
    "--workflow-selected-color": theme.selectedColor
  } as CSSProperties;
}

function VersionHistoryDialog({
  summary,
  workflow,
  onClose
}: {
  summary: WorkflowSummary | null;
  workflow: WorkflowDefinition | null;
  onClose: () => void;
}) {
  return (
    <div className="workflow-create-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="workflow-dialog-modal version-history-modal" role="dialog" aria-modal="true" aria-label="版本历史" onMouseDown={(event) => event.stopPropagation()}>
        <div className="workflow-dialog-heading">
          <b>版本历史</b>
          <p>{workflow?.name || summary?.name || "Current workflow"}</p>
        </div>
        <div className="version-history-list">
          <div>
            <span>v{summary?.version || 1}</span>
            <b>{statusText(summary?.status || "draft")}</b>
            <em>{formatDateTime(summary?.updated_at) || "当前版本"}</em>
          </div>
        </div>
        <div className="workflow-dialog-actions">
          <button className="toolbar-button icon-only" type="button" onClick={onClose} aria-label="关闭">
            <X size={16} />
          </button>
        </div>
      </section>
    </div>
  );
}

function NodeAddPopover({
  nodeTypes,
  query,
  onQueryChange,
  onSelect
}: {
  nodeTypes: NodeTypeSummary[];
  query: string;
  onQueryChange: (value: string) => void;
  onSelect: (type: string) => void;
}) {
  const cleanQuery = query.trim().toLowerCase();
  const options = buildNodeTypeOptions(nodeTypes)
    .filter((item) => item.type !== "start")
    .filter((item) => {
      if (!cleanQuery) return true;
      return item.type.toLowerCase().includes(cleanQuery) || item.label.toLowerCase().includes(cleanQuery);
    });

  return (
    <div className="node-add-popover">
      <label className="node-add-search">
        <Search size={14} />
        <input value={query} autoFocus onChange={(event) => onQueryChange(event.target.value)} placeholder="搜索节点" />
      </label>
      <div className="node-add-list">
        {options.length ? (
          options.map((item) => {
            const Icon = nodeTypeIcon(item.type);
            return (
              <button key={item.type} type="button" onClick={() => onSelect(item.type)}>
                <span className={`node-add-option-icon ${nodeVisualClass(item.type)}`}>
                  <Icon size={14} />
                </span>
                <span>{item.label}</span>
                <em>{item.type}</em>
              </button>
            );
          })
        ) : (
          <div className="node-add-empty">暂无节点</div>
        )}
      </div>
    </div>
  );
}

function NodeInspector({
  node,
  workflow,
  trace,
  editable,
  plugins,
  nodeTypes,
  llmProfiles,
  onUpdateNode,
  onUpdateWorkflow
}: {
  node: WorkflowNode | null;
  workflow: WorkflowDefinition;
  trace: NodeTrace | null;
  editable: boolean;
  plugins: PluginSummary[];
  nodeTypes: NodeTypeSummary[];
  llmProfiles: LlmProfileSettings[];
  onUpdateNode: (nodeId: string, patch: Partial<WorkflowNode>) => void;
  onUpdateWorkflow: (patch: Partial<WorkflowDefinition>) => void;
}) {
  if (!node) {
    return <div className="empty-state soft" />;
  }
  const typeOptions = buildNodeTypeOptions(nodeTypes, node.type).filter((item) => item.type !== "start" || node.type === "start");
  const variableOptions = buildVariableOptions(workflow, node, nodeTypes);
  const NodeIcon = nodeTypeIcon(node.type);

  return (
    <div className="panel-scroll node-detail">
      <div className="node-inspector-header">
        <span className={`node-inspector-icon ${nodeVisualClass(node.type)}`}>
          <NodeIcon size={18} />
        </span>
        <div className="node-inspector-title">
          <h3>{node.name}</h3>
          <p>
            <span>{nodeTypeLabel(node.type, nodeTypes)}</span>
            <em>{node.id}</em>
          </p>
        </div>
      </div>
      <section className="node-basic-editor">
        <div className="debug-section-title">
          <span>
            <Pencil size={16} />
            节点设置
          </span>
        </div>
        <label>
          <span>节点名称</span>
          <input value={node.name} onChange={(event) => onUpdateNode(node.id, { name: event.target.value })} />
        </label>
        <label>
          <span>节点类型</span>
          <select
            value={node.type}
            disabled={!editable || node.type === "start"}
            onChange={(event) => {
              const nextType = event.target.value;
              if (nextType === "start") return;
              onUpdateNode(node.id, {
                type: nextType,
                inputs: defaultNodeInputs(nextType),
                config: defaultNodeConfig(nextType)
              });
            }}
          >
            {typeOptions.map((item) => (
              <option key={item.type} value={item.type}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </section>
      <NodeConfigForm node={node} workflow={workflow} plugins={plugins} nodeTypes={nodeTypes} llmProfiles={llmProfiles} onUpdateNode={onUpdateNode} onUpdateWorkflow={onUpdateWorkflow} />
        {node.type !== "start" ? (
          <EdgeConditionEditor workflow={workflow} node={node} variableOptions={variableOptions} onUpdateWorkflow={onUpdateWorkflow} />
        ) : null}
      <div className="info-grid node-meta-hidden">
        <span>节点类型</span>
        <b>{nodeTypeLabel(node.type, nodeTypes)}</b>
        <span>连接方式</span>
        <b>Canvas connection</b>
      </div>
      {trace ? (
        <section className="node-run-snapshot">
          <div>
            <CheckCircle2 size={15} />
            <span>Executed</span>
          </div>
          <ValueList value={trace.output} compact />
        </section>
      ) : null}
    </div>
  );
}

function NodeFieldSummary({ node }: { node: WorkflowNode }) {
  const inputCount = Object.keys(node.inputs || {}).length;
  const configCount = Object.keys(node.config || {}).length;
  const hasRunIf = Boolean(node.run_if && Object.keys(node.run_if).length);

  return (
    <section className="node-field-summary">
      <div>
        <span>入参映射</span>
        <b>{inputCount} items</b>
      </div>
      <div>
        <span>节点配置</span>
        <b>{configCount} items</b>
      </div>
      <div>
        <span>运行条件</span>
        <b>{hasRunIf ? "Configured" : "Not configured"}</b>
      </div>
    </section>
  );
}

function EdgeConditionEditor({
  workflow,
  node,
  variableOptions,
  onUpdateWorkflow
}: {
  workflow: WorkflowDefinition;
  node: WorkflowNode;
  variableOptions: VariableOption[];
  onUpdateWorkflow: (patch: Partial<WorkflowDefinition>) => void;
}) {
  const incomingEdges = ensureWorkflowEdges(workflow).filter((edge) => edge.target === node.id);
  if (!incomingEdges.length) {
    return null;
  }

  function commit(edge: WorkflowEdge, operator: string, ref: string, expected: unknown) {
    const condition = buildConditionRule(operator, ref, expected);
    const edges = ensureWorkflowEdges(workflow).map((item) => (sameWorkflowEdge(item, edge) ? { ...item, condition } : item));
    onUpdateWorkflow({ edges, nodes: syncNodesWithEdges(workflow.nodes, edges) });
  }

  const hasCondition = incomingEdges.some((edge) => edge.condition);

  return (
    <NodeSection title="连线条件" defaultOpen={hasCondition} className="edge-condition-editor">
      {incomingEdges.map((edge) => {
        const condition = edge.condition || null;
        const operator = conditionOperator(condition);
        const ref = stringValue(condition?.ref);
        const expected = conditionExpected(condition);
        const sourceName = workflow.nodes.find((item) => item.id === edge.source)?.name || edge.source;
        return (
          <div key={edge.id || `${edge.source}->${edge.target}`} className="edge-condition-row">
            <span>{sourceName}</span>
            <SelectField label="条件" value={operator} options={["none", "truthy", ...CONDITION_OPERATORS]} onChange={(next) => commit(edge, next, ref, expected)} />
            {operator !== "none" ? (
              <ExpressionField label="引用变量" value={ref} options={variableOptions} onChange={(next) => commit(edge, operator, next, expected)} placeholder={`nodes.${edge.source}.matched`} />
            ) : null}
            {operator !== "none" && operator !== "truthy" && operator !== "exists" && operator !== "not_exists" ? (
              <JsonValueField label="Expected value" value={expected} onChange={(next) => commit(edge, operator, ref, next)} compact />
            ) : null}
          </div>
        );
      })}
    </NodeSection>
  );
}

function ValueList({ value, compact = false }: { value: unknown; compact?: boolean }) {
  const entries: [string, unknown][] = isRecord(value) ? Object.entries(value) : [["value", value]];
  if (!entries.length) {
    return <div className="debug-empty compact">暂无数据</div>;
  }
  return (
    <div className={compact ? "value-list compact" : "value-list"}>
      {entries.map(([key, item]) => (
        <div key={key}>
          <span>{key}</span>
          <b>{formatDisplayValue(item)}</b>
        </div>
      ))}
    </div>
  );
}

function NodeConfigForm({
  node,
  workflow,
  plugins,
  nodeTypes,
  llmProfiles,
  onUpdateNode,
  onUpdateWorkflow
}: {
  node: WorkflowNode;
  workflow: WorkflowDefinition;
  plugins: PluginSummary[];
  nodeTypes: NodeTypeSummary[];
  llmProfiles: LlmProfileSettings[];
  onUpdateNode: (nodeId: string, patch: Partial<WorkflowNode>) => void;
  onUpdateWorkflow: (patch: Partial<WorkflowDefinition>) => void;
}) {
  const updateInputs = (inputs: Record<string, unknown>) => onUpdateNode(node.id, { inputs });
  const updateConfig = (config: Record<string, unknown>) => onUpdateNode(node.id, { config });
  const setInput = (key: string, value: unknown) => updateInputs({ ...node.inputs, [key]: value });
  const setConfig = (key: string, value: unknown) => updateConfig({ ...node.config, [key]: value });
  const variableOptions = useMemo(() => buildVariableOptions(workflow, node, nodeTypes), [workflow, node, nodeTypes]);

  return (
    <div className="node-config-form">
      <NodeSection title={nodeTypeLabel(node.type)}>
        <TypeSpecificFields
          node={node}
          workflow={workflow}
          plugins={plugins}
          llmProfiles={llmProfiles}
          variableOptions={variableOptions}
          setInput={setInput}
          setConfig={setConfig}
          updateInputs={updateInputs}
          updateConfig={updateConfig}
          onUpdateWorkflow={onUpdateWorkflow}
        />
      </NodeSection>

      {node.type !== "start" && node.type !== "output" ? (
      <NodeSection title="输入映射" defaultOpen={false}>
        <div className="node-form-title">
          <b>输入映射</b>
        </div>
        <MappingEditor value={node.inputs} onChange={updateInputs} keyPlaceholder="Input key" valuePlaceholder="inputs.query / nodes.xxx.output" valueOptions={variableOptions} />
      </NodeSection>
      ) : null}

      {node.type !== "start" ? <RunIfEditor value={node.run_if || null} variableOptions={variableOptions} onChange={(runIf) => onUpdateNode(node.id, { run_if: runIf })} /> : null}
      {node.type !== "start" ? <NodePolicyEditor node={node} onUpdateNode={onUpdateNode} /> : null}
    </div>
  );
}

function NodeSection({
  title,
  children,
  defaultOpen = true,
  className = ""
}: {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);

  useEffect(() => {
    setOpen(defaultOpen);
  }, [defaultOpen, title]);

  return (
    <details className={`node-section ${className}`} open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span>{title}</span>
        <ChevronDown className="node-section-chevron" size={15} />
      </summary>
      <div className="node-section-body">{children}</div>
    </details>
  );
}

function TypeSpecificFields({
  node,
  workflow,
  plugins,
  llmProfiles,
  variableOptions,
  setInput,
  setConfig,
  updateInputs,
  updateConfig,
  onUpdateWorkflow
}: {
  node: WorkflowNode;
  workflow: WorkflowDefinition;
  plugins: PluginSummary[];
  llmProfiles: LlmProfileSettings[];
  variableOptions: VariableOption[];
  setInput: (key: string, value: unknown) => void;
  setConfig: (key: string, value: unknown) => void;
  updateInputs: (inputs: Record<string, unknown>) => void;
  updateConfig: (config: Record<string, unknown>) => void;
  onUpdateWorkflow: (patch: Partial<WorkflowDefinition>) => void;
}) {
  if (node.type === "start") {
    return (
      <StartVariablesEditor
        workflow={workflow}
        node={node}
        onChange={(fields) => {
          const next = buildStartDefinition(fields);
          updateInputs(next.inputs);
          onUpdateWorkflow({ input_schema: next.inputSchema });
        }}
      />
    );
  }

  if (node.type === "template") {
    return (
      <>
        <TemplateVariables workflow={workflow} node={node} variableOptions={variableOptions} onChange={updateInputs} />
        <TextAreaField label="模板内容" value={stringValue(node.config.template)} rows={10} options={variableOptions} onChange={(value) => setConfig("template", value)} />
      </>
    );
  }

  if (node.type === "llm") {
    const profileOptions = uniqueOptions([...llmProfiles.map((profile) => profile.key), stringValue(node.config.profile || "quality")]);
    return (
      <>
        <ExpressionField label="Prompt" value={node.inputs.prompt} options={variableOptions} onChange={(value) => setInput("prompt", value)} placeholder="nodes.compose_prompt.text" />
        <TextAreaField label="System prompt" value={stringValue(node.config.system_prompt)} rows={5} options={variableOptions} onChange={(value) => setConfig("system_prompt", value)} />
        <div className="node-form-grid two">
          <SelectField label="模型配置" value={stringValue(node.config.profile || "quality")} options={profileOptions} onChange={(value) => setConfig("profile", value)} allowCustom />
          <NumberField label="温度 temperature" value={numberValue(node.config.temperature, 0.2)} step={0.1} onChange={(value) => setConfig("temperature", value)} />
          <TextField label="Model" value={stringValue(node.config.model)} onChange={(value) => setConfig("model", value)} placeholder="Default from settings" />
          <NumberField label="Memory count" value={numberValue(node.config.max_memory_messages, 8)} onChange={(value) => setConfig("max_memory_messages", Math.max(1, value))} />
          <TextField label="Memory roles" value={stringValue(node.config.memory_roles || "user,assistant")} onChange={(value) => setConfig("memory_roles", value)} placeholder="user,assistant" />
          <TextField label="Include keywords" value={stringValue(node.config.memory_include_keywords)} onChange={(value) => setConfig("memory_include_keywords", value)} placeholder="comma separated" />
          <TextField label="Exclude keywords" value={stringValue(node.config.memory_exclude_keywords)} onChange={(value) => setConfig("memory_exclude_keywords", value)} placeholder="comma separated" />
          <ToggleField label="Memory" checked={node.config.memory_enabled !== false} onChange={(value) => setConfig("memory_enabled", value)} />
          <NumberField label="超时秒数" value={numberValue(node.config.timeout, 60)} onChange={(value) => setConfig("timeout", value)} />
        </div>
        <div className="node-toggle-row">
          <ToggleField label="流式输出" checked={node.config.stream !== false} onChange={(value) => setConfig("stream", value)} />
          <ToggleField label="同步到输出流" checked={Boolean(node.config.stream_to_output)} onChange={(value) => setConfig("stream_to_output", value)} />
        </div>
        <TextField label="流式输出路径" value={stringValue(node.config.stream_output_path)} onChange={(value) => setConfig("stream_output_path", value)} placeholder="result.analysis" />
      </>
    );
  }

  if (node.type === "memory") {
    return (
      <>
        <ExpressionField label="Conversation" value={node.inputs.conversation} options={variableOptions} onChange={(value) => setInput("conversation", value)} placeholder="meta.conversation" />
        <div className="node-form-grid two">
          <NumberField label="Window size" value={numberValue(node.config.window_size, 8)} onChange={(value) => setConfig("window_size", Math.max(1, value))} />
          <ToggleField label="Include summary" checked={node.config.include_summary !== false} onChange={(value) => setConfig("include_summary", value)} />
          <TextField label="Roles" value={stringValue(node.config.roles || "user,assistant")} onChange={(value) => setConfig("roles", value)} placeholder="user,assistant" />
          <TextField label="Include keywords" value={stringValue(node.config.include_keywords)} onChange={(value) => setConfig("include_keywords", value)} placeholder="comma separated" />
          <TextField label="Exclude keywords" value={stringValue(node.config.exclude_keywords)} onChange={(value) => setConfig("exclude_keywords", value)} placeholder="comma separated" />
          <NumberField label="Max chars" value={numberValue(node.config.max_message_chars, 0)} onChange={(value) => setConfig("max_message_chars", Math.max(0, value))} />
        </div>
      </>
    );
  }

  if (node.type === "http") {
    return (
      <>
        <div className="node-form-grid two">
          <SelectField label="请求方法" value={stringValue(node.config.method || "GET")} options={["GET", "POST", "PUT", "PATCH", "DELETE"]} onChange={(value) => setConfig("method", value)} />
          <NumberField label="超时秒数" value={numberValue(node.config.timeout, 30)} onChange={(value) => setConfig("timeout", value)} />
        </div>
        <TextField label="请求地址 URL" value={stringValue(node.config.url)} onChange={(value) => setConfig("url", value)} placeholder="https://..." />
        <ExpressionField label="认证 Token" value={node.inputs.auth_token} options={variableOptions} onChange={(value) => setInput("auth_token", value)} placeholder="nodes.start.token" />
        <MappingEditor value={objectValue(node.inputs.params ?? node.config.params)} onChange={(value) => setInput("params", value)} keyPlaceholder="Param key" valuePlaceholder="Fixed value or variable" valueOptions={variableOptions} />
        <MappingEditor value={objectValue(node.config.headers)} onChange={(value) => setConfig("headers", value)} keyPlaceholder="Header key" valuePlaceholder="Fixed value or variable" valueOptions={variableOptions} />
        <div className="node-form-grid two">
          <SelectField label="Body type" value={stringValue(node.config.body_type || "json")} options={["json", "none", "raw_binary"]} onChange={(value) => setConfig("body_type", value)} />
          <ToggleField label="TLS 校验" checked={node.config.verify !== false} onChange={(value) => setConfig("verify", value)} />
        </div>
        <MappingEditor value={objectValue(node.config.json ?? node.config.body)} onChange={(value) => setConfig("json", value)} keyPlaceholder="Field key" valuePlaceholder="Fixed value or variable" valueOptions={variableOptions} />
      </>
    );
  }

  if (node.type === "plugin") {
    const pluginOptions = uniqueOptions([...plugins.map((plugin) => plugin.key), ...plugins.map((plugin) => plugin.key.replace(/_plugin$/, ""))]);
    return (
      <>
        <SelectField label="插件名称" value={stringValue(node.config.plugin_name || node.config.name)} options={pluginOptions} onChange={(value) => setConfig("plugin_name", value)} allowCustom />
        <MappingEditor value={objectValue(node.config.plugin_config ?? extractPluginConfig(node.config))} onChange={(value) => setConfig("plugin_config", value)} keyPlaceholder="Config key" valuePlaceholder="Fixed value or variable" valueOptions={variableOptions} />
      </>
    );
  }

  if (node.type === "condition") {
    return (
      <>
        <ExpressionField label="实际值 actual" value={node.inputs.actual} options={variableOptions} onChange={(value) => setInput("actual", value)} placeholder="nodes.xxx.text" />
        <div className="node-form-grid two">
          <SelectField label="Operator" value={stringValue(node.config.operator || "equals")} options={CONDITION_OPERATORS} onChange={(value) => setConfig("operator", value)} />
          <JsonValueField label="期望值 value" value={node.config.value ?? ""} onChange={(value) => setConfig("value", value)} compact />
        </div>
      </>
    );
  }

  if (node.type === "output") {
    return (
      <>
        <OutputFieldsEditor
          workflow={workflow}
          node={node}
          variableOptions={variableOptions}
          onChange={(fields) => {
            const result = Object.fromEntries(fields.map((field) => [field.name, field.source]));
            const output = Object.fromEntries(fields.map((field) => [field.name, `nodes.${node.id}.result.${field.name}`]));
            updateInputs({ result });
            onUpdateWorkflow({ output });
          }}
        />
        <NumberField label="Stream chunk size" value={numberValue(node.config.stream_chunk_size, 80)} onChange={(value) => setConfig("stream_chunk_size", value)} />
        <TextField
          label="Stream text fields"
          value={Array.isArray(node.config.stream_keys) ? node.config.stream_keys.join(", ") : stringValue(node.config.stream_keys)}
          onChange={(value) => setConfig("stream_keys", value.split(/[,?]/).map((item) => item.trim()).filter(Boolean))}
          placeholder="text, message, answer, content"
        />
      </>
    );
  }

  if (node.type === "select") {
    return (
      <>
        <ListValueEditor label="候选结果 candidates" value={node.inputs.candidates ?? []} onChange={(value) => setInput("candidates", value)} valueOptions={variableOptions} />
        <JsonValueField label="默认结果 default" value={node.config.default ?? null} onChange={(value) => setConfig("default", value)} compact />
      </>
    );
  }

  if (node.type === "sub_workflow") {
    return (
      <>
        <TextField label="子工作流 ID" value={stringValue(node.config.workflow_id)} onChange={(value) => setConfig("workflow_id", value)} placeholder="workflow_id" />
        <MappingEditor value={objectValue(node.inputs.inputs)} onChange={(value) => setInput("inputs", value)} keyPlaceholder="Input key" valuePlaceholder="Fixed value or variable" valueOptions={variableOptions} />
        <MappingEditor value={objectValue(node.inputs.meta)} onChange={(value) => setInput("meta", value)} keyPlaceholder="Meta key" valuePlaceholder="Fixed value or variable" valueOptions={variableOptions} />
      </>
    );
  }

  if (node.type === "foreach") {
    return (
      <>
        <ExpressionField label="循环列表 items" value={node.inputs.items} options={variableOptions} onChange={(value) => setInput("items", value)} placeholder="nodes.xxx.items" />
        <MappingEditor value={objectValue(node.inputs.base_inputs)} onChange={(value) => setInput("base_inputs", value)} keyPlaceholder="Input key" valuePlaceholder="Fixed value or variable" valueOptions={variableOptions} />
        <div className="node-form-grid two">
          <TextField label="子工作流 ID" value={stringValue(node.config.workflow_id)} onChange={(value) => setConfig("workflow_id", value)} placeholder="workflow_id" />
          <NumberField label="Max iterations" value={numberValue(node.config.max_iterations, 20)} onChange={(value) => setConfig("max_iterations", Math.max(0, value))} />
          <TextField label="Item key" value={stringValue(node.config.item_key || "item")} onChange={(value) => setConfig("item_key", value)} placeholder="item" />
          <TextField label="Index key" value={stringValue(node.config.index_key || "index")} onChange={(value) => setConfig("index_key", value)} placeholder="index" />
        </div>
        <ToggleField label="Continue on error" checked={Boolean(node.config.continue_on_error)} onChange={(value) => setConfig("continue_on_error", value)} />
      </>
    );
  }

  if (node.type === "code") {
    return (
      <>
        <SelectField label="动作 action" value={stringValue(node.config.action)} options={["", "read_json_file", "parse_json_text", "ensure_navigation_candidates"]} onChange={(value) => setConfig("action", value)} />
        <TextField label="文件路径 path" value={stringValue(node.config.path)} onChange={(value) => setConfig("path", value)} placeholder="workflows/..." />
        <NumberField label="最少候选数" value={numberValue(node.config.min_candidates, 2)} onChange={(value) => setConfig("min_candidates", value)} />
      </>
    );
  }

  if (node.type === "document_parse" || node.type === "batch_document_parse") {
    return (
      <>
        <TextField label="解析服务 base_url" value={stringValue(node.config.base_url)} onChange={(value) => setConfig("base_url", value)} placeholder="http://172.16.123.205:8004" />
        <div className="node-form-grid two">
          <NumberField label="超时秒数" value={numberValue(node.config.timeout, 60)} onChange={(value) => setConfig("timeout", value)} />
          <NumberField label="Max wait seconds" value={numberValue(node.config.max_wait_seconds, 120)} onChange={(value) => setConfig("max_wait_seconds", value)} />
          <ToggleField label="启用 OCR" checked={node.config.enable_ocr !== false} onChange={(value) => setConfig("enable_ocr", value)} />
          <ToggleField label="启用表格" checked={Boolean(node.config.enable_tables)} onChange={(value) => setConfig("enable_tables", value)} />
        </div>
        <TextField label="保存目录 save_dir" value={stringValue(node.config.save_dir)} onChange={(value) => setConfig("save_dir", value)} placeholder=".runtime/..." />
      </>
    );
  }

  if (node.type === "file_warning_prepare") {
    return null;
  }

  return (
    <>
      <MappingEditor value={node.inputs} onChange={updateInputs} keyPlaceholder="Input key" valuePlaceholder="Reference expression or JSON value" valueOptions={variableOptions} />
    </>
  );
}

type OutputField = {
  name: string;
  source: string;
};

function StartVariablesEditor({
  workflow,
  onChange
}: {
  workflow: WorkflowDefinition;
  node: WorkflowNode;
  onChange: (fields: WorkflowInputField[]) => void;
}) {
  const fields = buildStartFields(workflow);

  function commit(nextFields: WorkflowInputField[]) {
    onChange(nextFields);
  }

  function updateField(index: number, patch: Partial<WorkflowInputField>) {
    commit(fields.map((field, itemIndex) => (itemIndex === index ? { ...field, ...patch } : field)));
  }

  function addField() {
    commit([...fields, { name: nextFieldName(fields), type: "string", description: "", required: true }]);
  }

  function removeField(index: number) {
    commit(fields.filter((_, itemIndex) => itemIndex !== index));
  }

  return (
    <div className="workflow-input-builder embedded-builder">
      <div className="workflow-create-heading compact">
        <div>
          <b>输入变量</b>
        </div>
        <button type="button" onClick={addField}>
          <Plus size={14} />
          添加变量
        </button>
      </div>
      {fields.length ? (
        <div className="workflow-input-rows">
          {fields.map((field, index) => (
            <div key={`start-input-${index}`} className="workflow-input-row">
              <input value={field.name} onChange={(event) => updateField(index, { name: cleanVariableName(event.target.value) })} placeholder="变量名，例如 query" />
              <select value={field.type} onChange={(event) => updateField(index, { type: event.target.value as WorkflowInputField["type"] })}>
                {INPUT_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {typeLabel(type)}
                  </option>
                ))}
              </select>
              <input value={field.description || ""} onChange={(event) => updateField(index, { description: event.target.value })} placeholder="说明" />
              <label>
                <input type="checkbox" checked={field.required} onChange={(event) => updateField(index, { required: event.target.checked })} />
                <span>必填</span>
              </label>
              <button type="button" onClick={() => removeField(index)} aria-label="删除变量">
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="debug-empty">暂无输入变量</div>
      )}
    </div>
  );
}

function OutputFieldsEditor({
  workflow,
  node,
  variableOptions,
  onChange
}: {
  workflow: WorkflowDefinition;
  node: WorkflowNode;
  variableOptions: VariableOption[];
  onChange: (fields: OutputField[]) => void;
}) {
  const fields = buildOutputFields(node);
  const options = variableOptions;
  const suggestedFields = fields.length ? fields : defaultOutputFieldsForNode(workflow, node);

  useEffect(() => {
    if (!fields.length && suggestedFields.length) {
      onChange(suggestedFields);
    }
  }, [fields.length, onChange, suggestedFields]);

  function commit(nextFields: OutputField[]) {
    onChange(nextFields.map((field) => ({ name: cleanVariableName(field.name), source: field.source.trim() })).filter((field) => field.name));
  }

  function updateField(index: number, patch: Partial<OutputField>) {
    commit(fields.map((field, itemIndex) => (itemIndex === index ? { ...field, ...patch } : field)));
  }

  function addField() {
    commit([...fields, { name: nextOutputName(fields), source: options[0]?.value || "" }]);
  }

  function removeField(index: number) {
    commit(fields.filter((_, itemIndex) => itemIndex !== index));
  }

  return (
    <div className="workflow-input-builder embedded-builder">
      <div className="workflow-create-heading compact">
        <div>
          <b>输出字段</b>
        </div>
        <button type="button" onClick={addField}>
          <Plus size={14} />
          添加输出
        </button>
      </div>
      {suggestedFields.length ? (
        <div className="workflow-output-rows">
          {suggestedFields.map((field, index) => (
            <div key={`output-field-${index}`} className="workflow-output-row">
              <input value={field.name} onChange={(event) => updateField(index, { name: cleanVariableName(event.target.value) })} placeholder="返回字段" />
              <VariableInput value={field.source} options={options} onChange={(source) => updateField(index, { source })} placeholder="Select a variable" />
              <button type="button" onClick={() => removeField(index)} aria-label="删除输出">
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="debug-empty">暂无输出字段</div>
      )}
    </div>
  );
}

function TemplateVariables({ workflow, node, variableOptions, onChange }: { workflow: WorkflowDefinition; node: WorkflowNode; variableOptions: VariableOption[]; onChange: (inputs: Record<string, unknown>) => void }) {
  const variables = extractTemplateVariables(stringValue(node.config.template));
  if (!variables.length) {
    return null;
  }
  return (
    <div className="template-variable-list">
      <span>模板变量映射</span>
      {variables.map((name) => (
        <ExpressionField
          key={name}
          label={name}
          value={node.inputs[name]}
          options={variableOptions}
          onChange={(value) => onChange({ ...node.inputs, [name]: value })}
          placeholder={suggestReference(workflow, name)}
        />
      ))}
    </div>
  );
}

function MappingEditor({
  value,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
  valueOptions = []
}: {
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  keyPlaceholder: string;
  valuePlaceholder: string;
  valueOptions?: VariableOption[];
}) {
  const entries = Object.entries(value || {});
  const cleanOptions = useMemo(() => dedupeVariableOptions(valueOptions), [valueOptions]);

  function renameKey(oldKey: string, newKey: string) {
    const cleanKey = newKey.trim();
    if (!cleanKey || cleanKey === oldKey) return;
    const next: Record<string, unknown> = {};
    entries.forEach(([key, item]) => {
      next[key === oldKey ? cleanKey : key] = item;
    });
    onChange(next);
  }

  function setValue(key: string, item: unknown) {
    onChange({ ...value, [key]: item });
  }

  function removeKey(key: string) {
    const next = { ...value };
    delete next[key];
    onChange(next);
  }

  function addRow() {
    let index = entries.length + 1;
    let key = `field_${index}`;
    while (Object.prototype.hasOwnProperty.call(value, key)) {
      index += 1;
      key = `field_${index}`;
    }
    onChange({ ...value, [key]: "" });
  }

  return (
    <div className="mapping-editor">
      {entries.map(([key, item]) => (
        <div key={key} className="mapping-row">
          <input defaultValue={key} placeholder={keyPlaceholder} onBlur={(event) => renameKey(key, event.target.value)} />
          {isRecord(item) || Array.isArray(item) ? (
            <textarea
              value={formatEditableValue(item)}
              placeholder={valuePlaceholder}
              onChange={(event) => setValue(key, parseEditableValue(event.target.value))}
              rows={4}
            />
          ) : (
            <VariableInput
              className="mapping-value-input"
              value={formatEditableValue(item)}
              options={cleanOptions}
              placeholder={valuePlaceholder}
              onChange={(nextValue) => setValue(key, parseEditableValue(nextValue))}
            />
          )}
          <button type="button" onClick={() => removeKey(key)} aria-label="删除映射">
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button className="add-row-button" type="button" onClick={addRow}>
        <Plus size={14} />
        添加映射
      </button>
    </div>
  );
}

function ListValueEditor({
  label,
  value,
  onChange,
  valueOptions = []
}: {
  label: string;
  value: unknown;
  onChange: (value: unknown[]) => void;
  valueOptions?: VariableOption[];
}) {
  const items = Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value];
  const cleanOptions = useMemo(() => dedupeVariableOptions(valueOptions), [valueOptions]);

  function updateItem(index: number, nextValue: string) {
    onChange(items.map((item, itemIndex) => (itemIndex === index ? parseEditableValue(nextValue) : item)));
  }

  function removeItem(index: number) {
    onChange(items.filter((_, itemIndex) => itemIndex !== index));
  }

  function addItem() {
    onChange([...items, cleanOptions[0]?.value || ""]);
  }

  return (
    <div className="list-value-editor">
      <span>{label}</span>
      {items.map((item, index) => (
        <div key={index} className="list-value-row">
          <VariableInput
            value={formatEditableValue(item)}
            options={cleanOptions}
            onChange={(nextValue) => updateItem(index, nextValue)}
            placeholder="nodes.xxx.result"
          />
          <button type="button" onClick={() => removeItem(index)} aria-label="Remove item">
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button className="add-row-button" type="button" onClick={addItem}>
        <Plus size={14} />
        娣诲姞
      </button>
    </div>
  );
}

function RunIfEditor({ value, variableOptions, onChange }: { value: Record<string, unknown> | null; variableOptions: VariableOption[]; onChange: (value: Record<string, unknown> | null) => void }) {
  const operator = conditionOperator(value);
  const expected = conditionExpected(value);
  const ref = stringValue(value?.ref);

  function commit(nextOperator = operator, nextRef = ref, nextExpected: unknown = expected) {
    onChange(buildConditionRule(nextOperator, nextRef, nextExpected));
  }

  return (
    <NodeSection title="运行条件" defaultOpen={operator !== "none"}>
      <div className="node-form-grid two">
        <SelectField label="条件类型" value={operator} options={["none", "truthy", ...CONDITION_OPERATORS]} onChange={(next) => commit(next)} />
        <ExpressionField label="引用变量 ref" value={ref} options={variableOptions} onChange={(next) => commit(operator, stringValue(next), expected)} placeholder="nodes.xxx.matched" />
      </div>
      {operator !== "none" && operator !== "truthy" && operator !== "exists" && operator !== "not_exists" ? (
        <JsonValueField label="Expected value" value={expected} onChange={(next) => commit(operator, ref, next)} compact />
      ) : null}
    </NodeSection>
  );
}

function NodePolicyEditor({ node, onUpdateNode }: { node: WorkflowNode; onUpdateNode: (nodeId: string, patch: Partial<WorkflowNode>) => void }) {
  const retry = isRecord(node.retry) ? node.retry : {};
  const maxAttempts = numberValue(retry.max_attempts, 1);
  const intervalSeconds = numberValue(retry.interval_seconds, 0);
  const timeoutSeconds = numberValue(node.timeout_seconds, 0);
  const policy = stringValue(node.on_error || "stop");

  function setRetry(patch: Record<string, unknown>) {
    onUpdateNode(node.id, { retry: { ...retry, ...patch } });
  }

  function setPolicy(value: string) {
    onUpdateNode(node.id, { on_error: value === "stop" ? null : value });
  }

  return (
    <NodeSection title="异常策略" defaultOpen={policy !== "stop" || maxAttempts > 1 || intervalSeconds > 0 || timeoutSeconds > 0}>
      <div className="node-form-grid two">
        <SelectField label="失败处理" value={policy} options={["stop", "skip", "continue"]} onChange={setPolicy} />
        <NumberField label="重试次数" value={maxAttempts} onChange={(value) => setRetry({ max_attempts: Math.max(1, Math.floor(value)) })} />
        <NumberField label="Retry interval" value={intervalSeconds} step={0.5} onChange={(value) => setRetry({ interval_seconds: Math.max(0, value) })} />
        <NumberField label="超时秒数" value={timeoutSeconds} onChange={(value) => onUpdateNode(node.id, { timeout_seconds: value > 0 ? value : null })} />
      </div>
    </NodeSection>
  );
}

function TextField({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string }) {
  return (
    <label className="node-form-field">
      <span>{label}</span>
      <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
    </label>
  );
}

function VariableInput({
  value,
  options = [],
  onChange,
  placeholder,
  className
}: {
  value: string;
  options?: VariableOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const cleanOptions = useMemo(() => dedupeVariableOptions(options), [options]);
  const cursor = inputRef.current?.selectionStart ?? value.length;
  const triggerIndex = findVariableTrigger(value, cursor);
  const query = triggerIndex >= 0 ? value.slice(triggerIndex + 1, cursor).toLowerCase() : "";
  const visibleOptions = useMemo(() => {
    const filtered = query
      ? cleanOptions.filter((option) => variableSearchText(option).includes(query))
      : cleanOptions;
    return filtered.slice(0, 40);
  }, [cleanOptions, query]);
  const menuOpen = open && triggerIndex >= 0 && visibleOptions.length > 0;

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  function syncMenu(nextValue = value, nextCursor = inputRef.current?.selectionStart ?? nextValue.length) {
    setOpen(findVariableTrigger(nextValue, nextCursor) >= 0);
  }

  function selectOption(option: VariableOption) {
    const currentCursor = inputRef.current?.selectionStart ?? value.length;
    const currentTrigger = findVariableTrigger(value, currentCursor);
    const insertValue = option.value;
    const nextValue =
      currentTrigger >= 0
        ? `${value.slice(0, currentTrigger)}${insertValue}${value.slice(currentCursor)}`
        : insertValue;
    onChange(nextValue);
    setOpen(false);
    requestAnimationFrame(() => {
      const nextCursor = currentTrigger >= 0 ? currentTrigger + insertValue.length : insertValue.length;
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(nextCursor, nextCursor);
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!menuOpen) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, visibleOptions.length - 1));
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      selectOption(visibleOptions[activeIndex] || visibleOptions[0]);
    }
    if (event.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="variable-input-wrap">
      <input
        ref={inputRef}
        className={className}
        value={value}
        placeholder={placeholder}
        onChange={(event) => {
          const nextValue = event.target.value;
          onChange(nextValue);
          syncMenu(nextValue, event.target.selectionStart ?? nextValue.length);
        }}
        onClick={() => syncMenu()}
        onFocus={() => syncMenu()}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={handleKeyDown}
      />
      {menuOpen ? (
        <div className="variable-picker">
          {visibleOptions.map((option, index) => (
            <Fragment key={option.value}>
              {index === 0 || visibleOptions[index - 1].groupLabel !== option.groupLabel ? (
                <div className="variable-picker-group-title">{option.groupLabel}</div>
              ) : null}
              <button
                className={index === activeIndex ? "active" : ""}
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  selectOption(option);
                }}
              >
                <span>{option.fieldLabel}</span>
                <b>{option.field}</b>
                <em>{option.value}</em>
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function VariableTextArea({
  value,
  options = [],
  rows,
  onChange
}: {
  value: string;
  options?: VariableOption[];
  rows: number;
  onChange: (value: string) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const cleanOptions = useMemo(() => dedupeVariableOptions(options), [options]);
  const cursor = textareaRef.current?.selectionStart ?? value.length;
  const triggerIndex = findVariableTrigger(value, cursor);
  const query = triggerIndex >= 0 ? value.slice(triggerIndex + 1, cursor).toLowerCase() : "";
  const visibleOptions = useMemo(() => {
    const filtered = query
      ? cleanOptions.filter((option) => variableSearchText(option).includes(query))
      : cleanOptions;
    return filtered.slice(0, 40);
  }, [cleanOptions, query]);
  const menuOpen = open && triggerIndex >= 0 && visibleOptions.length > 0;

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  function syncMenu(nextValue = value, nextCursor = textareaRef.current?.selectionStart ?? nextValue.length) {
    setOpen(findVariableTrigger(nextValue, nextCursor) >= 0);
  }

  function selectOption(option: VariableOption) {
    const currentCursor = textareaRef.current?.selectionStart ?? value.length;
    const currentTrigger = findVariableTrigger(value, currentCursor);
    const insertValue = `{{#${option.value}#}}`;
    const nextValue =
      currentTrigger >= 0
        ? `${value.slice(0, currentTrigger)}${insertValue}${value.slice(currentCursor)}`
        : insertValue;
    onChange(nextValue);
    setOpen(false);
    requestAnimationFrame(() => {
      const nextCursor = currentTrigger >= 0 ? currentTrigger + insertValue.length : insertValue.length;
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextCursor, nextCursor);
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!menuOpen) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, visibleOptions.length - 1));
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      selectOption(visibleOptions[activeIndex] || visibleOptions[0]);
    }
    if (event.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="variable-input-wrap textarea-variable-wrap">
      <textarea
        ref={textareaRef}
        value={value}
        rows={rows}
        onChange={(event) => {
          const nextValue = event.target.value;
          onChange(nextValue);
          syncMenu(nextValue, event.target.selectionStart ?? nextValue.length);
        }}
        onClick={() => syncMenu()}
        onFocus={() => syncMenu()}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={handleKeyDown}
      />
      {menuOpen ? (
        <div className="variable-picker">
          {visibleOptions.map((option, index) => (
            <Fragment key={option.value}>
              {index === 0 || visibleOptions[index - 1].groupLabel !== option.groupLabel ? (
                <div className="variable-picker-group-title">{option.groupLabel}</div>
              ) : null}
              <button
                className={index === activeIndex ? "active" : ""}
                type="button"
                onMouseDown={(event) => {
                  event.preventDefault();
                  selectOption(option);
                }}
              >
                <span>{option.fieldLabel}</span>
                <b>{option.field}</b>
                <em>{option.value}</em>
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ExpressionField({
  label,
  value,
  options = [],
  onChange,
  placeholder
}: {
  label: string;
  value: unknown;
  options?: VariableOption[];
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const cleanOptions = useMemo(() => dedupeVariableOptions(options), [options]);

  return (
    <label className="node-form-field expression-field">
      <span>{label}</span>
      <VariableInput value={stringValue(value)} options={cleanOptions} onChange={onChange} placeholder={placeholder} />
    </label>
  );
}

function TextAreaField({ label, value, rows, options, onChange }: { label: string; value: string; rows: number; options?: VariableOption[]; onChange: (value: string) => void }) {
  return (
    <label className="node-form-field">
      <span>{label}</span>
      {options ? <VariableTextArea value={value} rows={rows} options={options} onChange={onChange} /> : <textarea value={value} rows={rows} onChange={(event) => onChange(event.target.value)} />}
    </label>
  );
}

function NumberField({ label, value, step = 1, onChange }: { label: string; value: number; step?: number; onChange: (value: number) => void }) {
  return (
    <label className="node-form-field">
      <span>{label}</span>
      <input type="number" value={value} step={step} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}

function SelectField({
  label,
  value,
  options,
  allowCustom = false,
  onChange
}: {
  label: string;
  value: string;
  options: string[];
  allowCustom?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="node-form-field">
      <span>{label}</span>
      <select value={options.includes(value) ? value : allowCustom ? "__custom__" : value} onChange={(event) => onChange(event.target.value === "__custom__" ? value : event.target.value)}>
        {allowCustom && value && !options.includes(value) ? <option value="__custom__">{value}</option> : null}
        {options.map((item) => (
          <option key={item || "empty"} value={item}>
            {item || "未设置"}
          </option>
        ))}
      </select>
      {allowCustom ? <input value={value} onChange={(event) => onChange(event.target.value)} placeholder="Custom value" /> : null}
    </label>
  );
}

function ToggleField({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="node-toggle-field">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function JsonValueField({ label, value, onChange, compact = false }: { label: string; value: unknown; onChange: (value: unknown) => void; compact?: boolean }) {
  const [text, setText] = useState(() => formatEditableValue(value));
  const [error, setError] = useState("");

  useEffect(() => {
    setText(formatEditableValue(value));
    setError("");
  }, [value]);

  function applyValue(nextText = text) {
    try {
      onChange(parseEditableValue(nextText));
      setError("");
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : "格式错误");
    }
  }

  return (
    <label className="node-form-field json-value-field">
      <span>{label}</span>
      <textarea value={text} rows={compact ? 2 : 5} onChange={(event) => setText(event.target.value)} onBlur={() => applyValue()} />
      {error ? <em>{error}</em> : null}
    </label>
  );
}

function RunPanelFixed({
  inputFields,
  runInputs,
  submittedInputs,
  messages,
  setRunInputs,
  onRun,
  onStop,
  onReset,
  onSelectNode,
  running,
  result,
  nodeRunStates,
  assistantOutput,
  runStartedAt,
  durationMs,
  selectedNodeId
}: {
  inputFields: InputField[];
  runInputs: Record<string, string>;
  submittedInputs: Record<string, string>;
  messages: DebugChatMessage[];
  setRunInputs: Dispatch<SetStateAction<Record<string, string>>>;
  onRun: () => void;
  onStop: () => void;
  onReset: () => void;
  onSelectNode: (nodeId: string) => void;
  running: boolean;
  result: DebugRunResult | null;
  nodeRunStates: Record<string, DebugNodeRuntime>;
  assistantOutput: string;
  runStartedAt: number | null;
  durationMs: number | null;
  selectedNodeId: string | null;
}) {
  const primaryInput = inputFields[0]?.name || "query";
  const runNodes = Object.values(nodeRunStates);
  const hasInput = inputFields.length > 0;
  const finalOutput = assistantOutput || stringifyMainOutput(result?.outputs);
  const submittedPrimaryInput = submittedInputs[primaryInput] || "";

  return (
    <div className={`run-panel debug-console chat-debug-console ${running ? "running" : ""}`}>
      <section className="debug-chat-header">
        <div>
          <b>调试台</b>
          <span>{running ? `运行中 ${runStartedAt ? formatDuration(Date.now() - runStartedAt) : ""}` : result ? `已完成 ${durationMs === null ? "" : formatDuration(durationMs)}` : "等待输入"}</span>
        </div>
        <button className="debug-icon-button" type="button" onClick={onReset} disabled={running} aria-label="重置输入">
          <RotateCcw size={15} />
        </button>
      </section>

      <section className="debug-chat-body">
        {messages.map((message) => (
          <div key={message.id} className={`debug-message ${message.role}`}>
            {message.role === "assistant" ? <Bot size={16} /> : null}
            {message.role === "assistant" ? <MarkdownView content={message.content} /> : <p>{message.content}</p>}
          </div>
        ))}
        {messages.length === 0 && hasInput && submittedPrimaryInput ? (
          <div className="debug-message user">
            <p>{submittedPrimaryInput}</p>
          </div>
        ) : null}

        {runNodes.length || finalOutput ? (
          <div className="debug-message assistant debug-live-message">
            <Bot size={16} />
            <div className="debug-live-content">
              <details className={`debug-process-card ${running ? "running" : "done"}`}>
                <summary>
                  <span>{running ? "正在运行工作流" : "工作流运行完成"}</span>
                  <em>{runNodes.filter((node) => node.status === "succeeded" || node.status === "skipped").length}/{runNodes.length || 1}</em>
                </summary>
                <div className="debug-node-list compact">
                  {runNodes.map((node) => (
                    <article key={node.nodeId} className={`debug-node-row ${node.status} ${selectedNodeId === node.nodeId ? "active" : ""}`} onClick={() => onSelectNode(node.nodeId)}>
                      <div>
                        <b>{node.nodeId}</b>
                        <em>{node.nodeType || "node"}</em>
                      </div>
                      <span>{node.status === "running" ? formatDuration(node.elapsedMs || 0) : node.durationMs !== undefined ? formatDuration(node.durationMs) : statusText(node.status)}</span>
                      {node.usage ? <small>{formatUsage(node.usage)}</small> : null}
                      {node.error ? <p>{node.error}</p> : null}
                      {node.thinking ? (
                        <details className="debug-thinking-block">
                          <summary>Thinking</summary>
                          <MarkdownView content={node.thinking} />
                        </details>
                      ) : null}
                    </article>
                  ))}
                </div>
              </details>
              {finalOutput ? <MarkdownView content={finalOutput} /> : null}
            </div>
          </div>
        ) : null}

        {!runNodes.length && !finalOutput && !messages.length && !(hasInput && submittedPrimaryInput) ? (
          <div className="debug-chat-empty">
            <TerminalSquare size={18} />
            <span>输入内容后开始调试，节点运行状态会同步显示在画布上。</span>
          </div>
        ) : null}
      </section>

      <section className="debug-chat-input">
        {inputFields.slice(1).length ? (
          <details className="debug-extra-inputs">
            <summary>更多输入参数</summary>
            <div className="debug-input-grid">
              {inputFields.slice(1).map((field) => (
                <label key={field.name} className="debug-field">
                  <span>
                    <b>{field.name}</b>
                    {field.required ? <em>必填</em> : <em className="optional">可选</em>}
                  </span>
                  <textarea value={runInputs[field.name] || ""} onChange={(event) => setRunInputs((current) => ({ ...current, [field.name]: event.target.value }))} rows={2} placeholder={`请输入 ${field.name}`} />
                </label>
              ))}
            </div>
          </details>
        ) : null}
        <div className="debug-chat-input-row">
          <textarea
            value={runInputs[primaryInput] || ""}
            onChange={(event) => setRunInputs((current) => ({ ...current, [primaryInput]: event.target.value }))}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape" && running) {
                event.preventDefault();
                onStop();
                return;
              }
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (!running) onRun();
              }
            }}
            rows={2}
            placeholder={hasInput ? "和 Bot 聊天" : "当前工作流没有输入参数"}
            disabled={!hasInput || running}
          />
          {running ? (
            <button type="button" onClick={onStop} aria-label="停止输出">
              <X size={17} />
            </button>
          ) : null}
          <button type="button" onClick={onRun} disabled={running || !hasInput} aria-label="发送">
            <Play size={17} />
          </button>
        </div>
      </section>
    </div>
  );
}

function RunPanel({
  inputFields,
  runInputs,
  submittedInputs,
  setRunInputs,
  onRun,
  onReset,
  onSelectNode,
  running,
  result,
  nodeRunStates,
  assistantOutput,
  runStartedAt,
  durationMs,
  selectedNodeId
}: {
  inputFields: InputField[];
  runInputs: Record<string, string>;
  submittedInputs: Record<string, string>;
  setRunInputs: Dispatch<SetStateAction<Record<string, string>>>;
  onRun: () => void;
  onReset: () => void;
  onSelectNode: (nodeId: string) => void;
  running: boolean;
  result: DebugRunResult | null;
  nodeRunStates: Record<string, DebugNodeRuntime>;
  assistantOutput: string;
  runStartedAt: number | null;
  durationMs: number | null;
  selectedNodeId: string | null;
}) {
  const primaryInput = inputFields[0]?.name || "query";
  const runNodes = Object.values(nodeRunStates);
  const hasInput = inputFields.length > 0;
  const finalOutput = assistantOutput || stringifyMainOutput(result?.outputs);
  const submittedPrimaryInput = submittedInputs[primaryInput] || "";

  return (
    <div className={`run-panel debug-console chat-debug-console ${running ? "running" : ""}`}>
      <section className="debug-chat-header">
        <div>
          <b>预览</b>
          <span>{running ? `运行中 ${runStartedAt ? formatDuration(Date.now() - runStartedAt) : ""}` : result ? `已完成 ${durationMs === null ? "" : formatDuration(durationMs)}` : "等待输入"}</span>
        </div>
        <button className="debug-icon-button" type="button" onClick={onReset} disabled={running} aria-label="重置输入">
          <RotateCcw size={15} />
        </button>
      </section>

      <section className="debug-chat-body">
        {hasInput && submittedPrimaryInput ? (
          <div className="debug-message user">
            <p>{submittedPrimaryInput}</p>
          </div>
        ) : null}

        {runNodes.length ? (
          <section className="debug-workflow-card">
            <div className="debug-workflow-title">
              <span>
                <Workflow size={15} />
                工作流
              </span>
              <em>{runNodes.filter((node) => node.status === "succeeded" || node.status === "skipped").length}/{runNodes.length}</em>
            </div>
            <div className="debug-node-list">
              {runNodes.map((node) => (
                <article key={node.nodeId} className={`debug-node-row ${node.status} ${selectedNodeId === node.nodeId ? "active" : ""}`} onClick={() => onSelectNode(node.nodeId)}>
                  <span className="debug-node-status-dot" />
                  <div>
                    <b>{node.nodeId}</b>
                    <em>{node.nodeType || "node"}</em>
                  </div>
                  <span>{node.status === "running" ? formatDuration(node.elapsedMs || 0) : node.durationMs !== undefined ? formatDuration(node.durationMs) : statusText(node.status)}</span>
                  {node.usage ? <small>{formatUsage(node.usage)}</small> : null}
                  {node.error ? <p>{node.error}</p> : null}
                  {node.thinking ? (
                    <details className="debug-thinking-block">
                      <summary>思考过程</summary>
                      <MarkdownView content={node.thinking} />
                    </details>
                  ) : null}
                </article>
              ))}
            </div>
          </section>
        ) : (
          <div className="debug-chat-empty">
            <TerminalSquare size={18} />
            <span>输入内容后开始调试，节点运行状态会同步展示在画布上。</span>
          </div>
        )}

        {finalOutput ? (
          <div className="debug-message assistant">
            <Bot size={16} />
            <MarkdownView content={finalOutput} />
          </div>
        ) : null}
      </section>

      <section className="debug-chat-input">
        {inputFields.slice(1).length ? (
          <details className="debug-extra-inputs">
            <summary>更多输入参数</summary>
            <div className="debug-input-grid">
              {inputFields.slice(1).map((field) => (
                <label key={field.name} className="debug-field">
                  <span>
                    <b>{field.name}</b>
                    {field.required ? <em>必填</em> : <em className="optional">可选</em>}
                  </span>
                  <textarea value={runInputs[field.name] || ""} onChange={(event) => setRunInputs((current) => ({ ...current, [field.name]: event.target.value }))} rows={2} placeholder={`请输入 ${field.name}`} />
                </label>
              ))}
            </div>
          </details>
        ) : null}
        <div className="debug-chat-input-row">
          <textarea
            value={runInputs[primaryInput] || ""}
            onChange={(event) => setRunInputs((current) => ({ ...current, [primaryInput]: event.target.value }))}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (!running) onRun();
              }
            }}
            rows={2}
            placeholder={hasInput ? "和 Bot 聊天" : "当前工作流没有输入参数"}
            disabled={!hasInput || running}
          />
          <button type="button" onClick={onRun} disabled={running || !hasInput} aria-label="发送">
            <Play size={17} />
          </button>
        </div>
      </section>
    </div>
  );
}
function DebugMetric({
  icon: Icon,
  label,
  value,
  tone
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  tone: "blue" | "green" | "amber" | "violet";
}) {
  return (
    <article className={`debug-metric tone-${tone}`}>
      <span>
        <Icon size={16} />
      </span>
      <div>
        <b>{value}</b>
        <em>{label}</em>
      </div>
    </article>
  );
}

function MarkdownView({ content }: { content: string }) {
  return (
    <div className="markdown-view">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  );
}

function ensureWorkflowEdges(workflow: WorkflowDefinition): WorkflowEdge[] {
  if (workflow.edges?.length) {
    return workflow.edges.map((edge) => ({ ...edge, id: edge.id || createEdgeId(edge.source, edge.target, edge.source_handle) }));
  }
  return workflow.nodes.flatMap((node) =>
    node.depends_on.map((parent) => createWorkflowEdge(parent, node.id))
  );
}

function createWorkflowEdge(source: string, target: string, sourceHandle?: string | null): WorkflowEdge {
  return {
    id: createEdgeId(source, target, sourceHandle),
    source,
    target,
    source_handle: sourceHandle || null,
    target_handle: null,
    condition: null,
    data: {}
  };
}

function retargetWorkflowEdge(edge: WorkflowEdge, target: string): WorkflowEdge {
  return {
    ...edge,
    id: createEdgeId(edge.source, target, edge.source_handle),
    target,
    target_handle: null
  };
}

function createEdgeId(source: string, target: string, sourceHandle?: string | null): string {
  return `${source}${sourceHandle ? `:${sourceHandle}` : ""}->${target}`;
}

function syncNodesWithEdges(nodes: WorkflowNode[], edges: WorkflowEdge[]): WorkflowNode[] {
  return nodes.map((node) => {
    const parents = edges.filter((edge) => edge.target === node.id).map((edge) => edge.source);
    return { ...node, depends_on: Array.from(new Set(parents)) };
  });
}

function sameWorkflowEdge(left: WorkflowEdge, right: WorkflowEdge): boolean {
  if (left.id && right.id) return left.id === right.id;
  return left.source === right.source && left.target === right.target && left.source_handle === right.source_handle;
}

function conditionOperator(condition: Record<string, unknown> | null): string {
  if (!condition) return "none";
  for (const operator of CONDITION_OPERATORS) {
    if (operator in condition) return operator;
  }
  return "truthy";
}

function conditionExpected(condition: Record<string, unknown> | null): unknown {
  if (!condition) return "";
  for (const operator of CONDITION_OPERATORS) {
    if (operator in condition) return condition[operator];
  }
  return "";
}

function buildConditionRule(operator: string, ref: string, expected: unknown): Record<string, unknown> | null {
  const cleanRef = ref.trim();
  if (operator === "none" || !cleanRef) return null;
  if (operator === "truthy") return { ref: cleanRef };
  if (operator === "exists") return { ref: cleanRef, exists: true };
  if (operator === "not_exists") return { ref: cleanRef, not_exists: true };
  return { ref: cleanRef, [operator]: expected };
}

function resolveNodeAddAnchor(workflow: WorkflowDefinition, selectedNode: WorkflowNode | null): WorkflowNode | null {
  if (selectedNode) {
    const current = workflow.nodes.find((node) => node.id === selectedNode.id);
    if (current && current.type !== "output") return current;
    const parentId = current?.depends_on?.[current.depends_on.length - 1];
    const parent = parentId ? workflow.nodes.find((node) => node.id === parentId) : null;
    if (parent) return parent;
  }
  return [...workflow.nodes].reverse().find((node) => node.type !== "output") || workflow.nodes[workflow.nodes.length - 1] || null;
}

function defaultCanvasPosition(workflow: WorkflowDefinition, node: WorkflowNode, nodePositions: Record<string, CanvasPosition>): CanvasPosition {
  const index = Math.max(0, workflow.nodes.findIndex((item) => item.id === node.id));
  const depthCache = new Map<string, number>();
  const byId = new Map(workflow.nodes.map((item) => [item.id, item]));

  function depth(item: WorkflowNode): number {
    const cached = depthCache.get(item.id);
    if (cached !== undefined) return cached;
    const parentDepth = item.depends_on
      .map((parentId) => byId.get(parentId))
      .filter((parent): parent is WorkflowNode => Boolean(parent))
      .reduce((max, parent) => Math.max(max, depth(parent) + 1), 0);
    depthCache.set(item.id, parentDepth);
    return parentDepth;
  }

  const level = depth(node);
  const peersBefore = workflow.nodes.slice(0, index).filter((item) => depth(item) === level).length;
  const adjusted = nodePositions[node.id];
  return adjusted || { x: 36 + level * 286, y: 72 + peersBefore * 164 };
}

function computeWorkflowLayout(workflow: WorkflowDefinition, direction: LayoutDirection): Record<string, CanvasPosition> {
  const edges = ensureWorkflowEdges(workflow);
  const levelById = computeNodeLevels(workflow.nodes, edges);
  const groups = new Map<number, WorkflowNode[]>();
  workflow.nodes.forEach((node) => {
    const level = levelById.get(node.id) || 0;
    groups.set(level, [...(groups.get(level) || []), node]);
  });

  const result: Record<string, CanvasPosition> = {};
  const sortedLevels = Array.from(groups.keys()).sort((left, right) => left - right);
  sortedLevels.forEach((level) => {
    const nodes = groups.get(level) || [];
    nodes.forEach((node, index) => {
      result[node.id] =
        direction === "horizontal"
          ? { x: 48 + level * 320, y: 72 + index * 168 }
          : { x: 56 + index * 284, y: 64 + level * 180 };
    });
  });
  return result;
}

function computeNodeLevels(nodes: WorkflowNode[], edges: WorkflowEdge[]): Map<string, number> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const parentsById = new Map<string, string[]>();
  nodes.forEach((node) => parentsById.set(node.id, []));
  edges.forEach((edge) => {
    if (!byId.has(edge.source) || !byId.has(edge.target)) return;
    parentsById.set(edge.target, [...(parentsById.get(edge.target) || []), edge.source]);
  });
  const cache = new Map<string, number>();

  function levelOf(nodeId: string, seen = new Set<string>()): number {
    const cached = cache.get(nodeId);
    if (cached !== undefined) return cached;
    if (seen.has(nodeId)) return 0;
    seen.add(nodeId);
    const parents = parentsById.get(nodeId) || [];
    const level = parents.length ? Math.max(...parents.map((parent) => levelOf(parent, new Set(seen)))) + 1 : 0;
    cache.set(nodeId, level);
    return level;
  }

  nodes.forEach((node) => levelOf(node.id));
  return cache;
}

const NODE_TYPES = ["start", "template", "llm", "memory", "http", "plugin", "condition", "select", "sub_workflow", "foreach", "output", "code", "document_parse", "batch_document_parse", "file_warning_prepare"];
const CONDITION_OPERATORS = ["equals", "not_equals", "contains", "not_contains", "contains_any", "in", "not_in", "exists", "not_exists", "gt", "gte", "lt", "lte"];
const INPUT_TYPES: WorkflowInputField["type"][] = ["string", "number", "boolean", "object", "array"];

function buildNodeTypeOptions(nodeTypes: NodeTypeSummary[], currentType?: string): { type: string; label: string }[] {
  const registryTypes = nodeTypes
    .filter((item) => item.available !== false)
    .map((item) => ({
      type: item.type,
      label: item.display_name || nodeTypeLabel(item.type)
    }));
  const fallbackTypes = NODE_TYPES.map((type) => ({ type, label: nodeTypeLabel(type) }));
  const result = [...registryTypes, ...fallbackTypes];
  if (currentType && !result.some((item) => item.type === currentType)) {
    result.unshift({ type: currentType, label: nodeTypeLabel(currentType) });
  }
  const seen = new Set<string>();
  return result.filter((item) => {
    if (seen.has(item.type)) return false;
    seen.add(item.type);
    return true;
  });
}

function firstNodeType(nodeTypes: NodeTypeSummary[]): string {
  const option = buildNodeTypeOptions(nodeTypes).find((item) => item.type !== "start");
  return option?.type || "template";
}

function nodeTypeLabel(type: string, nodeTypes: NodeTypeSummary[] = []): string {
  const registered = nodeTypes.find((item) => item.type === type);
  if (registered?.display_name) return registered.display_name;
  const labels: Record<string, string> = {
    start: "Start node",
    template: "模板节点",
    llm: "LLM node",
    memory: "Memory node",
    http: "HTTP 请求节点",
    plugin: "插件节点",
    condition: "条件判断节点",
    select: "结果选择节点",
    sub_workflow: "子工作流节点",
    foreach: "Loop node",
    output: "输出节点",
    code: "内置代码节点",
    document_parse: "文档解析节点",
    batch_document_parse: "批量文档解析节点",
    file_warning_prepare: "文件预警准备节点"
  };
  return labels[type] || type;
}

function nodeTypeIcon(type: string): LucideIcon {
  const icons: Record<string, LucideIcon> = {
    start: Play,
    template: FileText,
    llm: Bot,
    memory: History,
    http: Globe2,
    plugin: Puzzle,
    condition: GitBranch,
    select: ListFilter,
    sub_workflow: Workflow,
    foreach: ListFilter,
    output: CheckCircle2,
    code: Code2,
    document_parse: FileSearch,
    batch_document_parse: FileSearch,
    file_warning_prepare: Database
  };
  return icons[type] || Workflow;
}

function nodeVisualClass(type: string): string {
  const classes: Record<string, string> = {
    start: "node-start",
    template: "node-template",
    llm: "node-llm",
    memory: "node-memory",
    http: "node-http",
    plugin: "node-plugin",
    condition: "node-condition",
    select: "node-select",
    sub_workflow: "node-sub-workflow",
    foreach: "node-foreach",
    output: "node-output",
    code: "node-code",
    document_parse: "node-document-parse",
    batch_document_parse: "node-document-parse",
    file_warning_prepare: "node-file-warning-prepare"
  };
  return classes[type] || "node-default";
}

function defaultNodeInputs(type: string, sourceNode?: WorkflowNode | null): Record<string, unknown> {
  if (type === "start") return { query: "inputs.query", files: "files" };
  if (type === "template") return { query: sourceNode ? defaultNodeOutputReference(sourceNode) : "nodes.start.query" };
  if (type === "llm") return { prompt: sourceNode ? defaultNodeOutputReference(sourceNode) : "nodes.start.query" };
  if (type === "memory") return { conversation: "meta.conversation" };
  if (type === "http") return { auth_token: "nodes.start.token", params: {} };
  if (type === "plugin") return { data: "nodes.previous.body" };
  if (type === "condition") return { actual: "nodes.previous.text" };
  if (type === "select") return { candidates: [] };
  if (type === "sub_workflow") return { inputs: {}, meta: {} };
  if (type === "foreach") return { items: "nodes.previous.items", base_inputs: {} };
  if (type === "output") return { result: sourceNode ? { answer: defaultNodeOutputReference(sourceNode) } : {} };
  if (type === "code") return { query: "nodes.start.query" };
  if (type === "document_parse") return { file: "files.0" };
  if (type === "batch_document_parse") return { files: "files" };
  if (type === "file_warning_prepare") return { files: "files" };
  return {};
}

function defaultNodeOutputReference(node: WorkflowNode): string {
  if (node.type === "start") return `nodes.${node.id}.query`;
  const preferred = defaultOutputPaths(node.type)[0] || "result";
  return `nodes.${node.id}.${preferred}`;
}

function createNodeId(type: string, nodes: WorkflowNode[]): string {
  const prefix = type.replace(/[^a-zA-Z0-9]+/g, "_") || "node";
  const ids = new Set(nodes.map((node) => node.id));
  let index = nodes.length + 1;
  let id = `${prefix}_${index}`;
  while (ids.has(id)) {
    index += 1;
    id = `${prefix}_${index}`;
  }
  return id;
}

function defaultNodeName(type: string, nodeTypes: NodeTypeSummary[] = []): string {
  const registered = nodeTypes.find((item) => item.type === type);
  if (registered?.display_name) return `新建${registered.display_name}`;
  const names: Record<string, string> = {
    start: "Start node",
    template: "新建模板节点",
    llm: "LLM node",
    http: "新建 HTTP 节点",
    plugin: "新建插件节点",
    condition: "新建条件节点",
    select: "新建选择节点",
    sub_workflow: "新建子工作流节点",
    foreach: "新建循环节点",
    output: "新建输出节点",
    code: "新建代码节点"
  };
  return names[type] || `新建 ${type} 节点`;
}

function defaultNodeConfig(type: string): Record<string, unknown> {
  if (type === "template") return { template: "" };
  if (type === "http") return { method: "GET", url: "", timeout: 20 };
  if (type === "plugin") return { plugin_name: "", plugin_config: {} };
  if (type === "condition") return { operator: "equals", value: "" };
  if (type === "llm") return { profile: "quality", temperature: 0.2 };
  if (type === "memory") return { window_size: 8, include_summary: true };
  if (type === "code") return { action: "" };
  if (type === "sub_workflow") return { workflow_id: "" };
  if (type === "foreach") return { workflow_id: "", item_key: "item", index_key: "index", max_iterations: 20, continue_on_error: false };
  if (type === "document_parse" || type === "batch_document_parse") {
    return { timeout: 60, max_wait_seconds: 120, enable_ocr: true, enable_tables: false };
  }
  return {};
}

function stringValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : String(value);
}

function numberValue(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function optionalNumberValue(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (value === undefined || value === null) return fallback;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "off", ""].includes(normalized)) return false;
  }
  return fallback;
}

function objectValue(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function extractUsage(output: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!output) return null;
  const usage = output.usage;
  return isRecord(usage) ? usage : null;
}

function cloneRecord(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value || {})) as Record<string, unknown>;
}

function formatEditableValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function parseEditableValue(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "null") return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return JSON.parse(trimmed);
  return value;
}

function findVariableTrigger(value: string, cursor: number): number {
  const safeCursor = Math.max(0, Math.min(cursor, value.length));
  const index = value.lastIndexOf("\\", safeCursor - 1);
  if (index < 0) return -1;
  const query = value.slice(index + 1, safeCursor);
  if (/[\s"'`{}[\](),，。；;]/.test(query)) return -1;
  return index;
}

function dedupeVariableOptions(options: VariableOption[] = []): VariableOption[] {
  const seen = new Set<string>();
  const result: VariableOption[] = [];
  options.forEach((option) => {
    if (!option?.value || seen.has(option.value)) return;
    seen.add(option.value);
    result.push(option);
  });
  return result;
}

function variableSearchText(option: VariableOption): string {
  return [option.value, option.nodeId, option.nodeName, option.nodeType, option.groupLabel, option.field, option.fieldLabel]
    .join(" ")
    .toLowerCase();
}

function variableFieldLabel(type: string, path: string): string {
  const labels: Record<string, Record<string, string>> = {
    start: { query: "用户问题", files: "文件" },
    template: { text: "文本" },
    llm: { "choices.0.message.content": "回答内容", model: "模型", usage: "Token 用量" },
    http: { status_code: "Status code", body: "Response body", text: "Response text", headers: "Headers", url: "Request URL" },
    condition: { actual: "Actual", expected: "Expected", operator: "Operator", matched: "Matched" },
    select: { result: "选择结果" },
    sub_workflow: { result: "Sub workflow result", outputs: "Outputs", status: "Status", traces: "Traces" },
    foreach: { items: "循环结果", count: "数量", errors: "错误", truncated: "是否截断" },
    code: { data: "数据", output: "输出", result: "结果" },
    document_parse: { text: "解析文本", data: "解析数据" },
    batch_document_parse: { items: "解析列表", text: "解析文本" },
    file_warning_prepare: { files: "文件列表", download_dir: "下载目录" }
  };
  labels.memory = { prompt_context: "Memory context", messages: "Messages", summary: "Summary", conversation_id: "Conversation ID" };
  return labels[type]?.[path] || path.split(".").filter(Boolean).pop() || path;
}

function variableSourceLabel(option: string): string {
  if (option.startsWith("inputs.")) return "Start input";
  if (option.startsWith("nodes.start.")) return "Start node";
  if (option.startsWith("nodes.")) {
    const [, nodeId] = option.split(".");
    return nodeId || "上游节点";
  }
  if (option.startsWith("meta.")) return "系统变量";
  if (option.startsWith("files")) return "文件";
  return "变量";
}

function buildStartFields(workflow: WorkflowDefinition): WorkflowInputField[] {
  const schema = workflow.input_schema || {};
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
  const properties = isRecord(schema.properties) ? schema.properties : {};
  return Object.entries(properties).map(([name, raw]) => {
    const property = isRecord(raw) ? raw : {};
    const type = INPUT_TYPES.includes(property.type as WorkflowInputField["type"]) ? (property.type as WorkflowInputField["type"]) : "string";
    return {
      name,
      type,
      description: stringValue(property.description || property.title),
      required: required.has(name)
    };
  });
}

function buildStartDefinition(fields: WorkflowInputField[]): { inputSchema: Record<string, unknown>; inputs: Record<string, unknown> } {
  const normalized = normalizeInputFields(fields);
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  const inputs: Record<string, unknown> = {};

  normalized.forEach((field) => {
    properties[field.name] = {
      type: field.type,
      ...(field.description ? { description: field.description } : {})
    };
    inputs[field.name] = `inputs.${field.name}`;
    if (field.required) required.push(field.name);
  });

  return {
    inputSchema: { required, properties },
    inputs
  };
}

function normalizeInputFields(fields: WorkflowInputField[]): WorkflowInputField[] {
  const seen = new Set<string>();
  const result: WorkflowInputField[] = [];
  fields.forEach((field) => {
    const name = cleanVariableName(field.name);
    if (!name || seen.has(name)) return;
    const type = INPUT_TYPES.includes(field.type) ? field.type : "string";
    result.push({
      name,
      type,
      description: (field.description || "").trim(),
      required: Boolean(field.required)
    });
    seen.add(name);
  });
  return result;
}

function buildOutputFields(node: WorkflowNode): OutputField[] {
  const result = isRecord(node.inputs.result) ? node.inputs.result : {};
  return Object.entries(result).map(([name, source]) => ({
    name,
    source: typeof source === "string" ? source : formatEditableValue(source)
  }));
}

function defaultOutputFieldsForNode(workflow: WorkflowDefinition, node: WorkflowNode): OutputField[] {
  const parent = directParentNode(workflow, node);
  if (!parent) return [];
  return [{ name: parent.type === "llm" ? "answer" : "result", source: defaultNodeOutputReference(parent) }];
}

function directParentNode(workflow: WorkflowDefinition, node: WorkflowNode): WorkflowNode | null {
  const incoming = ensureWorkflowEdges(workflow).filter((edge) => edge.target === node.id);
  const parentId = incoming[0]?.source || node.depends_on?.[0];
  return workflow.nodes.find((item) => item.id === parentId) || null;
}

function buildVariableOptions(workflow: WorkflowDefinition, node: WorkflowNode, nodeTypes: NodeTypeSummary[] = []): VariableOption[] {
  const ancestors = collectAncestorNodeIds(workflow, node.id);
  const startFields = buildStartFields(workflow);
  const nodeTypeByType = new Map(nodeTypes.map((item) => [item.type, item]));
  const indexById = new Map(workflow.nodes.map((item, index) => [item.id, index]));
  const options: VariableOption[] = [];

  startFields.forEach((field) => {
    options.push({
      value: `inputs.${field.name}`,
      nodeId: "start",
      nodeName: "start",
      nodeType: "start",
      groupLabel: "start / Start",
      field: field.name,
      fieldLabel: field.description || field.name,
      source: "input"
    });
  });

  workflow.nodes
    .filter((item) => item.id !== node.id && ancestors.has(item.id) && item.type !== "start")
    .sort((left, right) => ancestorDepth(workflow, left.id) - ancestorDepth(workflow, right.id) || (indexById.get(left.id) || 0) - (indexById.get(right.id) || 0))
    .forEach((item) => {
    const registeredPaths = schemaPropertyPaths(nodeTypeByType.get(item.type)?.output_schema);
    const paths = registeredPaths.length ? registeredPaths : defaultOutputPaths(item.type);
    paths.forEach((path) => {
      options.push({
        value: `nodes.${item.id}.${path}`,
        nodeId: item.id,
        nodeName: item.name || item.id,
        nodeType: item.type,
        groupLabel: `${item.id} 路 ${nodeTypeLabel(item.type, nodeTypes)}`,
        field: path,
        fieldLabel: variableFieldLabel(item.type, path),
        source: "node"
      });
    });
  });

  return dedupeVariableOptions(options);
}

function ancestorDepth(workflow: WorkflowDefinition, nodeId: string): number {
  const byId = new Map(workflow.nodes.map((node) => [node.id, node]));
  const cache = new Map<string, number>();
  const visit = (currentId: string, seen = new Set<string>()): number => {
    const cached = cache.get(currentId);
    if (cached !== undefined) return cached;
    const current = byId.get(currentId);
    if (!current || seen.has(currentId) || !current.depends_on.length) {
      cache.set(currentId, 0);
      return 0;
    }
    seen.add(currentId);
    const depth = Math.max(0, ...current.depends_on.map((parentId) => visit(parentId, new Set(seen)) + 1));
    cache.set(currentId, depth);
    return depth;
  };
  return visit(nodeId);
}

function schemaPropertyPaths(schema: unknown): string[] {
  if (!isRecord(schema)) return [];
  const properties = isRecord(schema.properties) ? schema.properties : {};
  return Object.keys(properties).filter(Boolean);
}

function defaultOutputPaths(type: string): string[] {
  const paths: Record<string, string[]> = {
    template: ["text"],
    llm: ["choices.0.message.content", "model", "usage"],
    http: ["status_code", "body", "text", "headers", "url"],
    condition: ["actual", "expected", "operator", "matched"],
    select: ["result"],
    sub_workflow: ["result", "outputs", "status", "traces"],
    foreach: ["items", "count", "errors", "truncated"],
    output: ["result"],
    code: ["data", "output", "result"],
    document_parse: ["text", "data"],
    batch_document_parse: ["items", "text"],
    file_warning_prepare: ["files", "download_dir"]
  };
  paths.memory = ["prompt_context", "messages", "summary", "conversation_id", "last_user_message", "last_assistant_message"];
  return paths[type] || ["result", "text", "body", "output", "matched"];
}

function collectAncestorNodeIds(workflow: WorkflowDefinition, nodeId: string): Set<string> {
  const nodeMap = new Map(workflow.nodes.map((node) => [node.id, node]));
  const result = new Set<string>();
  const visit = (currentId: string) => {
    const current = nodeMap.get(currentId);
    if (!current) return;
    current.depends_on.forEach((parentId) => {
      if (result.has(parentId)) return;
      result.add(parentId);
      visit(parentId);
    });
  };
  visit(nodeId);
  return result;
}

function cleanVariableName(value: string): string {
  return value.trim().replace(/\s+/g, "_").replace(/\.+/g, "_");
}

function nextFieldName(fields: WorkflowInputField[]): string {
  const names = new Set(fields.map((field) => field.name));
  let index = fields.length + 1;
  let name = `field_${index}`;
  while (names.has(name)) {
    index += 1;
    name = `field_${index}`;
  }
  return name;
}

function nextOutputName(fields: OutputField[]): string {
  const names = new Set(fields.map((field) => field.name));
  let index = fields.length + 1;
  let name = `result_${index}`;
  while (names.has(name)) {
    index += 1;
    name = `result_${index}`;
  }
  return name;
}

function typeLabel(type: WorkflowInputField["type"]): string {
  const labels: Record<WorkflowInputField["type"], string> = {
    string: "文本",
    number: "数字",
    boolean: "Boolean",
    object: "对象",
    array: "数组"
  };
  return labels[type];
}

function formatDisplayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "Empty";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `数组 ${value.length} 项`;
  if (isRecord(value)) return `对象 ${Object.keys(value).length} 项`;
  return String(value);
}

function uniqueOptions(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).sort();
}

function extractPluginConfig(config: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  Object.entries(config).forEach(([key, value]) => {
    if (!["plugin_name", "name", "plugin_config"].includes(key)) {
      result[key] = value;
    }
  });
  return result;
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

function suggestReference(workflow: WorkflowDefinition, name: string): string {
  const start = workflow.nodes.find((node) => node.type === "start");
  if (start && Object.prototype.hasOwnProperty.call(start.inputs, name)) {
    return `nodes.${start.id}.${name}`;
  }
  return `nodes.start.${name}`;
}

function primaryDebugInputText(inputFields: InputField[], inputs: Record<string, string>): string {
  const preferred = inputFields[0]?.name || "query";
  const direct = stringValue(inputs[preferred]).trim();
  if (direct) return direct;
  for (const value of Object.values(inputs)) {
    const text = stringValue(value).trim();
    if (text) return text;
  }
  return "";
}

function debugConversationStorageKey(workflowId: string): string {
  return `mod_workflow_debug_conversation:${workflowId}`;
}

function loadDebugConversationId(workflowId: string): string {
  try {
    return localStorage.getItem(debugConversationStorageKey(workflowId)) || "";
  } catch {
    return "";
  }
}

function persistDebugConversationId(workflowId: string, conversationId: string) {
  try {
    if (conversationId) {
      localStorage.setItem(debugConversationStorageKey(workflowId), conversationId);
    } else {
      localStorage.removeItem(debugConversationStorageKey(workflowId));
    }
  } catch {
    // localStorage can be unavailable in strict browser modes.
  }
}

function layoutStorageKey(workflowId: string): string {
  return `mod_workflow_canvas_layout:${workflowId}`;
}

function loadNodePositions(workflowId: string): Record<string, CanvasPosition> {
  try {
    const raw = localStorage.getItem(layoutStorageKey(workflowId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const result: Record<string, CanvasPosition> = {};
    Object.entries(parsed).forEach(([key, value]) => {
      if (isRecord(value) && typeof value.x === "number" && typeof value.y === "number") {
        result[key] = { x: value.x, y: value.y };
      }
    });
    return result;
  } catch {
    return {};
  }
}

function saveNodePositions(workflowId: string, positions: Record<string, CanvasPosition>) {
  localStorage.setItem(layoutStorageKey(workflowId), JSON.stringify(positions));
}

function buildInputFields(workflow: WorkflowDefinition): InputField[] {
  const schema = workflow.input_schema || {};
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const names = new Set<string>([...Object.keys(properties), ...required]);

  return Array.from(names).map((name) => {
    const item = isRecord(properties[name]) ? properties[name] : {};
    return {
      name,
      required: required.has(name),
      type: String(item.type || "string"),
      description: String(item.description || item.title || "")
    };
  });
}

function buildDefaultInputs(workflow: WorkflowDefinition): Record<string, string> {
  const schema = workflow.input_schema || {};
  const required = Array.isArray(schema.required) ? schema.required.map(String) : [];
  const properties = isRecord(schema.properties) ? schema.properties : {};
  const names = new Set<string>([...Object.keys(properties), ...required]);
  const result: Record<string, string> = {};

  names.forEach((name) => {
    const item = isRecord(properties[name]) ? properties[name] : {};
    if (item.default !== undefined) {
      result[name] = typeof item.default === "string" ? item.default : JSON.stringify(item.default);
      return;
    }
    result[name] = name === "query" ? "打开施工进度管理页面" : "";
  });

  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function statusText(status: string): string {
  if (status === "published") return "Published";
  if (status === "draft") return "鑽夌";
  if (status === "disabled") return "鍋滅敤";
  if (status === "running") return "运行中";
  if (status === "succeeded") return "成功";
  if (status === "skipped") return "跳过";
  if (status === "success") return "成功";
  if (status === "failed") return "失败";
  return status || "未知";
}

function formatDateTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { hour12: false });
}

function formatDuration(value: number): string {
  if (value < 1000) return `${Math.round(value)}ms`;
  return `${(value / 1000).toFixed(1)}s`;
}

function stringifyMainOutput(outputs?: Record<string, unknown>): string {
  if (!outputs || !Object.keys(outputs).length) return "";
  for (const key of ["answer", "result", "text", "content", "output"]) {
    const value = outputs[key];
    const extracted = extractTextOutput(value);
    if (extracted) return extracted;
  }
  for (const value of Object.values(outputs)) {
    const extracted = extractTextOutput(value);
    if (extracted) return extracted;
  }
  return JSON.stringify(outputs, null, 2);
}

function extractTextOutput(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const extracted = extractTextOutput(item);
      if (extracted) return extracted;
    }
    return "";
  }
  if (!isRecord(value)) return "";
  const choices = value.choices;
  if (Array.isArray(choices) && choices.length) {
    const firstChoice = choices[0];
    if (isRecord(firstChoice)) {
      const message = firstChoice.message;
      if (isRecord(message)) {
        const content = extractTextOutput(message.content);
        if (content) return content;
      }
      const delta = firstChoice.delta;
      if (isRecord(delta)) {
        const content = extractTextOutput(delta.content);
        if (content) return content;
      }
      const text = extractTextOutput(firstChoice.text);
      if (text) return text;
    }
  }
  for (const key of ["answer", "result", "text", "content", "output", "message"]) {
    const extracted = extractTextOutput(value[key]);
    if (extracted) return extracted;
  }
  return "";
}

function formatUsage(usage: Record<string, unknown>): string {
  const total = optionalNumberValue(usage.total_tokens);
  const prompt = optionalNumberValue(usage.prompt_tokens);
  const completion = optionalNumberValue(usage.completion_tokens);
  if (total !== undefined && total > 0) return `${total} tokens`;
  if (prompt !== undefined || completion !== undefined) return `${prompt || 0}/${completion || 0} tokens`;
  return "Token 未返回";
}


