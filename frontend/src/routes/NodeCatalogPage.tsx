import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Layers3, ListTree, LucideIcon, Search, Waypoints } from "lucide-react";
import { fetchNodeTypes, NodeTypeSummary } from "../api/workflow";

export function NodeCatalogPage() {
  const [nodes, setNodes] = useState<NodeTypeSummary[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchNodeTypes()
      .then(setNodes)
      .catch((exc) => setError(exc instanceof Error ? exc.message : String(exc)))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return nodes;
    return nodes.filter((node) =>
      `${node.type} ${node.display_name} ${node.category || ""} ${node.description || ""}`.toLowerCase().includes(keyword)
    );
  }, [nodes, query]);

  const categories = new Set(nodes.map((node) => node.category || "未分类")).size;

  return (
    <div className="page console-page catalog-page">
      <header className="console-page-header workbench-header">
        <div>
          <span className="eyebrow">节点</span>
          <h1>节点类型目录</h1>
          <p>查看工作流编排中可用的节点类型、分类和流式输出支持情况。</p>
        </div>
        <div className="search-box mini">
          <Search size={14} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索节点、分类、说明" />
        </div>
      </header>

      {error ? <div className="error-banner">{error}</div> : null}

      <section className="catalog-summary">
        <SummaryCard label="节点类型" value={nodes.length} icon={ListTree} />
        <SummaryCard label="分类数量" value={categories} icon={Layers3} />
        <SummaryCard label="可用节点" value={nodes.filter((node) => node.available).length} icon={CheckCircle2} />
      </section>

      <section className="catalog-grid catalog-grid-dify refined">
        {filtered.map((node) => (
          <article key={node.type} className="catalog-card registry-card refined">
            <div className="registry-card-title">
              <span style={{ color: node.color || "#155eef" }}>
                <ListTree size={18} />
              </span>
              <div>
                <h2>{node.display_name || node.type}</h2>
                <p>{node.category || "未分类"}</p>
              </div>
            </div>
            <p>{node.description || "暂无节点说明。"}</p>
            <dl className="registry-lines">
              <div>
                <dt>输出</dt>
                <dd>{node.supports_stream ? "支持流式" : "普通节点"}</dd>
              </div>
              <div>
                <dt>状态</dt>
                <dd className={node.available ? "ok-text" : "warn-text"}>{node.available ? "可用" : "代码缺失"}</dd>
              </div>
            </dl>
            <code>{node.type}</code>
          </article>
        ))}
      </section>

      {!loading && filtered.length === 0 ? (
        <div className="empty-state soft">
          <Waypoints size={22} />
          暂无匹配的节点
        </div>
      ) : null}
    </div>
  );
}

function SummaryCard({ label, value, icon: Icon }: { label: string; value: number; icon: LucideIcon }) {
  return (
    <article>
      <Icon size={18} />
      <div>
        <b>{value}</b>
        <span>{label}</span>
      </div>
    </article>
  );
}
