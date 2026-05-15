import { useEffect, useMemo, useState } from "react";
import { Blocks, Box, CheckCircle2, LucideIcon, Search, Unplug } from "lucide-react";
import { fetchPlugins, PluginSummary } from "../api/workflow";

export function PluginListPage() {
  const [plugins, setPlugins] = useState<PluginSummary[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchPlugins()
      .then(setPlugins)
      .catch((exc) => setError(exc instanceof Error ? exc.message : String(exc)))
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return plugins;
    return plugins.filter((item) =>
      `${item.key} ${item.display_name} ${item.domain || ""} ${item.description || ""} ${item.project_code || ""}`.toLowerCase().includes(keyword)
    );
  }, [plugins, query]);

  return (
    <div className="page console-page catalog-page">
      <header className="console-page-header workbench-header">
        <div>
          <span className="eyebrow">插件</span>
          <h1>插件能力目录</h1>
          <p>查看后端已注册并可被工作流调用的插件能力，确认所属项目、领域和运行状态。</p>
        </div>
        <div className="search-box mini">
          <Search size={14} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索插件、领域、项目" />
        </div>
      </header>

      {error ? <div className="error-banner">{error}</div> : null}

      <section className="catalog-summary">
        <SummaryCard label="插件总数" value={plugins.length} icon={Blocks} />
        <SummaryCard label="可用插件" value={plugins.filter((plugin) => plugin.available).length} icon={CheckCircle2} />
        <SummaryCard label="当前结果" value={filtered.length} icon={Box} />
      </section>

      <section className="catalog-grid catalog-grid-dify refined">
        {filtered.map((plugin) => (
          <article key={plugin.key} className="catalog-card registry-card refined">
            <div className="registry-card-title">
              <span>
                <Blocks size={18} />
              </span>
              <div>
                <h2>{plugin.display_name || plugin.key}</h2>
                <p>{plugin.domain || "未分类"}</p>
              </div>
              <strong className={plugin.available ? "registry-state-text ok-text" : "registry-state-text warn-text"}>{plugin.available ? "可用" : "代码缺失"}</strong>
            </div>
            <p>{plugin.description || "暂无插件说明。"}</p>
            <dl className="registry-lines">
              <div>
                <dt>项目</dt>
                <dd>{plugin.project_code || "未绑定项目"}</dd>
              </div>
              <div>
                <dt>函数</dt>
                <dd>{plugin.function_name || "run"}</dd>
              </div>
            </dl>
            <code>{plugin.key}</code>
          </article>
        ))}
      </section>

      {!loading && filtered.length === 0 ? (
        <div className="empty-state soft">
          <Unplug size={22} />
          暂无匹配的插件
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
