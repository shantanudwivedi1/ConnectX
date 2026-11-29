import { Mic, MicOff, Video, VideoOff, MonitorUp, MonitorX, MessageSquare, PhoneOff, Users, Circle, Square } from "lucide-react";

const formatElapsed = (ms) => {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${m}:${s}` : `${m}:${s}`;
};
import styles from "../styles/videoComponent.module.css";

export default function ControlBar({
  audioOn,
  videoOn,
  screenOn,
  hasMic,
  canShareScreen,
  chatOpen,
  unread,
  onToggleAudio,
  onToggleVideo,
  onToggleScreen,
  onToggleChat,
  onLeave,
  isHost = false,
  waitingCount = 0,
  participantsOpen = false,
  onToggleParticipants,
  canRecord = false,
  isRecording = false,
  recordingElapsed = 0,
  onToggleRecording,
}) {
  return (
    <nav className={styles.controls} aria-label="Call controls">
      {isRecording && (
        <span className={styles.recBadge} role="status" aria-live="polite">
          <span className={styles.recDot} aria-hidden="true" />
          REC <time>{formatElapsed(recordingElapsed)}</time>
        </span>
      )}

      <button
        type="button"
        className={`${styles.ctrlBtn} ${!audioOn ? styles.off : ""}`}
        onClick={onToggleAudio}
        disabled={!hasMic}
        aria-pressed={!audioOn}
        title={hasMic ? (audioOn ? "Mute" : "Unmute") : "No microphone"}
        aria-label={audioOn ? "Mute microphone" : "Unmute microphone"}
      >
        {audioOn ? <Mic size={20} /> : <MicOff size={20} />}
      </button>

      <button
        type="button"
        className={`${styles.ctrlBtn} ${!videoOn ? styles.off : ""}`}
        onClick={onToggleVideo}
        aria-pressed={!videoOn}
        title={videoOn ? "Turn camera off" : "Turn camera on"}
        aria-label={videoOn ? "Turn camera off" : "Turn camera on"}
      >
        {videoOn ? <Video size={20} /> : <VideoOff size={20} />}
      </button>

      {canShareScreen && (
        <button
          type="button"
          className={`${styles.ctrlBtn} ${screenOn ? styles.active : ""}`}
          onClick={onToggleScreen}
          aria-pressed={screenOn}
          title={screenOn ? "Stop sharing" : "Share screen"}
          aria-label={screenOn ? "Stop sharing screen" : "Share screen"}
        >
          {screenOn ? <MonitorX size={20} /> : <MonitorUp size={20} />}
        </button>
      )}

      <button
        type="button"
        className={`${styles.ctrlBtn} ${chatOpen ? styles.active : ""}`}
        onClick={onToggleChat}
        aria-pressed={chatOpen}
        title="Chat"
        aria-label={unread > 0 ? `Chat, ${unread} unread` : "Chat"}
      >
        <MessageSquare size={20} />
        {unread > 0 && !chatOpen && <span className={styles.unread}>{unread > 9 ? "9+" : unread}</span>}
      </button>

      {canRecord && (
        <button
          type="button"
          className={`${styles.ctrlBtn} ${isRecording ? styles.recording : ""}`}
          onClick={onToggleRecording}
          aria-pressed={isRecording}
          title={isRecording ? "Stop recording and download" : "Record meeting"}
          aria-label={isRecording ? "Stop recording" : "Start recording"}
        >
          {isRecording ? <Square size={18} fill="currentColor" /> : <Circle size={20} />}
        </button>
      )}

      <button
        type="button"
        className={`${styles.ctrlBtn} ${participantsOpen ? styles.active : ""}`}
        onClick={onToggleParticipants}
        aria-pressed={participantsOpen}
        title="Participants"
        aria-label={isHost && waitingCount > 0 ? `Participants, ${waitingCount} waiting` : "Participants"}
      >
        <Users size={20} />
        {isHost && waitingCount > 0 && (
          <span className={styles.unread}>{waitingCount > 9 ? "9+" : waitingCount}</span>
        )}
      </button>

      <button
        type="button"
        className={`${styles.ctrlBtn} ${styles.leave}`}
        onClick={onLeave}
        title="Leave call"
        aria-label="Leave call"
      >
        <PhoneOff size={20} />
      </button>
    </nav>
  );
}
