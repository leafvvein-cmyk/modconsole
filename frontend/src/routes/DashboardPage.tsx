import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Blocks, BookOpen, ChevronRight, ListTree, LucideIcon, ShieldCheck, Workflow } from "lucide-react";
import {
  fetchNodeTypes,
  fetchPlugins,
  fetchProjects,
  fetchWorkflows,
  NodeTypeSummary,
  PluginSummary,
  ProjectSummary,
  WorkflowSummary
} from "../api/workflow";

export function DashboardPage() {
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [plugins, setPlugins] = useState<PluginSummary[]>([]);
  const [nodes, setNodes] = useState<NodeTypeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([fetchWorkflows(), fetchProjects(), fetchPlugins(), fetchNodeTypes()])
      .then(([workflowItems, projectItems, pluginItems, nodeItems]) => {
        setWorkflows(workflowItems);
        setProjects(projectItems);
        setPlugins(pluginItems);
        setNodes(nodeItems);
      })
      .catch((exc) => setError(exc instanceof Error ? exc.message : String(exc)))
      .finally(() => setLoading(false));
  }, []);

  const projectRows = useMemo(() => {
    return projects.map((project) => ({
      project,
      total: workflows.filter((workflow) => workflow.project?.code === project.code).length
    }));
  }, [projects, workflows]);

  const recentWorkflows = useMemo(() => workflows.slice(0, 6), [workflows]);
  const activePlugins = plugins.filter((plugin) => plugin.available).length;
  const activeNodes = nodes.filter((node) => node.available).length;

  return (
    <div className="page console-page dashboard-page">
      <header className="dashboard-hero">
        <div>
          <span className="eyebrow">控制台</span>
          <h1>工作流运行与管理概览</h1>
          <p>从项目、工作流、插件和节点四个维度查看当前平台状态，快速进入需要处理的流程。</p>
        </div>
        <Link className="hero-action" to="/workflows">
          进入工作流
          <ChevronRight size={16} />
        </Link>
      </header>

      {error ? <div className="error-banner">{error}</div> : null}

      <section className="metric-grid refined">
        <MetricCard label="工作流" value={workflows.length} detail={loading ? "正在同步" : "已注册入口"} icon={Workflow} tone="blue" />
        <MetricCard label="项目" value={projects.length} detail="业务归属" icon={ShieldCheck} tone="green" />
        <MetricCard label="插件" value={activePlugins} detail={`共 ${plugins.length} 个`} icon={Blocks} tone="amber" />
        <MetricCard label="节点类型" value={activeNodes} detail={`共 ${nodes.length} 个`} icon={ListTree} tone="violet" />
      </section>

      <section className="dashboard-grid">
        <section className="content-card project-overview">
          <div className="section-title">
            <h2>项目分布</h2>
            <span>{projectRows.length} 个项目</span>
          </div>
          <div className="project-row-list">
            {projectRows.map(({ project, total }) => (
              <div key={project.id} className="project-row">
                <span style={{ backgroundColor: project.color || "#2563eb" }} />
                <div>
                  <b>{project.name}</b>
                  <em>{project.description || project.code}</em>
                </div>
                <strong>{total}</strong>
              </div>
            ))}
            {!loading && projectRows.length === 0 ? <div className="empty-list">暂无项目数据</div> : null}
          </div>
        </section>

        <section className="content-card recent-workflows">
          <div className="section-title">
            <h2>常用工作流</h2>
            <Link to="/workflows">查看全部</Link>
          </div>
          <div className="recent-list">
            {recentWorkflows.map((workflow) => (
              <Link key={workflow.app_id} to={`/workflows/${encodeURIComponent(workflow.app_id)}`} className="recent-item">
                <div>
                  <b>{workflow.name}</b>
                  <span>{workflow.project?.name || "未归属项目"} · {workflow.category || "未分类"}</span>
                </div>
                <em>{workflow.node_count} 节点</em>
              </Link>
            ))}
            {!loading && recentWorkflows.length === 0 ? <div className="empty-list">暂无工作流数据</div> : null}
          </div>
        </section>

        <section className="content-card capability-panel">
          <div className="section-title">
            <h2>能力入口</h2>
          </div>
          <div className="capability-list">
            <Link to="/plugins">
              <Blocks size={18} />
              <span>插件注册</span>
            </Link>
            <Link to="/knowledge">
              <BookOpen size={18} />
              <span>知识库能力</span>
            </Link>
            <Link to="/nodes">
              <ListTree size={18} />
              <span>节点目录</span>
            </Link>
          </div>
        </section>
      </section>
    </div>
  );
}

function MetricCard({
  label,
  value,
  detail,
  icon: Icon,
  tone
}: {
  label: string;
  value: number;
  detail: string;
  icon: LucideIcon;
  tone: "blue" | "green" | "amber" | "violet";
}) {
  return (
    <article className={`metric-card refined tone-${tone}`}>
      <span className="metric-icon">
        <Icon size={19} />
      </span>
      <div>
        <b>{value}</b>
        <span>{label}</span>
      </div>
      <em>{detail}</em>
    </article>
  );
}
