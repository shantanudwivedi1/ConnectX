import { useEffect, useRef } from "react";
import { MicOff, MonitorUp, Loader2, Crown, UserMinus } from "lucide-react";
import styles from "../styles/videoComponent.module.css";

const initials = (name = "") =>
  name
    .replace(/\(You\)$/, "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || "")
    .join("") || "?";

const CONNECTING_STATES = new Set(["new", "connecting"]);

export function VideoTile({
  name,
  stream,
  isLocal = false,
  mirrored = false,
  audioOn,
  videoOn,
  screen,
  connectionState,
  isHostTile = false,
  speaking = false,
  reconnecting = false,
  onMute,
  onRemove,
  tileId,
}) {
  const videoRef = useRef(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream || null;
    if (stream) el.play().catch(() => {});
  }, [stream]);

  const showVideo = Boolean(stream) && videoOn;
  const connecting = !isLocal && CONNECTING_STATES.has(connectionState);
  const restoring = !isLocal && (reconnecting || connectionState === "disconnected");
  const failed = !isLocal && !restoring && connectionState === "failed";

  return (
    <div
      className={`${styles.tile} ${screen ? styles.tileScreen : ""} ${speaking ? styles.speaking : ""}`}
      data-tile-id={tileId}
      data-name={name}
      data-video-on={String(showVideo)}
      data-screen={String(Boolean(screen))}
      data-speaking={String(speaking)}
    >
      {/* Always mounted: remote audio plays through this element even when video is off. */}
      <video
        ref={videoRef}
        className={`${styles.video} ${mirrored ? styles.mirrored : ""} ${showVideo ? "" : styles.hidden}`}
        autoPlay
        playsInline
        muted={isLocal}
      />
      {!showVideo && (
        <div className={styles.avatar} aria-hidden="true">
          {initials(name)}
        </div>
      )}
      {(connecting || restoring || failed) && (
        <div className={styles.tileStatus} role="status">
          {!failed && <Loader2 size={16} className="spin" aria-hidden="true" />}
          {connecting ? "Connecting…" : restoring ? "Reconnecting…" : "Connection lost"}
        </div>
      )}
      {(onMute || onRemove) && (
        <div className={styles.tileActions}>
          {onMute && (
            <button
              type="button"
              className={styles.tileBtn}
              onClick={onMute}
              disabled={!audioOn}
              title={audioOn ? `Mute ${name}` : `${name} is muted`}
              aria-label={`Mute ${name}`}
            >
              <MicOff size={16} />
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              className={`${styles.tileBtn} ${styles.tileBtnDanger}`}
              onClick={onRemove}
              title={`Remove ${name}`}
              aria-label={`Remove ${name} from the meeting`}
            >
              <UserMinus size={16} />
            </button>
          )}
        </div>
      )}
      <div className={styles.label}>
        {isHostTile && <Crown size={14} aria-label="Host" />}
        {!audioOn && <MicOff size={14} aria-label="Muted" />}
        {screen && <MonitorUp size={14} aria-label="Sharing screen" />}
        <span>{name}</span>
      </div>
    </div>
  );
}

const columnsFor = (count) => (count <= 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : 4);
const columnsForSmall = (count) => (count <= 2 ? 1 : 2);

// Highlights the active speaker (computed with the Web Audio API in
// hooks/useActiveSpeaker.js) with a green border on their tile.
export default function VideoGrid({ tiles, activeSpeakerId, containerRef }) {
  const count = tiles.length;
  return (
    <div
      ref={containerRef}
      className={styles.grid}
      style={{ "--cols": columnsFor(count), "--cols-sm": columnsForSmall(count) }}
      data-count={count}
    >
      {tiles.map(({ id, ...tile }) => (
        <VideoTile key={id} tileId={id} speaking={count > 1 && activeSpeakerId === id} {...tile} />
      ))}
    </div>
  );
}
