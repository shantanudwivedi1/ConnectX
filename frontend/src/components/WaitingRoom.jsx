import { Loader2, UserCheck, UserX, X } from "lucide-react";
import { VideoTile } from "./VideoGrid.jsx";
import styles from "../styles/videoComponent.module.css";

// Guest view while waiting for the host to admit them.
export default function WaitingRoom({ meetingCode, name, stream, media, onCancel }) {
  return (
    <div className={styles.lobby}>
      <div className={styles.lobbyPreview}>
        <VideoTile name={name || "You"} stream={stream} isLocal mirrored audioOn={media.audio} videoOn={media.video} />
      </div>
      <div className={`card ${styles.lobbyCard}`} role="status" aria-live="polite">
        <h2>
          <Loader2 size={20} className="spin" aria-hidden="true" /> Waiting to be let in
        </h2>
        <p className="muted">
          The host of <span className={styles.code}>{meetingCode}</span> has been told you're here. You'll join
          automatically once they let you in.
        </p>
        <div className={styles.lobbyActions}>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Leave waiting room
          </button>
        </div>
      </div>
    </div>
  );
}

// Host banner listing people in the waiting room.
export function LobbyBanner({ users, onAdmit, onReject, onAdmitAll, onClose }) {
  if (!users.length) return null;
  return (
    <section className={styles.lobbyBanner} aria-label="Waiting room requests" aria-live="polite">
      <div className={styles.lobbyBannerHeader}>
        <strong>
          {users.length === 1 ? "1 person wants to join" : `${users.length} people want to join`}
        </strong>
        <div className={styles.lobbyBannerActions}>
          {users.length > 1 && (
            <button type="button" className="btn btn-primary btn-sm" onClick={onAdmitAll}>
              Admit all
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Hide requests">
            <X size={16} />
          </button>
        </div>
      </div>
      <ul className={styles.lobbyList}>
        {users.map((u) => (
          <li key={u.socketId} className={styles.lobbyItem}>
            <span className={styles.lobbyName}>{u.name}</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onAdmit(u.socketId)}>
              <UserCheck size={16} aria-hidden="true" /> Admit
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onReject(u.socketId)}>
              <UserX size={16} aria-hidden="true" /> Deny
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
