export type WorkflowSummary = {
  app_id: string;
  name: string;
  node_count: number;
  description?: string;
  category?: string;
  icon_key?: string;
  icon_color?: string;
  status?: string;
  version?: number;
  owner?: string;
  updated_at?: string | null;
  definition_path?: string;
  project?: {
    id: string;
    code: string;
    name: string;
    color?: string | null;
    icon_key?: string | null;
  } | null;
};

export type WorkflowNode = {
  id: string;
  type: string;
  name: string;
  depends_on: string[];
  inputs: Record<string, unknown>;
  config: Record<string, unknown>;
  run_if?: Record<string, unknown> | null;
  retry?: Record<string, unknown> | null;
  on_error?: string | null;
  timeout_seconds?: number | null;
};

export type WorkflowEdge = {
  id?: string | null;
  source: string;
  target: string;
  source_handle?: string | null;
  target_handle?: string | null;
  condition?: Record<string, unknown> | null;
  label?: string | null;
  data?: Record<string, unknown>;
};

export type WorkflowDefinition = {
  id: string;
  name: string;
  input_schema: Record<string, unknown>;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  variables?: Record<string, unknown>;
  viewport?: Record<string, unknown>;
  output: Record<string, unknown>;
  stream: Record<string, unknown>;
};

export type NodeTrace = {
  node_id: string;
  node_type: string;
  status?: string;
  duration_ms?: number;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
};

export type DebugRunResult = {
  status: string;
  outputs: Record<string, unknown>;
  context: Record<string, unknown>;
  traces: NodeTrace[];
  conversation_id?: string;
  conversation?: Record<string, unknown>;
};

export type DebugStreamEvent = {
  event: string;
  data: Record<string, unknown>;
};

export type WorkflowConversation = {
  conversation_id: string;
  workflow_id: string;
  title?: string;
  summary?: string;
  message_count?: number;
  messages: Array<{
    id?: string;
    role: string;
    content: string;
    created_at?: string | null;
  }>;
};

export type NodeTypeSummary = {
  type: string;
  display_name: string;
  category?: string | null;
  description?: string | null;
  input_schema?: Record<string, unknown>;
  config_schema?: Record<string, unknown>;
  output_schema?: Record<string, unknown>;
  icon_key?: string | null;
  color?: string | null;
  supports_stream: boolean;
  available: boolean;
};

export type PluginSummary = {
  key: string;
  display_name: string;
  domain?: string | null;
  project_code?: string | null;
  description?: string | null;
  module_path?: string | null;
  function_name?: string | null;
  icon_key?: string | null;
  available: boolean;
};

export type CurrentUser = {
  id: string;
  username: string;
  display_name: string;
  role: string;
  project_codes: string[];
};

export type ProjectSummary = {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  icon_key?: string | null;
  color?: string | null;
};

export type LlmSettings = {
  api_key: string;
  api_url: string;
  base_url: string;
  model: string;
  timeout: number;
  temperature: number;
  fallback_to_mock: boolean;
  profiles: LlmProfileSettings[];
};

export type LlmProfileSettings = {
  key: string;
  name: string;
  api_key: string;
  api_url: string;
  base_url: string;
  model: string;
  timeout: number;
  temperature: number;
  fallback_to_mock: boolean;
};

export type WorkflowInputField = {
  name: string;
  type: "string" | "number" | "boolean" | "object" | "array";
  description?: string;
  required: boolean;
};

export type CreateWorkflowPayload = {
  name: string;
  project_id?: string;
  description?: string;
  icon_key?: string;
  inputs?: WorkflowInputField[];
};

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem("mod_auth_token");
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {})
    }
  });
  if (!response.ok) {
    if (response.status === 401 && !url.includes("/v1/auth/")) {
      localStorage.removeItem("mod_auth_token");
      window.location.href = `${import.meta.env.BASE_URL}login`;
    }
    const detail = await response.text();
    throw new Error(readErrorMessage(detail) || `Request failed: ${response.status}`);
  }
  return response.json() as Promise<T>;
}

function readErrorMessage(detail: string): string {
  if (!detail) return "";
  try {
    const payload = JSON.parse(detail) as { detail?: unknown; message?: unknown };
    if (payload && typeof payload.message === "string") return payload.message;
    if (payload && typeof payload.detail === "object" && payload.detail !== null && "message" in payload.detail) {
      const message = (payload.detail as { message?: unknown }).message;
      if (typeof message === "string") return message;
    }
    if (payload && typeof payload.detail === "string") return payload.detail;
  } catch {
    return detail;
  }
  return detail;
}

export async function login(username: string, password: string): Promise<{ token: string; user: CurrentUser }> {
  return requestJson<{ token: string; user: CurrentUser }>("/v1/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password })
  });
}

export async function fetchCurrentUser(): Promise<CurrentUser> {
  const data = await requestJson<{ user: CurrentUser }>("/v1/auth/me");
  return data.user;
}

export async function fetchLlmSettings(): Promise<LlmSettings> {
  const data = await requestJson<{ item: LlmSettings }>("/v1/settings/llm");
  return data.item;
}

export async function updateLlmSettings(payload: LlmSettings): Promise<LlmSettings> {
  const data = await requestJson<{ item: LlmSettings }>("/v1/settings/llm", {
    method: "PUT",
    body: JSON.stringify(payload)
  });
  return data.item;
}

