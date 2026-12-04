import { Navigate, Outlet } from "react-router-dom";
import { useAuth } from "./AuthContext";
export default function ProtectedRoute() {
  const { user, loading } = useAuth();
  if (loading) return <div className="page-wrap"><div className="panel">Checking admin session…</div></div>;
  return user ? <Outlet /> : <Navigate to="/login" replace />;
}
