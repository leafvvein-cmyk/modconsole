import { useEffect, useMemo, useState, type DragEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  BrainCircuit,
  CalendarClock,
  Check,
  ChevronDown,
  Compass,
  Copy,
  DatabaseZap,
  Download,
  FilePlus2,
  FileWarning,
  FolderCog,
  HardHat,
  Landmark,
  LucideIcon,
  MapPinned,
  MessagesSquare,
  MoreHorizontal,
  Plus,
  Search,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
  WalletCards
} from "lucide-react";
import {
  copyWorkflow,
  createProject,
  createWorkflow,
  deleteProject,
  deleteWorkflow,
  fetchProjects,
  fetchWorkflow,
  fetchWorkflows,
  importWorkflow,
  ProjectSummary,
  updateWorkflowMetadata,
  WorkflowDefinition,
  WorkflowSummary
} from "../api/workflow";

const ICONS: Record<string, LucideIcon> = {
  construction: HardHat,
  shield_check: ShieldCheck,
  map_pinned: MapPinned,
  wallet_cards: WalletCards,
  calendar_clock: CalendarClock,
  file_warning: FileWarning,
  compass: Compass,
  messages_square: MessagesSquare,
  database_zap: DatabaseZap,
  brain_circuit: BrainCircuit,
  landmark: Landmark
};

const ICON_OPTIONS = [
  { key: "brain_circuit", label: "智能分析", color: "#9333ea" },
  { key: "construction", label: "施工进度", color: "#2563eb" },
  { key: "shield_check", label: "监理履职", color: "#0f766e" },
  { key: "map_pinned", label: "巡田管护", color: "#15803d" },
  { key: "wallet_cards", label: "资金管理", color: "#b45309" },
  { key: "calendar_clock", label: "时间节点", color: "#7c3aed" },
  { key: "file_warning", label: "文件预警", color: "#dc2626" },
  { key: "compass", label: "导航助手", color: "#0369a1" },
  { key: "messages_square", label: "客诉分析", color: "#16a34a" },
  { key: "database_zap", label: "知识库", color: "#4f46e5" },
  { key: "landmark", label: "项目", color: "#2563eb" }
];

type CreateWorkflowForm = {
  name: string;
  projectId: string;
  description: string;
  iconKey: string;
};

const DEFAULT_CREATE_FORM: CreateWorkflowForm = {
  name: "",
  projectId: "",
  description: "",
  iconKey: "brain_circuit"
};