export async function debugWorkflowStream(
  appId: string,
  inputs: Record<string, string>,
  onEvent: (event: DebugStreamEvent) => void,
  signal?: AbortSignal,
  meta?: Record<string, unknown>
): Promise<void> {
  const token = localStorage.getItem("mod_auth_token");
  const response = await fetch(`/v1/apps/${encodeURIComponent(appId)}/debug/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify({ inputs, ...(meta ? { meta } : {}) }),
    signal
  });

  if (!response.ok) {
    if (response.status === 401) {
      localStorage.removeItem("mod_auth_token");
      window.location.href = `${import.meta.env.BASE_URL}login`;
    }
    const detail = await response.text();
    throw new Error(readErrorMessage(detail) || `Request failed: ${response.status}`);
  }
  if (!response.body) return;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split(/\r?\n\r?\n/);
    buffer = chunks.pop() || "";
    chunks.forEach((chunk) => {
      const parsed = parseSseChunk(chunk);
      if (parsed) onEvent(parsed);
    });
  }

  buffer += decoder.decode();
  const parsed = parseSseChunk(buffer);
  if (parsed) onEvent(parsed);
}

function parseSseChunk(chunk: string): DebugStreamEvent | null {
  if (!chunk.trim()) return null;
  let event = "message";
  const dataLines: string[] = [];
  chunk.split(/\r?\n/).forEach((line) => {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  });
  if (!dataLines.length) return null;
  try {
    return { event, data: JSON.parse(dataLines.join("\n")) as Record<string, unknown> };
  } catch {
    return { event, data: { raw: dataLines.join("\n") } };
  }
}

export async function fetchWorkflows(): Promise<WorkflowSummary[]> {
  const data = await requestJson<{ items: WorkflowSummary[] }>("/v1/apps");
  return data.items;
}

export async function createWorkflow(payload: CreateWorkflowPayload): Promise<WorkflowSummary> {
  const data = await requestJson<{ item: WorkflowSummary; workflow: WorkflowDefinition }>("/v1/apps", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  return data.item;
}

export async function importWorkflow(payload: { workflow: WorkflowDefinition; project_id?: string; icon_key?: string }): Promise<WorkflowSummary> {
  const data = await requestJson<{ item: WorkflowSummary; workflow: WorkflowDefinition }>("/v1/apps/import", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  return data.item;
}

export async function copyWorkflow(appId: string): Promise<WorkflowSummary> {
  const data = await requestJson<{ item: WorkflowSummary; workflow: WorkflowDefinition }>(`/v1/apps/${encodeURIComponent(appId)}/copy`, {
    method: "POST"
  });
  return data.item;
}

export async function deleteWorkflow(appId: string): Promise<void> {
  await requestJson(`/v1/apps/${encodeURIComponent(appId)}`, {
    method: "DELETE"
  });
}

export async function fetchProjects(): Promise<ProjectSummary[]> {
  const data = await requestJson<{ items: ProjectSummary[] }>("/v1/projects");
  return data.items;
}

export async function createProject(name: string): Promise<ProjectSummary> {
  const data = await requestJson<{ item: ProjectSummary }>("/v1/projects", {
    method: "POST",
    body: JSON.stringify({ name })
  });
  return data.item;
}

export async function deleteProject(projectId: string): Promise<void> {
  await requestJson(`/v1/projects/${encodeURIComponent(projectId)}`, {
    method: "DELETE"
  });
}

export async function updateWorkflowMetadata(
  appId: string,
  payload: { project_id?: string; category?: string; name?: string; status?: string }
): Promise<void> {
  await requestJson(`/v1/apps/${encodeURIComponent(appId)}/metadata`, {
    method: "PATCH",
    body: JSON.stringify(payload)
  });
}

export async function fetchNodeTypes(): Promise<NodeTypeSummary[]> {
  const data = await requestJson<{ items: NodeTypeSummary[] }>("/v1/nodes");
  return data.items;
}

export async function fetchPlugins(): Promise<PluginSummary[]> {
  const data = await requestJson<{ items: PluginSummary[] }>("/v1/plugins");
  return data.items;
}

export async function fetchWorkflow(appId: string): Promise<WorkflowDefinition> {
  return requestJson<WorkflowDefinition>(`/v1/apps/${encodeURIComponent(appId)}`);
}

export async function fetchWorkflowConversation(appId: string, conversationId: string, limit = 30): Promise<WorkflowConversation> {
  const data = await requestJson<{ item: WorkflowConversation }>(`/v1/apps/${encodeURIComponent(appId)}/conversations/${encodeURIComponent(conversationId)}?limit=${limit}`);
  return data.item;
}

export async function saveWorkflow(appId: string, workflow: WorkflowDefinition): Promise<WorkflowDefinition> {
  const data = await requestJson<{ item: WorkflowDefinition }>(`/v1/apps/${encodeURIComponent(appId)}`, {
    method: "PUT",
    body: JSON.stringify(workflow)
  });
  return data.item;
}

export async function debugWorkflow(appId: string, inputs: Record<string, unknown>): Promise<DebugRunResult> {
  return requestJson<DebugRunResult>(`/v1/apps/${encodeURIComponent(appId)}/debug`, {
    method: "POST",
    body: JSON.stringify({
      inputs,
      response_mode: "blocking"
    })
  });
}
