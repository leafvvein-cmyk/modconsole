import { FormEvent, useState } from "react";
import { LockKeyhole, LogIn, UserRound } from "lucide-react";
import { Navigate, useNavigate } from "react-router-dom";
import { login } from "../api/workflow";
import loginBackdropUrl from "../../登陆页面.png";
import loginWordUrl from "../../登录字体.png";
import logoUrl from "../../平台图标.png";

export function LoginPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (localStorage.getItem("mod_auth_token")) {
    return <Navigate to="/dashboard" replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const result = await login(username, password);
      localStorage.setItem("mod_auth_token", result.token);
      navigate("/dashboard", { replace: true });
    } catch (exc) {
      setError(exc instanceof Error ? exc.message : String(exc));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-visual">
        <img src={loginBackdropUrl} alt="" />
      </section>
      <section className="login-panel">
        <form className="login-card" onSubmit={handleSubmit}>
          <div className="login-brand">
            <img className="login-logo" src={logoUrl} alt="MOD" />
            <img className="login-word" src={loginWordUrl} alt="登录" />
          </div>
          {error ? <div className="error-banner">{error}</div> : null}
          <label className="login-field">
            <span>用户名</span>
            <div>
              <UserRound size={17} />
              <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
            </div>
          </label>
          <label className="login-field">
            <span>密码</span>
            <div>
              <LockKeyhole size={17} />
              <input
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                type="password"
                autoComplete="current-password"
              />
            </div>
          </label>
          <button className="primary-button" type="submit" disabled={submitting}>
            <LogIn size={16} />
            {submitting ? "登录中" : "登录"}
          </button>
        </form>
      </section>
    </main>
  );
}