export function WorkflowListPage() {
  const navigate = useNavigate();
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [query, setQuery] = useState("");
  const [projectCode, setProjectCode] = useState("all");
  const [newProjectName, setNewProjectName] = useState("");
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [projectManagerOpen, setProjectManagerOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateWorkflowForm>(DEFAULT_CREATE_FORM);
  const [loading, setLoading] = useState(true);
  const [savingProject, setSavingProject] = useState(false);
  const [creatingWorkflow, setCreatingWorkflow] = useState(false);
  const [workingWorkflowId, setWorkingWorkflowId] = useState("");
  const [updatingWorkflowId, setUpdatingWorkflowId] = useState("");
  const [error, setError] = useState("");
  const [createFormError, setCreateFormError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<WorkflowSummary | null>(null);
  const [deleteProjectTarget, setDeleteProjectTarget] = useState<ProjectSummary | null>(null);
  const [messageDialog, setMessageDialog] = useState<{ title: string; message: string } | null>(null);

  useEffect(() => {
    loadData();
  }, []);

  useEffect(() => {
    if (!messageDialog) return;
    const timer = window.setTimeout(() => setMessageDialog(null), 2600);
    return () => window.clearTimeout(timer);
  }, [messageDialog]);

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const [workflowItems, projectItems] = await Promise.all([fetchWorkflows(), fetchProjects()]);
      setWorkflows(workflowItems);
      setProjects(projectItems);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateProject() {
    const name = newProjectName.trim();
    if (!name) return;
    setSavingProject(true);
    setError("");
    try {
      const project = await createProject(name);
      setProjects((current) => [...current, project]);
      setProjectCode(project.code);
      setNewProjectName("");
      await loadData();
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSavingProject(false);
    }
  }

  function handleDeleteProject(project: ProjectSummary) {
    setDeleteProjectTarget(project);
  }

  async function confirmDeleteProject() {
    if (!deleteProjectTarget) return;
    const project = deleteProjectTarget;
    setError("");
    setSavingProject(true);
    try {
      await deleteProject(project.id);
      setProjects((current) => current.filter((item) => item.id !== project.id));
      if (projectCode === project.code) {
        setProjectCode("all");
      }
      setDeleteProjectTarget(null);
      setMessageDialog({ title: "删除完成", message: `项目「${project.name}」已删除，已有工作流会转为未归属项目。` });
      await loadData();
    } catch (exc) {
      setDeleteProjectTarget(null);
      setMessageDialog({ title: "删除失败", message: exc instanceof Error ? exc.message : String(exc) });
    } finally {
      setSavingProject(false);
    }
  }

  function openCreatePanel() {
    setCreateForm(DEFAULT_CREATE_FORM);
    setCreateFormError("");
    setCreateOpen(true);
  }

  async function handleCreateWorkflow() {
    const name = createForm.name.trim();
    if (!name) {
      setCreateFormError("工作流名称不能为空");
      return;
    }

    setCreatingWorkflow(true);
    setCreateFormError("");
    try {
      const created = await createWorkflow({
        name,
        project_id: createForm.projectId || undefined,
        description: createForm.description.trim(),
        icon_key: createForm.iconKey
      });
      setCreateOpen(false);
      setCreateForm(DEFAULT_CREATE_FORM);
      navigate(`/workflows/${encodeURIComponent(created.app_id)}`);
    } catch (exc) {
      setCreateFormError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setCreatingWorkflow(false);
    }
  }

  async function handleChangeWorkflowProject(item: WorkflowSummary, projectId: string) {
    setUpdatingWorkflowId(item.app_id);
    setError("");
    try {
      await updateWorkflowMetadata(item.app_id, { project_id: projectId });
      const nextProject = projects.find((project) => project.id === projectId) || null;
      setWorkflows((current) =>
        current.map((workflow) =>
          workflow.app_id === item.app_id
            ? {
                ...workflow,
                project: nextProject
                  ? {
                      id: nextProject.id,
                      code: nextProject.code,
                      name: nextProject.name,
                      color: nextProject.color || undefined,
                      icon_key: nextProject.icon_key || undefined
                    }
                  : null
              }
            : workflow
        )
      );
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setUpdatingWorkflowId("");
    }
  }

  async function handleImportWorkflow(file: File | null) {
    if (!file) return;
    try {
      const text = await file.text();
      const workflow = JSON.parse(text) as WorkflowDefinition;
      const created = await importWorkflow({ workflow });
      setWorkflows((current) => [created, ...current]);
      navigate(`/workflows/${encodeURIComponent(created.app_id)}`);
    } catch (exc) {
      window.alert(exc instanceof Error ? exc.message : "导入 JSON 失败");
    }
  }

  async function handleCopyWorkflow(item: WorkflowSummary) {
    setWorkingWorkflowId(item.app_id);
    try {
      const copied = await copyWorkflow(item.app_id);
      setWorkflows((current) => [copied, ...current]);
    } catch (exc) {
      window.alert(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setWorkingWorkflowId("");
    }
  }

  async function handleDeleteWorkflow(item: WorkflowSummary) {
    setDeleteTarget(item);
  }

  async function confirmDeleteWorkflow() {
    if (!deleteTarget) return;
    const item = deleteTarget;
    setWorkingWorkflowId(item.app_id);
    try {
      await deleteWorkflow(item.app_id);
      setWorkflows((current) => current.filter((workflow) => workflow.app_id !== item.app_id));
      setDeleteTarget(null);
      setMessageDialog({ title: "删除完成", message: `工作流「${item.name}」已删除。` });
    } catch (exc) {
      setDeleteTarget(null);
      setMessageDialog({ title: "删除失败", message: exc instanceof Error ? exc.message : String(exc) });
    } finally {
      setWorkingWorkflowId("");
    }
  }

  async function handleExportWorkflow(item: WorkflowSummary) {
    setWorkingWorkflowId(item.app_id);
    try {
      const workflow = await fetchWorkflow(item.app_id);
      const blob = new Blob([JSON.stringify(workflow, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${item.app_id}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (exc) {
      window.alert(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setWorkingWorkflowId("");
    }
  }

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return workflows.filter((item) => {
      const inProject =
        projectCode === "all" ||
        (projectCode === "unassigned" ? !item.project : (item.project?.code || "unknown") === projectCode);
      const text = `${item.app_id} ${item.name} ${item.project?.name || ""} ${item.description || ""}`.toLowerCase();
      return inProject && (!keyword || text.includes(keyword));
    });
  }, [projectCode, query, workflows]);

  return (
    <div className="page workflow-page workflow-console-page">
      <header className="console-page-header workbench-header">
        <div>
          <span className="eyebrow">工作流</span>
          <h1>工作流管理</h1>
          <p>按项目管理工作流应用，进入详情后继续编排画布。</p>
        </div>
        <div className="workflow-header-tools">
          <ProjectFilterMenu
            open={projectMenuOpen}
            projects={projects}
            value={projectCode}
            onToggle={() => setProjectMenuOpen((current) => !current)}
            onChange={(value) => {
              setProjectCode(value);
              setProjectMenuOpen(false);
            }}
            onManage={() => {
              setProjectMenuOpen(false);
              setProjectManagerOpen(true);
            }}
          />
          <div className="search-box mini">
            <Search size={14} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索工作流" />
          </div>
        </div>
      </header>

      {error ? <div className="error-banner">{error}</div> : null}

      <section className="workflow-studio refined">
        <section className="workflow-app-panel">
          <div className="workflow-result-line">{loading ? "正在加载" : `${filtered.length} 个结果`}</div>

          {loading ? <div className="empty-list">正在加载工作流...</div> : null}
          {!loading ? (
            <div className="workflow-grid workflow-grid-dify refined">
              <WorkflowCreateCard onCreateBlank={openCreatePanel} onImportJson={handleImportWorkflow} />
              {filtered.map((item) => (
                <WorkflowCard
                  key={item.app_id}
                  item={item}
                  projects={projects}
                  saving={updatingWorkflowId === item.app_id || workingWorkflowId === item.app_id}
                  onChangeProject={handleChangeWorkflowProject}
                  onCopy={handleCopyWorkflow}
                  onExport={handleExportWorkflow}
                  onDelete={handleDeleteWorkflow}
                />
              ))}
            </div>
          ) : null}
          {!loading && filtered.length === 0 ? <div className="empty-list compact">暂无匹配的工作流</div> : null}
        </section>
      </section>
      {createOpen ? (
        <div className="workflow-create-modal-backdrop" role="presentation" onMouseDown={() => setCreateOpen(false)}>
          <div className="workflow-create-modal" role="dialog" aria-modal="true" aria-label="新增工作流" onMouseDown={(event) => event.stopPropagation()}>
            <CreateWorkflowPanel
              form={createForm}
              projects={projects}
              saving={creatingWorkflow}
              error={createFormError}
              onFormChange={(nextForm) => {
                setCreateForm(nextForm);
                if (createFormError) setCreateFormError("");
              }}
              onCancel={() => setCreateOpen(false)}
              onSubmit={handleCreateWorkflow}
            />
          </div>
        </div>
      ) : null}
      {projectManagerOpen ? (
        <ProjectManagerModal
          projects={projects}
          newProjectName={newProjectName}
          saving={savingProject}
          onNewProjectNameChange={setNewProjectName}
          onCreateProject={handleCreateProject}
          onDeleteProject={handleDeleteProject}
          onClose={() => setProjectManagerOpen(false)}
        />
      ) : null}
      {deleteTarget ? (
        <ConfirmDialog
          title="删除工作流"
          message={`确认删除工作流「${deleteTarget.name}」？删除后将移除工作流文件。`}
          confirmText={workingWorkflowId === deleteTarget.app_id ? "删除中" : "删除"}
          cancelText="取消"
          danger
          saving={workingWorkflowId === deleteTarget.app_id}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDeleteWorkflow}
        />
      ) : null}
      {deleteProjectTarget ? (
        <ConfirmDialog
          title="删除项目"
          message={`确认删除项目「${deleteProjectTarget.name}」？已有工作流会转为未归属项目。`}
          confirmText={savingProject ? "删除中" : "删除"}
          cancelText="取消"
          danger
          saving={savingProject}
          onCancel={() => setDeleteProjectTarget(null)}
          onConfirm={confirmDeleteProject}
        />
      ) : null}
      {messageDialog ? (
        <MessageNotice title={messageDialog.title} message={messageDialog.message} onClose={() => setMessageDialog(null)} />
      ) : null}
    </div>
  );
}

function ConfirmDialog({
  title,
  message,
  confirmText,
  cancelText,
  danger,
  saving,
  onCancel,
  onConfirm
}: {
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  danger?: boolean;
  saving?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="workflow-create-modal-backdrop" role="presentation" onMouseDown={saving ? undefined : onCancel}>
      <section className="workflow-dialog-modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(event) => event.stopPropagation()}>
        <div className="workflow-dialog-heading">
          <b>{title}</b>
          <p>{message}</p>
        </div>
        <div className="workflow-dialog-actions">
          <button className="toolbar-button" type="button" onClick={onCancel} disabled={saving}>
            {cancelText}
          </button>
          <button className={`toolbar-button${danger ? " danger-ish" : " primary-ish"}`} type="button" onClick={onConfirm} disabled={saving}>
            {confirmText}
          </button>
        </div>
      </section>
    </div>
  );
}

function MessageNotice({ title, message, onClose }: { title: string; message: string; onClose: () => void }) {
  return (
    <div className="workflow-top-notice" role="status" onClick={onClose}>
      <div>
        <b>{title}</b>
        <span>{message}</span>
      </div>
    </div>
  );
}

function ProjectFilterMenu({
  open,
  projects,
  value,
  onToggle,
  onChange,
  onManage
}: {
  open: boolean;
  projects: ProjectSummary[];
  value: string;
  onToggle: () => void;
  onChange: (value: string) => void;
  onManage: () => void;
}) {
  const [projectSearch, setProjectSearch] = useState("");
  const selectedLabel =
    value === "all" ? "全部项目" : value === "unassigned" ? "未归属项目" : projects.find((project) => project.code === value)?.name || "全部项目";
  const filteredProjects = projects.filter((project) => {
    const keyword = projectSearch.trim().toLowerCase();
    if (!keyword) return true;
    return `${project.name} ${project.code}`.toLowerCase().includes(keyword);
  });

  useEffect(() => {
    if (!open) setProjectSearch("");
  }, [open]);

  return (
    <div className="project-filter-menu">
      <button className="project-filter-button" type="button" onClick={onToggle} title="筛选项目" aria-label={`筛选项目：${selectedLabel}`}>
        <Landmark size={14} />
        <span>{selectedLabel}</span>
        <ChevronDown className="project-filter-chevron" size={14} />
      </button>
      {open ? (
        <div className="project-filter-popover">
          <div className="project-filter-search">
            <Search size={14} />
            <input value={projectSearch} onChange={(event) => setProjectSearch(event.target.value)} placeholder="搜索项目" />
          </div>
          <button className={value === "all" ? "active" : ""} type="button" onClick={() => onChange("all")}>
            <Landmark size={14} />
            全部项目
          </button>
          <button className={value === "unassigned" ? "active" : ""} type="button" onClick={() => onChange("unassigned")}>
            <Landmark size={14} />
            未归属项目
          </button>
          {filteredProjects.map((project) => (
            <button key={project.id} className={value === project.code ? "active" : ""} type="button" onClick={() => onChange(project.code)}>
              <Landmark size={14} />
              {project.name}
            </button>
          ))}
          {filteredProjects.length === 0 ? <div className="project-filter-empty">暂无匹配项目</div> : null}
          <button className="manage" type="button" onClick={onManage}>
            <FolderCog size={14} />
            管理项目
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ProjectManagerModal({
  projects,
  newProjectName,
  saving,
  onNewProjectNameChange,
  onCreateProject,
  onDeleteProject,
  onClose
}: {
  projects: ProjectSummary[];
  newProjectName: string;
  saving: boolean;
  onNewProjectNameChange: (value: string) => void;
  onCreateProject: () => void;
  onDeleteProject: (project: ProjectSummary) => void;
  onClose: () => void;
}) {
  return (
    <div className="workflow-create-modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="project-manager-modal" role="dialog" aria-modal="true" aria-label="管理项目" onMouseDown={(event) => event.stopPropagation()}>
        <div className="workflow-create-heading compact">
          <b>管理项目</b>
        </div>
        <div className="project-create-row">
          <input value={newProjectName} onChange={(event) => onNewProjectNameChange(event.target.value)} placeholder="项目名称" />
          <button type="button" onClick={onCreateProject} disabled={saving || !newProjectName.trim()}>
            <Plus size={14} />
            添加
          </button>
        </div>
        <div className="project-manager-list">
          {projects.map((project) => (
            <div key={project.id}>
              <span>{project.name}</span>
              <button type="button" onClick={() => onDeleteProject(project)} aria-label={`删除${project.name}`}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          {projects.length === 0 ? <div className="empty-list">暂无项目</div> : null}
        </div>
        <div className="workflow-create-actions">
          <button className="toolbar-button" type="button" onClick={onClose}>
            关闭
          </button>
        </div>
      </section>
    </div>
  );
}

function CreateWorkflowPanel({
  form,
  projects,
  saving,
  error,
  onFormChange,
  onCancel,
  onSubmit
}: {
  form: CreateWorkflowForm;
  projects: ProjectSummary[];
  saving: boolean;
  error: string;
  onFormChange: (form: CreateWorkflowForm) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  function setField<K extends keyof CreateWorkflowForm>(key: K, value: CreateWorkflowForm[K]) {
    onFormChange({ ...form, [key]: value });
  }

  return (
    <section className="workflow-create-panel">
      <div className="workflow-create-heading">
        <div>
          <b>新增工作流</b>
        </div>
      </div>

      <div className="workflow-create-grid">
        <label>
          <span>工作流名称</span>
          <input value={form.name} onChange={(event) => setField("name", event.target.value)} placeholder="例如：合同审核助手" />
          {error ? <em className="field-error">{error}</em> : null}
        </label>
        <label>
          <span>所属项目</span>
          <select value={form.projectId} onChange={(event) => setField("projectId", event.target.value)}>
            <option value="">不选择项目</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
        <label className="wide">
          <span>描述</span>
          <textarea value={form.description} onChange={(event) => setField("description", event.target.value)} rows={3} placeholder="说明这个工作流解决什么业务问题" />
        </label>
        <label className="wide">
          <span>图标</span>
          <div className="workflow-icon-picker">
            {ICON_OPTIONS.map((option) => {
              const Icon = ICONS[option.key] || BrainCircuit;
              return (
                <button
                  key={option.key}
                  className={form.iconKey === option.key ? "active" : ""}
                  type="button"
                  onClick={() => setField("iconKey", option.key)}
                  title={option.label}
                >
                  <Icon size={17} style={{ color: option.color }} />
                </button>
              );
            })}
          </div>
        </label>
      </div>

      <div className="workflow-create-actions">
        <button className="toolbar-button" type="button" onClick={onCancel} disabled={saving}>
          取消
        </button>
        <button className="toolbar-button primary-ish" type="button" onClick={onSubmit} disabled={saving}>
          <Save size={15} />
          {saving ? "创建中" : "创建并进入详情"}
        </button>
      </div>
    </section>
  );
}

function WorkflowCreateCard({
  onCreateBlank,
  onImportJson
}: {
  onCreateBlank: () => void;
  onImportJson: (file: File | null) => void;
}) {
  const [dragging, setDragging] = useState(false);

  function handleDragOver(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    const file = Array.from(event.dataTransfer.files).find((item) => item.name.toLowerCase().endsWith(".json") || item.type === "application/json");
    if (file) {
      onImportJson(file);
    }
  }

  return (
    <article
      className={`workflow-card workflow-create-card refined${dragging ? " dragging" : ""}`}
      onDragEnter={handleDragOver}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="workflow-create-card-icon">
        <FilePlus2 size={22} />
      </div>
      <div>
        <h3>创建工作流</h3>
      </div>
      <div className="workflow-create-card-actions">
        <button type="button" onClick={onCreateBlank}>
          <Plus size={15} />
          新增空白工作流
        </button>
        <label title="选择或拖入 JSON 文件创建工作流">
          <Upload size={15} />
          导入 JSON 创建
          <input
            type="file"
            accept="application/json,.json"
            onChange={(event) => {
              onImportJson(event.target.files?.[0] || null);
              event.currentTarget.value = "";
            }}
          />
        </label>
      </div>
    </article>
  );
}

function WorkflowCard({
  item,
  projects,
  saving,
  onChangeProject,
  onCopy,
  onExport,
  onDelete
}: {
  item: WorkflowSummary;
  projects: ProjectSummary[];
  saving: boolean;
  onChangeProject: (item: WorkflowSummary, projectId: string) => void;
  onCopy: (item: WorkflowSummary) => void;
  onExport: (item: WorkflowSummary) => void;
  onDelete: (item: WorkflowSummary) => void;
}) {
  const navigate = useNavigate();
  const [projectOpen, setProjectOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const Icon = ICONS[item.icon_key || ""] || BrainCircuit;
  const iconColor = item.icon_color || item.project?.color || "#2563eb";
  const currentProjectId = item.project?.id || "";
  const currentProjectName = item.project?.name || "未归属项目";

  return (
    <article
      className={`workflow-card workflow-app-card refined${saving ? " saving" : ""}${menuOpen ? " menu-open" : ""}`}
      onClick={() => navigate(`/workflows/${encodeURIComponent(item.app_id)}`)}
    >
      <div className="workflow-card-heading">
        <span className="workflow-card-icon" style={{ color: iconColor }}>
          <Icon size={19} />
        </span>
        <div>
          <h3>{item.name}</h3>
          <p>{item.description || "暂无描述，后续可在元数据中补充业务说明。"}</p>
        </div>
        <span className={`status-badge workflow-card-status ${statusClass(item.status || "published")}`}>{statusText(item.status || "published")}</span>
      </div>

      <div className="workflow-card-footer">
        <div className="workflow-card-project">
          <button
            className="workflow-project-chip"
            type="button"
            disabled={saving}
            onClick={(event) => {
              event.stopPropagation();
              setProjectOpen((current) => !current);
            }}
          >
            <Landmark size={14} />
            <span>{currentProjectName}</span>
          </button>
          {projectOpen ? (
            <div className="workflow-project-popover" onClick={(event) => event.stopPropagation()}>
              <button
                className={currentProjectId === "" ? "active" : ""}
                type="button"
                onClick={() => {
                  onChangeProject(item, "");
                  setProjectOpen(false);
                }}
              >
                <Landmark size={14} />
                <span>未归属项目</span>
                {currentProjectId === "" ? <Check size={14} /> : null}
              </button>
              {projects.map((project) => (
                <button
                  key={project.id}
                  className={currentProjectId === project.id ? "active" : ""}
                  type="button"
                  onClick={() => {
                    onChangeProject(item, project.id);
                    setProjectOpen(false);
                  }}
                >
                  <Landmark size={14} />
                  <span>{project.name}</span>
                  {currentProjectId === project.id ? <Check size={14} /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <div className="workflow-card-menu">
        <button
          className="workflow-card-menu-button"
          type="button"
          disabled={saving}
          onClick={(event) => {
            event.stopPropagation();
            setMenuOpen((current) => !current);
          }}
          aria-label="更多操作"
        >
          <MoreHorizontal size={17} />
        </button>
        {menuOpen ? (
          <div className="workflow-card-menu-popover" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                onCopy(item);
                setMenuOpen(false);
              }}
            >
              <Copy size={14} />
              复制
            </button>
            <button
              type="button"
              onClick={() => {
                onExport(item);
                setMenuOpen(false);
              }}
            >
              <Download size={14} />
              导出 JSON
            </button>
            <button
              className="danger"
              type="button"
              onClick={() => {
                onDelete(item);
                setMenuOpen(false);
              }}
            >
              <Trash2 size={14} />
              删除
            </button>
          </div>
        ) : null}
      </div>
    </article>
  );
}

function statusText(status: string): string {
  if (status === "published") return "已发布";
  return "未发布";
}

function statusClass(status: string): string {
  if (status === "published") return "status-published";
  return "status-draft";
}
