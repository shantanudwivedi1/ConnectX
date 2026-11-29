import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext.jsx";

// HOC that only renders the wrapped page for signed-in users.
export default function withAuth(WrappedComponent) {
  function AuthGuard(props) {
    const { isAuthenticated, loading } = useAuth();
    const location = useLocation();

    if (loading) {
      return (
        <div className="page-center" role="status">
          <p className="muted">Checking your session…</p>
        </div>
      );
    }

    if (!isAuthenticated) {
      return <Navigate to="/auth" replace state={{ from: location.pathname }} />;
    }

    return <WrappedComponent {...props} />;
  }

  AuthGuard.displayName = `withAuth(${WrappedComponent.displayName || WrappedComponent.name || "Component"})`;
  return AuthGuard;
}
