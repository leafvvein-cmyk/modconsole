import { useEffect, useMemo, useState } from "react";
import { BrainCircuit, CheckCircle2, Eye, EyeOff, Plus, Save, Server, Shield, Trash2, UserRound } from "lucide-react";
import { CurrentUser, LlmProfileSettings, LlmSettings, fetchCurrentUser, fetchLlmSettings, updateLlmSettings } from "../api/workflow";

export function SettingsPage() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [settings, setSettings] = useState<LlmSettings | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([fetchCurrentUser(), fetchLlmSettings()])
      .then(([currentUser, llm]) => {
        setUser(currentUser);
        setSettings({ ...llm, profiles: normalizeProfiles(llm) });
      })
      .catch((exc) => setError(exc instanceof Error ? exc.message : String(exc)));
  }, []);

  const profileKeys = useMemo(() => new Set((settings?.profiles || []).map((item) => item.key)), [settings?.profiles]);

  function updateBaseField<K extends keyof LlmSettings>(key: K, value: LlmSettings[K]) {
    setSettings((current) => (current ? { ...current, [key]: value } : current));
    setSaved(false);
  }

  function updateProfile<K extends keyof LlmProfileSettings>(index: number, key: K, value: LlmProfileSettings[K]) {
    setSettings((current) => {
      if (!current) return current;
      const profiles = current.profiles.map((profile, itemIndex) => (itemIndex === index ? { ...profile, [key]: value } : profile));
      return { ...current, profiles };
    });
    setSaved(false);
  }

  function addProfile() {
    setSettings((current) => {
      if (!current) return current;
      const key = nextProfileKey(profileKeys);
      return {
        ...current,
        profiles: [
          ...current.profiles,
          {
            key,
            name: `模型配置 ${current.profiles.length + 1}`,
            api_key: current.api_key || "",
            api_url: current.api_url || "",
            base_url: current.base_url || "",
            model: current.model || "",
            timeout: current.timeout || 60,
            temperature: current.temperature ?? 0.2,
            fallback_to_mock: Boolean(current.fallback_to_mock)
          }
        ]
      };
    });
    setSaved(false);
  }

  function removeProfile(index: number) {
    setSettings((current) => {
      if (!current) return current;
      return { ...current, profiles: current.profiles.filter((_, itemIndex) => itemIndex !== index) };
    });
    setSaved(false);
  }

  async function handleSave() {
    if (!settings || saving) return;
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      const next = await updateLlmSettings({ ...settings, profiles: normalizeProfiles(settings) });
      setSettings({ ...next, profiles: normalizeProfiles(next) });
      setSaved(true);
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page console-page settings-page user-center-page">
      <header className="console-page-header workbench-header">
        <div>
          <span className="eyebrow">用户中心</span>
          <h1>全局配置</h1>
          <p>LLM 节点默认读取这里的模型配置，节点内选择的模型配置会覆盖默认配置。</p>
        </div>
      </header>

      <section className="user-center-layout">
        <aside className="user-profile-panel">
          <span className="user-profile-avatar">
            <UserRound size={24} />
          </span>
          <div>
            <b>{user?.display_name || user?.username || "admin"}</b>
            <p>{user?.role || "admin"}</p>
          </div>
          <div className="user-profile-meta">
            <span>
              <Shield size={14} />
              {user?.project_codes?.length ? user.project_codes.join(" / ") : "全部项目"}
            </span>
            <span>
              <Server size={14} />
              本地控制台
            </span>
          </div>
        </aside>

        <section className="settings-panel">
          <div className="settings-panel-title">
            <span>
              <BrainCircuit size={18} />
            </span>
            <div>
              <b>大模型配置</b>
              <p>默认模型用于兜底；下方模型配置可供每个 LLM 节点单独选择。</p>
            </div>
          </div>

          {settings ? (
            <div className="settings-form">
              <section className="settings-profile-card">
                <div className="settings-profile-card-title">
                  <b>默认模型</b>
                  <span>没有选择模型配置时使用</span>
                </div>
                <LlmProfileFields
                  profile={baseProfile(settings)}
                  showKey={showKey}
                  onToggleKey={() => setShowKey((value) => !value)}
                  onChange={(key, value) => updateBaseField(key as keyof LlmSettings, value as never)}
                  baseMode
                />
              </section>

              <div className="settings-profile-heading">
                <div>
                  <b>可选模型配置</b>
                  <span>LLM 节点可以从这些配置中选择模型</span>
                </div>
                <button className="toolbar-button" type="button" onClick={addProfile}>
                  <Plus size={15} />
                  增加模型配置
                </button>
              </div>

              {settings.profiles.map((profile, index) => (
                <section key={`${profile.key}-${index}`} className="settings-profile-card">
                  <div className="settings-profile-card-title">
                    <b>{profile.name || profile.key}</b>
                    <button type="button" onClick={() => removeProfile(index)} aria-label="删除模型配置">
                      <Trash2 size={15} />
                    </button>
                  </div>
                  <LlmProfileFields
                    profile={profile}
                    showKey={showKey}
                    onToggleKey={() => setShowKey((value) => !value)}
                    onChange={(key, value) => updateProfile(index, key, value)}
                  />
                </section>
              ))}

              <div className="settings-actions">
                {error ? <span className="settings-alert error">{error}</span> : null}
                {saved ? (
                  <span className="settings-alert ok">
                    <CheckCircle2 size={14} />
                    已保存
                  </span>
                ) : null}
                <button className="toolbar-button primary" type="button" onClick={handleSave} disabled={saving}>
                  <Save size={15} />
                  {saving ? "保存中" : "保存配置"}
                </button>
              </div>
            </div>
          ) : (
            <div className="settings-loading">{error || "正在读取配置..."}</div>
          )}
        </section>
      </section>
    </div>
  );
}

