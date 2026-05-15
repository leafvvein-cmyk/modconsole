import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Blocks, BookOpen, Database, FileSearch, Search } from "lucide-react";
import { fetchPlugins, fetchWorkflows, PluginSummary, WorkflowSummary } from "../api/workflow";

function isKnowledgeItem(value: string): boolean {
  const text = value.toLowerCase();
  return (
    text.includes("knowledge") ||
    text.includes("kb") ||
    text.includes("download") ||
    text.includes("document") ||
    text.includes("知识库") ||
    text.includes("文档") ||
    text.includes("文件")
  );
}

export function KnowledgeBasePage() {
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [plugins, setPlugins] = useState<PluginSummary[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([fetchWorkflows(), fetchPlugins()])
      .then(([workflowItems, pluginItems]) => {
        setWorkflows(workflowItems);
        setPlugins(pluginItems);
      })
      .catch((exc) => setError(exc instanceof Error ? exc.message : String(exc)))
      .finally(() => setLoading(false));
  }, []);

  const knowledgeWorkflows = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return workflows.filter((item) => {
      const text = `${item.app_id} ${item.name} ${item.description || ""} ${item.category || ""}`.toLowerCase();
      return isKnowledgeItem(text) && (!keyword || text.includes(keyword));
    });
  }, [query, workflows]);

  const knowledgePlugins = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return plugins.filter((plugin) => {
      const text = `${plugin.key} ${plugin.display_name} ${plugin.domain || ""} ${plugin.description || ""}`.toLowerCase();
      return isKnowledgeItem(text) && (!keyword || text.includes(keyword));
    });
  }, [plugins, query]);

  return (
    <div className="page console-page knowledge-page">
      <header className="console-page-header workbench-header">
        <div>
          <span className="eyebrow">知识库</span>
          <h1>知识库能力</h1>
          <p>集中查看文档解析、文件下载、检索和知识库服务相关的工作流与插件。</p>
        </div>
        <div className="search-box mini">
          <Search size={14} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索知识库能力" />
        </div>
      </header>

      {error ? <div className="error-banner">{error}</div> : null}

      <section className="catalog-summary">
        <article>
          <Database size={18} />
          <div>
            <b>{knowledgeWorkflows.length}</b>
            <span>相关工作流</span>
          </div>
        </article>
        <article>
          <BookOpen size={18} />
          <div>
            <b>{knowledgePlugins.length}</b>
            <span>相关插件</span>
          </div>
        </article>
      </section>

      <section className="knowledge-layout">
        <section className="content-card knowledge-section">
          <div className="section-title">
            <h2>相关工作流</h2>
            <span>{knowledgeWorkflows.length} 个</span>
          </div>
          <div className="knowledge-list">
            {knowledgeWorkflows.map((item) => (
              <Link key={item.app_id} to={`/workflows/${encodeURIComponent(item.app_id)}`}>
                <span>
                  <FileSearch size={16} />
                </span>
                <div>
                  <b>{item.name || item.app_id}</b>
                  <em>{item.project?.name || "未归属项目"} · {item.category || "未分类"}</em>
                </div>
                <strong>{item.node_count} 节点</strong>
              </Link>
            ))}
            {!loading && knowledgeWorkflows.length === 0 ? <div className="empty-list">暂无匹配的知识库工作流</div> : null}
          </div>
        </section>

        <section className="content-card knowledge-section">
          <div className="section-title">
            <h2>相关插件</h2>
            <span>{knowledgePlugins.length} 个</span>
          </div>
          <div className="knowledge-plugin-list">
            {knowledgePlugins.map((plugin) => (
              <article key={plugin.key}>
                <span>
                  <Blocks size={16} />
                </span>
                <div>
                  <b>{plugin.display_name || plugin.key}</b>
                  <em>{[plugin.domain || "未分类", plugin.project_code || "未绑定项目"].join(" · ")}</em>
                </div>
                <strong>{plugin.available ? "可用" : "代码缺失"}</strong>
              </article>
            ))}
            {!loading && knowledgePlugins.length === 0 ? <div className="empty-list">暂无匹配的知识库插件</div> : null}
          </div>
        </section>
      </section>
    </div>
  );
}
