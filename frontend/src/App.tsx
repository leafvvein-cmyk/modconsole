import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "./components/AppLayout";
import { ProtectedRoute } from "./components/ProtectedRoute";
import { DashboardPage } from "./routes/DashboardPage";
import { KnowledgeBasePage } from "./routes/KnowledgeBasePage";
import { LoginPage } from "./routes/LoginPage";
import { NodeCatalogPage } from "./routes/NodeCatalogPage";
import { PluginListPage } from "./routes/PluginListPage";
import { SettingsPage } from "./routes/SettingsPage";
import { WorkflowDetailPage } from "./routes/WorkflowDetailPage";
import { WorkflowListPage } from "./routes/WorkflowListPage";

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/workflows" element={<WorkflowListPage />} />
          <Route path="/workflows/:appId" element={<WorkflowDetailPage />} />
          <Route path="/plugins" element={<PluginListPage />} />
          <Route path="/knowledge" element={<KnowledgeBasePage />} />
          <Route path="/nodes" element={<NodeCatalogPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
