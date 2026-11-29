import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Video, MonitorUp, MessageSquare, LogIn } from "lucide-react";
import { useAuth } from "../contexts/AuthContext.jsx";
import { normalizeMeetingCode } from "../utils/meetingCode.js";

export default function Landing() {
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();
  // e.g. "The host removed you from the meeting." passed from VideoMeet
  const flash = useLocation().state?.notice;
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  const joinAsGuest = (e) => {
    e.preventDefault();
    const normalized = normalizeMeetingCode(code);
    if (!normalized) {
      setError("Enter a valid meeting code (letters, numbers and dashes).");
      return;
    }
    navigate(`/${normalized}`);
  };

  return (
    <div className="landing">
      <header className="topbar">
        <Link to="/" className="brand">
          <Video size={24} aria-hidden="true" /> ConnectX
        </Link>
        <nav className="topbar-actions">
          {isAuthenticated ? (
            <Link to="/home" className="btn btn-primary">
              Go to dashboard
            </Link>
          ) : (
            <>
              <Link to="/auth?mode=login" className="btn btn-ghost">
                Log in
              </Link>
              <Link to="/auth?mode=register" className="btn btn-primary">
                Sign up
              </Link>
            </>
          )}
        </nav>
      </header>

      {flash && (
        <p className="flash" role="status">
          {flash}
        </p>
      )}
      <main className="hero">
        <section className="hero-copy">
          <h1>Video meetings that run in your browser.</h1>
          <p className="lead">
            Host or join a call with a meeting code. No installs: video, screen sharing and chat
            work in the browser.
          </p>

          <form className="join-form" onSubmit={joinAsGuest} noValidate>
            <label htmlFor="guest-code" className="label">
              Join as a guest
            </label>
            <div className="input-row">
              <input
                id="guest-code"
                className="input"
                placeholder="Meeting code, e.g. abc-defg-hij"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setError("");
                }}
                autoComplete="off"
              />
              <button type="submit" className="btn btn-primary">
                <LogIn size={18} aria-hidden="true" /> Join
              </button>
            </div>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </form>
        </section>

        <ul className="features">
          <li>
            <Video size={22} aria-hidden="true" />
            <div>
              <h3>Peer-to-peer video</h3>
              <p className="muted">Audio and video go directly between participants over WebRTC.</p>
            </div>
          </li>
          <li>
            <MonitorUp size={22} aria-hidden="true" />
            <div>
              <h3>Screen sharing</h3>
              <p className="muted">Share a tab, a window or your whole screen.</p>
            </div>
          </li>
          <li>
            <MessageSquare size={22} aria-hidden="true" />
            <div>
              <h3>In-meeting chat</h3>
              <p className="muted">Send messages to everyone in the call.</p>
            </div>
          </li>
        </ul>
      </main>
    </div>
  );
}
