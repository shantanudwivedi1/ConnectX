import { Mic, MicOff, Video, VideoOff, MonitorUp, MonitorX, MessageSquare, PhoneOff } from "lucide-react";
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
}) {
  return (
    <nav className={styles.controls} aria-label="Call controls">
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
