import { useEffect, useRef } from "react";
import {
  Crown,
  Mic,
  MicOff,
  Video,
  VideoOff,
  MonitorUp,
  Circle,
  UserMinus,
  UserCheck,
  UserX,
  X,
  Loader2,
  AudioLines,
} from "lucide-react";
import styles from "../styles/videoComponent.module.css";

const STATUS_TEXT = {
  new: "Connecting…",
  connecting: "Connecting…",
  disconnected: "Reconnecting…",
  failed: "Connection lost",
};

function ParticipantRow({ p, isHost, activeSpeakerId, onMute, onRemove }) {
  const speaking = activeSpeakerId === p.id;
  const status = p.reconnecting ? "Reconnecting…" : !p.isSelf ? STATUS_TEXT[p.connectionState] : null;

  return (
    <li className={`${styles.personRow} ${speaking ? styles.personSpeaking : ""}`}>
      <div className={styles.personMain}>
        <span className={styles.personName}>
          {p.name}
          {p.isSelf && <span className="dim"> (You)</span>}
        </span>
        <span className={styles.personTags}>
          {p.isHostTile && (
            <span className={styles.tag}>
              <Crown size={12} aria-hidden="true" /> Host
            </span>
          )}
          {p.recording && (
            <span className={`${styles.tag} ${styles.tagRec}`}>
              <Circle size={10} aria-hidden="true" fill="currentColor" /> Recording
            </span>
          )}
          {speaking && (
            <span className={`${styles.tag} ${styles.tagSpeaking}`}>
              <AudioLines size={12} aria-hidden="true" /> Speaking
            </span>
          )}
          {status && (
            <span className={styles.tag}>
              {status !== "Connection lost" && <Loader2 size={12} className="spin" aria-hidden="true" />}
              {status}
            </span>
          )}
        </span>
      </div>

      <span className={styles.personMedia}>
        {p.audioOn ? <Mic size={16} aria-label="Mic on" /> : <MicOff size={16} className={styles.mediaOff} aria-label="Mic off" />}
        {p.videoOn ? (
          <Video size={16} aria-label="Camera on" />
        ) : (
          <VideoOff size={16} className={styles.mediaOff} aria-label="Camera off" />
        )}
        {p.screen && <MonitorUp size={16} aria-label="Sharing screen" />}
      </span>

      {isHost && !p.isSelf && (
        <span className={styles.personActions}>
          <button
            type="button"
            className={styles.tileBtn}
            onClick={() => onMute(p.id)}
            disabled={!p.audioOn}
            aria-label={`Mute ${p.name}`}
            title={p.audioOn ? `Mute ${p.name}` : `${p.name} is muted`}
          >
            <MicOff size={16} />
          </button>
          <button
            type="button"
            className={`${styles.tileBtn} ${styles.tileBtnDanger}`}
            onClick={() => onRemove(p.id)}
            aria-label={`Remove ${p.name} from the meeting`}
            title={`Remove ${p.name}`}
          >
            <UserMinus size={16} />
          </button>
        </span>
      )}
    </li>
  );
}

/**
 * Side drawer listing everyone in the call with live mic / camera / screen /
 * recording / connection state. The host also sees moderation buttons and
 * the waiting room.
 */
export default function ParticipantDrawer({
  participants,
  waitingUsers = [],
  isHost,
  activeSpeakerId,
  onMute,
  onRemove,
  onAdmit,
  onReject,
  onClose,
}) {
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  return (
    <aside className={`${styles.chat} ${styles.drawer}`} aria-label="Participants">
      <div className={styles.chatHeader}>
        <h2>Participants ({participants.length})</h2>
        <button
          ref={closeRef}
          type="button"
          className="btn btn-ghost btn-icon"
          onClick={onClose}
          aria-label="Close participants"
        >
          <X size={18} />
        </button>
      </div>

      <div className={styles.drawerBody}>
        {isHost && waitingUsers.length > 0 && (
          <section>
            <h3 className={styles.drawerSection}>Waiting ({waitingUsers.length})</h3>
            <ul className={styles.people}>
              {waitingUsers.map((u) => (
                <li key={u.socketId} className={styles.personRow}>
                  <span className={styles.personName}>{u.name}</span>
                  <span className={styles.personActions}>
                    <button
                      type="button"
                      className={styles.tileBtn}
                      onClick={() => onAdmit(u.socketId)}
                      aria-label={`Admit ${u.name}`}
                      title="Admit"
                    >
                      <UserCheck size={16} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.tileBtn} ${styles.tileBtnDanger}`}
                      onClick={() => onReject(u.socketId)}
                      aria-label={`Deny ${u.name}`}
                      title="Deny"
                    >
                      <UserX size={16} />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section>
          {isHost && waitingUsers.length > 0 && <h3 className={styles.drawerSection}>In the call</h3>}
          <ul className={styles.people}>
            {participants.map((p) => (
              <ParticipantRow
                key={p.id}
                p={p}
                isHost={isHost}
                activeSpeakerId={activeSpeakerId}
                onMute={onMute}
                onRemove={onRemove}
              />
            ))}
          </ul>
        </section>
      </div>
    </aside>
  );
}
