import { useEffect, useRef, useState } from "react";
import { Send, X } from "lucide-react";
import styles from "../styles/videoComponent.module.css";

const formatTime = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export default function ChatPanel({ messages, selfId, onSend, onClose }) {
  const [draft, setDraft] = useState("");
  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const submit = (e) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onSend(draft);
    setDraft("");
  };

  return (
    <aside className={styles.chat} aria-label="In-meeting chat">
      <div className={styles.chatHeader}>
        <h2>Chat</h2>
        <button type="button" className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close chat">
          <X size={18} />
        </button>
      </div>

      <ol className={styles.messages} ref={listRef} aria-live="polite">
        {messages.length === 0 && <li className={styles.empty}>No messages yet. Say hi!</li>}
        {messages.map((m) => {
          const mine = m.socketId === selfId;
          return (
            <li key={m.id} className={`${styles.message} ${mine ? styles.mine : ""}`}>
              <div className={styles.messageMeta}>
                <span>{mine ? "You" : m.name}</span>
                <time dateTime={new Date(m.timestamp).toISOString()}>{formatTime(m.timestamp)}</time>
              </div>
              <p className={styles.messageText}>{m.text}</p>
            </li>
          );
        })}
      </ol>

      <form className={styles.chatForm} onSubmit={submit}>
        <input
          ref={inputRef}
          className="input"
          value={draft}
          maxLength={1000}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Send a message"
          aria-label="Message"
        />
        <button type="submit" className="btn btn-primary btn-icon" disabled={!draft.trim()} aria-label="Send">
          <Send size={18} />
        </button>
      </form>
    </aside>
  );
}
