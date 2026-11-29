import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Video, Plus, LogIn, LogOut, History, RefreshCw, Crown } from "lucide-react";
import { useAuth } from "../contexts/AuthContext.jsx";
import withAuth from "../utils/withAuth.jsx";
import { generateMeetingCode, normalizeMeetingCode } from "../utils/meetingCode.js";

const formatDate = (value) =>
  new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function HomePage() {
  const navigate = useNavigate();
  const { user, logout, getHistory, addToHistory } = useAuth();
  // e.g. "The host removed you from the meeting." passed from VideoMeet
  const flash = useLocation().state?.notice;

  const [code, setCode] = useState("");
  const [joinError, setJoinError] = useState("");
  const [busy, setBusy] = useState(false);

  const [meetings, setMeetings] = useState([]);
  const [historyState, setHistoryState] = useState("loading"); // loading | ready | error
  const [historyError, setHistoryError] = useState("");

  const loadHistory = useCallback(async () => {
    setHistoryState("loading");
    try {
      setMeetings(await getHistory());
      setHistoryState("ready");
    } catch (err) {
      setHistoryError(err.message);
      setHistoryState("error");
    }
  }, [getHistory]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const enterMeeting = async (meetingCode) => {
    setBusy(true);
    setJoinError("");
    try {
      await addToHistory(meetingCode);
      navigate(`/${meetingCode}`);
    } catch (err) {
      setJoinError(err.message);
      setBusy(false);
    }
  };

  const handleJoin = (e) => {
    e.preventDefault();
    const normalized = normalizeMeetingCode(code);
    if (!normalized) {
      setJoinError("Enter a valid meeting code (letters, numbers and dashes).");
      return;
    }
    enterMeeting(normalized);
  };

  const handleLogout = async () => {
    await logout();
    navigate("/", { replace: true });
  };

  return (
    <div className="home">
      <header className="topbar">
        <Link to="/home" className="brand">
          <Video size={24} aria-hidden="true" /> ConnectX
        </Link>
        <div className="topbar-actions">
          <span className="muted user-chip">
            {user.name} <span className="dim">{user.email}</span>
          </span>
          <button type="button" className="btn btn-ghost" onClick={handleLogout}>
            <LogOut size={18} aria-hidden="true" /> Log out
          </button>
        </div>
      </header>

      {flash && (
        <p className="flash" role="status">
          {flash}
        </p>
      )}
      <main className="home-grid">
        <section className="card">
          <h2>Start or join a meeting</h2>
          <button
            type="button"
            className="btn btn-primary btn-block"
            disabled={busy}
            onClick={() => enterMeeting(generateMeetingCode())}
          >
            <Plus size={18} aria-hidden="true" /> New meeting
          </button>

          <div className="divider">
            <span>or</span>
          </div>

          <form onSubmit={handleJoin} noValidate>
            <label htmlFor="join-code" className="label">
              Meeting code
            </label>
            <div className="input-row">
              <input
                id="join-code"
                className="input"
                placeholder="abc-defg-hij"
                value={code}
                onChange={(e) => {
                  setCode(e.target.value);
                  setJoinError("");
                }}
                autoComplete="off"
              />
              <button type="submit" className="btn btn-secondary" disabled={busy}>
                <LogIn size={18} aria-hidden="true" /> Join
              </button>
            </div>
          </form>
          {joinError && (
            <p className="form-error" role="alert">
              {joinError}
            </p>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <h2>
              <History size={20} aria-hidden="true" /> Meeting history
            </h2>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={loadHistory}
              aria-label="Refresh history"
              disabled={historyState === "loading"}
            >
              <RefreshCw size={18} aria-hidden="true" />
            </button>
          </div>

          {historyState === "loading" && <p className="muted">Loading…</p>}
          {historyState === "error" && (
            <p className="form-error" role="alert">
              {historyError}
            </p>
          )}
          {historyState === "ready" && meetings.length === 0 && (
            <p className="muted">No meetings yet. Start one and it will show up here.</p>
          )}
          {historyState === "ready" && meetings.length > 0 && (
            <ul className="history-list">
              {meetings.map((m) => (
                <li key={m.id} className="history-item">
                  <div>
                    <p className="history-code">
                      {m.meetingCode}
                      {m.isHost && (
                        <span className="badge">
                          <Crown size={12} aria-hidden="true" /> Host
                        </span>
                      )}
                    </p>
                    <p className="muted small">
                      {formatDate(m.startTime)}
                      {!m.isHost && m.host && ` · hosted by ${m.host.name}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => enterMeeting(m.meetingCode)}
                  >
                    Rejoin
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}

const Home = withAuth(HomePage);
export default Home;