function LlmProfileFields({
  profile,
  showKey,
  baseMode = false,
  onToggleKey,
  onChange
}: {
  profile: LlmProfileSettings;
  showKey: boolean;
  baseMode?: boolean;
  onToggleKey: () => void;
  onChange: (key: keyof LlmProfileSettings, value: string | number | boolean) => void;
}) {
  return (
    <div className="settings-profile-grid">
      {!baseMode ? (
        <>
          <label className="settings-field">
            <span>配置标识</span>
            <input value={profile.key || ""} onChange={(event) => onChange("key", cleanProfileKey(event.target.value))} placeholder="quality" />
          </label>
          <label className="settings-field">
            <span>显示名称</span>
            <input value={profile.name || ""} onChange={(event) => onChange("name", event.target.value)} placeholder="默认模型" />
          </label>
        </>
      ) : null}
      <label className="settings-field wide">
        <span>API Key</span>
        <div className="secret-input">
          <input type={showKey ? "text" : "password"} value={profile.api_key || ""} onChange={(event) => onChange("api_key", event.target.value)} placeholder="sk-..." />
          <button type="button" onClick={onToggleKey} aria-label={showKey ? "隐藏密钥" : "显示密钥"}>
            {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>
      </label>
      <label className="settings-field wide">
        <span>API URL</span>
        <input value={profile.api_url || ""} onChange={(event) => onChange("api_url", event.target.value)} placeholder="https://.../chat/completions" />
      </label>
      <label className="settings-field wide">
        <span>Base URL</span>
        <input value={profile.base_url || ""} onChange={(event) => onChange("base_url", event.target.value)} placeholder="https://.../v1" />
      </label>
      <label className="settings-field">
        <span>模型名称</span>
        <input value={profile.model || ""} onChange={(event) => onChange("model", event.target.value)} placeholder="agent/minimax-m2.5" />
      </label>
      <label className="settings-field">
        <span>超时时间</span>
        <input type="number" min={1} value={profile.timeout || 60} onChange={(event) => onChange("timeout", Number(event.target.value) || 60)} />
      </label>
      <label className="settings-field">
        <span>温度</span>
        <input type="number" min={0} max={2} step={0.1} value={profile.temperature ?? 0.2} onChange={(event) => onChange("temperature", Number(event.target.value))} />
      </label>
      <label className="settings-check">
        <input type="checkbox" checked={Boolean(profile.fallback_to_mock)} onChange={(event) => onChange("fallback_to_mock", event.target.checked)} />
        <span>调用失败时使用模拟输出</span>
      </label>
    </div>
  );
}

function baseProfile(settings: LlmSettings): LlmProfileSettings {
  return {
    key: "default",
    name: "默认模型",
    api_key: settings.api_key || "",
    api_url: settings.api_url || "",
    base_url: settings.base_url || "",
    model: settings.model || "",
    timeout: settings.timeout || 60,
    temperature: settings.temperature ?? 0.2,
    fallback_to_mock: Boolean(settings.fallback_to_mock)
  };
}

function normalizeProfiles(settings: LlmSettings): LlmProfileSettings[] {
  const seen = new Set<string>();
  return (settings.profiles || [])
    .map((profile) => ({ ...baseProfile(settings), ...profile, key: cleanProfileKey(profile.key), name: profile.name || profile.key }))
    .filter((profile) => {
      if (!profile.key || seen.has(profile.key)) return false;
      seen.add(profile.key);
      return true;
    });
}

function cleanProfileKey(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").toLowerCase();
}

function nextProfileKey(keys: Set<string>): string {
  let index = keys.size + 1;
  let key = `model_${index}`;
  while (keys.has(key)) {
    index += 1;
    key = `model_${index}`;
  }
  return key;
}
