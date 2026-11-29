import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Video, Loader2 } from "lucide-react";
import { useAuth } from "../contexts/AuthContext.jsx";

const EMPTY = { name: "", username: "", password: "" };

export default function Authentication() {
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const { isAuthenticated, loading, login, register } = useAuth();

  const mode = params.get("mode") === "register" ? "register" : "login";
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const redirectTo = location.state?.from || "/home";

  useEffect(() => {
    setError("");
  }, [mode]);

  if (!loading && isAuthenticated) {
    return <Navigate to={redirectTo} replace />;
  }

  const switchMode = (next) => setParams({ mode: next }, { replace: true, state: location.state });

  const update = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    if (mode === "register" && !form.name.trim()) return setError("Please enter your name.");
    if (!form.username.trim() || !form.password) return setError("Username and password are required.");
    if (mode === "register" && form.password.length < 8) {
      return setError("Password must be at least 8 characters.");
    }

    setSubmitting(true);
    try {
      if (mode === "register") {
        await register(form);
      }
      await login({ username: form.username, password: form.password });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  };

  return (
    <div className="page-center">
      <div className="card auth-card">
        <Link to="/" className="brand brand-center">
          <Video size={24} aria-hidden="true" /> ConnectX
        </Link>

        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={`tab ${mode === "login" ? "tab-active" : ""}`}
            onClick={() => switchMode("login")}
          >
            Log in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={`tab ${mode === "register" ? "tab-active" : ""}`}
            onClick={() => switchMode("register")}
          >
            Sign up
          </button>
        </div>

        <form className="stack" onSubmit={handleSubmit} noValidate>
          {mode === "register" && (
            <div className="field">
              <label htmlFor="name" className="label">
                Name
              </label>
              <input id="name" className="input" value={form.name} onChange={update("name")} autoComplete="name" />
            </div>
          )}
          <div className="field">
            <label htmlFor="username" className="label">
              Username
            </label>
            <input
              id="username"
              className="input"
              value={form.username}
              onChange={update("username")}
              autoComplete="username"
              autoCapitalize="none"
            />
          </div>
          <div className="field">
            <label htmlFor="password" className="label">
              Password
            </label>
            <input
              id="password"
              type="password"
              className="input"
              value={form.password}
              onChange={update("password")}
              autoComplete={mode === "register" ? "new-password" : "current-password"}
            />
            {mode === "register" && <p className="hint">At least 8 characters.</p>}
          </div>

          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}

          <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
            {submitting && <Loader2 size={18} className="spin" aria-hidden="true" />}
            {mode === "register" ? "Create account" : "Log in"}
          </button>
        </form>
      </div>
    </div>
  );
}
