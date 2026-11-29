import { useEffect, useState } from "react";
import { Routes, Route } from "react-router-dom";
import { io } from "socket.io-client";
import { Video } from "lucide-react";
import environment from "./environment.js";

// Phase 0 placeholder: confirms the Socket.IO handshake with the backend.
// Real pages (Landing, Authentication, Home, VideoMeet) arrive in Phase 1+.
function StatusPage() {
  const [status, setStatus] = useState("connecting");
  const [socketId, setSocketId] = useState(null);

  useEffect(() => {
    const socket = io(environment.socketUrl, { withCredentials: true });
    socket.on("connect", () => {
      setStatus("connected");
      setSocketId(socket.id);
    });
    socket.on("connect_error", () => setStatus("error"));
    socket.on("disconnect", () => setStatus("disconnected"));
    return () => socket.disconnect();
  }, []);

  return (
    <main className="status-page">
      <h1>
        <Video size={32} aria-hidden="true" /> ConnectX
      </h1>
      <p>Backend: {environment.backendUrl}</p>
      <p>
        Socket.IO: <strong data-status={status}>{status}</strong>
        {socketId && <span> ({socketId})</span>}
      </p>
    </main>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="*" element={<StatusPage />} />
    </Routes>
  );
}
