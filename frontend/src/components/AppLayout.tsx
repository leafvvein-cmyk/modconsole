import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { Blocks, BookOpen, Home, ListTree, LogOut, Settings, UserRound, Workflow } from "lucide-react";
import { CurrentUser, fetchCurrentUser } from "../api/workflow";
import logoUrl from "../../平台图标.png";

const navItems = [
  { to: "/dashboard", label: "控制台", icon: Home },
  { to: "/workflows", label: "工作流", icon: Workflow },
  { to: "/plugins", label: "插件", icon: Blocks },
  { to: "/knowledge", label: "知识库", icon: BookOpen },
  { to: "/nodes", label: "节点", icon: ListTree }
];

export type AppOutletContext = {
  setWorkflowNavName: (name: string) => void;
};

export function AppLayout() {
  const [workflowNavName, setWorkflowNavName] = useState("");
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);

  useEffect(() => {
    fetchCurrentUser()
      .then(setUser)
      .catch(() => setUser(null));
  }, []);

  function handleLogout() {
    localStorage.removeItem("mod_auth_token");
    window.location.href = `${import.meta.env.BASE_URL}login`;
  }

  return (
    <div className="admin-shell">
      <header className="admin-topbar">
        <div className="brand">
          <span className="brand-mark">
            <img src={logoUrl} alt="MOD" />
          </span>
          <strong className="brand-title">MOD Console</strong>
        </div>
        <nav className="top-nav" aria-label="主导航">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isWorkflow = item.to === "/workflows" && workflowNavName;
            return (
              <NavLink key={item.to} to={item.to} className={({ isActive }) => (isActive ? "nav-link active" : "nav-link")} onClick={() => setAccountOpen(false)}>
                <Icon size={17} />
                <span>{item.label}</span>
                {isWorkflow ? (
                  <>
                    <i aria-hidden="true">|</i>
                    <strong>{workflowNavName}</strong>
                  </>
                ) : null}
              </NavLink>
            );
          })}
        </nav>
        <div className="top-account">
          <button className="account-menu-button" type="button" onClick={() => setAccountOpen((value) => !value)} aria-label="用户中心">
            <UserRound size={16} />
            <b>{user?.display_name || user?.username || "admin"}</b>
          </button>
          {accountOpen ? (
            <div className="account-menu">
              <NavLink to="/settings" onClick={() => setAccountOpen(false)}>
                <Settings size={15} />
                <span>用户中心</span>
              </NavLink>
              <button type="button" onClick={handleLogout}>
                <LogOut size={15} />
                <span>退出登录</span>
              </button>
            </div>
          ) : null}
        </div>
      </header>
      <main className="admin-main">
        <Outlet context={{ setWorkflowNavName } satisfies AppOutletContext} />
      </main>
    </div>
  );
}
