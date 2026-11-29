import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Records the meeting in the browser with MediaRecorder: the visible video
 * tiles are composited onto a canvas and every participant's audio is mixed
 * with the Web Audio API. Stopping downloads a .webm file. Nothing is uploaded.
 *
 * Tiles are read from the DOM inside `containerRef` (elements with
 * data-tile-id, data-name, data-video-on, data-screen, data-speaking).
 */

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;
const GAP = 8;

const MIME_CANDIDATES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

const pickMimeType = () => {
  if (typeof window === "undefined" || typeof window.MediaRecorder === "undefined") return null;
  return MIME_CANDIDATES.find((type) => window.MediaRecorder.isTypeSupported(type)) || null;
};

const canCaptureCanvas = () =>
  typeof document !== "undefined" && typeof document.createElement("canvas").captureStream === "function";

const initials = (name = "") =>
  name
    .replace(/\(You\)$/, "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("") || "?";

function drawFrame(ctx, container) {
  ctx.fillStyle = "#0f1115";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (!container) return;

  const tiles = [...container.querySelectorAll("[data-tile-id]")];
  const n = tiles.length;
  if (!n) return;

  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const cellW = (WIDTH - GAP * (cols + 1)) / cols;
  const cellH = (HEIGHT - GAP * (rows + 1)) / rows;
  // Keep each tile 16:9 inside its cell.
  const tileW = Math.min(cellW, (cellH * 16) / 9);
  const tileH = (tileW * 9) / 16;

  tiles.forEach((tile, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    const itemsInRow = row === rows - 1 ? n - row * cols : cols;
    const rowOffset = (WIDTH - itemsInRow * tileW - (itemsInRow - 1) * GAP) / 2;
    const x = rowOffset + col * (tileW + GAP);
    const y = (HEIGHT - rows * tileH - (rows - 1) * GAP) / 2 + row * (tileH + GAP);

    ctx.save();
    ctx.fillStyle = "#0b0d11";
    ctx.fillRect(x, y, tileW, tileH);
    ctx.beginPath();
    ctx.rect(x, y, tileW, tileH);
    ctx.clip();

    const video = tile.querySelector("video");
    const name = tile.dataset.name || "";
    const showVideo = tile.dataset.videoOn === "true" && video && video.readyState >= 2 && video.videoWidth > 0;

    if (showVideo) {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const contain = tile.dataset.screen === "true";
      const scale = contain ? Math.min(tileW / vw, tileH / vh) : Math.max(tileW / vw, tileH / vh);
      const dw = vw * scale;
      const dh = vh * scale;
      ctx.drawImage(video, x + (tileW - dw) / 2, y + (tileH - dh) / 2, dw, dh);
    } else {
      const r = Math.min(tileW, tileH) * 0.16;
      ctx.fillStyle = "#2b3445";
      ctx.beginPath();
      ctx.arc(x + tileW / 2, y + tileH / 2, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#dbe4f3";
      ctx.font = `600 ${Math.round(r * 0.8)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(initials(name), x + tileW / 2, y + tileH / 2);
    }

    if (name) {
      ctx.font = "500 16px system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const label = name.length > 32 ? `${name.slice(0, 31)}…` : name;
      const w = ctx.measureText(label).width + 16;
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillRect(x + 8, y + tileH - 34, w, 26);
      ctx.fillStyle = "#fff";
      ctx.fillText(label, x + 16, y + tileH - 21);
    }
    ctx.restore();

    if (tile.dataset.speaking === "true") {
      ctx.strokeStyle = "#22c55e";
      ctx.lineWidth = 4;
      ctx.strokeRect(x + 2, y + 2, tileW - 4, tileH - 4);
    }
  });
}

const timestamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");

export default function useMeetingRecorder({ containerRef, audioTracks = [], meetingCode = "meeting" }) {
  const [mimeType] = useState(pickMimeType);
  const supported = Boolean(mimeType) && canCaptureCanvas();
  const [isRecording, setIsRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState(null);

  const sessionRef = useRef(null);

  // Connect any audio track not yet in the mix (participants join mid-recording).
  const syncAudio = useCallback((tracks) => {
    const session = sessionRef.current;
    if (!session) return;
    const live = new Set();
    tracks.forEach((track) => {
      if (!track || track.readyState !== "live") return;
      live.add(track.id);
      if (session.sources.has(track.id)) return;
      try {
        const source = session.audioCtx.createMediaStreamSource(new MediaStream([track]));
        source.connect(session.destination);
        session.sources.set(track.id, source);
      } catch (err) {
        console.warn("Could not add audio track to recording", err);
      }
    });
    for (const [id, source] of session.sources) {
      if (!live.has(id)) {
        source.disconnect();
        session.sources.delete(id);
      }
    }
  }, []);

  const cleanup = useCallback(() => {
    const session = sessionRef.current;
    if (!session) return;
    sessionRef.current = null;
    clearInterval(session.drawTimer);
    clearInterval(session.clockTimer);
    session.canvasStream.getTracks().forEach((t) => t.stop());
    session.sources.forEach((s) => s.disconnect());
    session.audioCtx.close().catch(() => {});
  }, []);

  const start = useCallback(() => {
    if (!supported || sessionRef.current) return false;
    setError(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      const ctx = canvas.getContext("2d");
      drawFrame(ctx, containerRef.current);
      const canvasStream = canvas.captureStream(FPS);

      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      audioCtx.resume().catch(() => {});
      const destination = audioCtx.createMediaStreamDestination();

      const stream = new MediaStream([...canvasStream.getVideoTracks(), ...destination.stream.getAudioTracks()]);
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 });
      const chunks = [];
      const startedAt = Date.now();

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        cleanup();
        setIsRecording(false);
        setElapsedMs(0);
        if (!chunks.length) {
          setError("The recording was empty.");
          return;
        }
        const blob = new Blob(chunks, { type: "video/webm" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `connectx-${meetingCode}-${timestamp()}.webm`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      };
      recorder.onerror = (e) => {
        setError(e?.error?.message || "Recording failed.");
      };

      sessionRef.current = {
        recorder,
        canvasStream,
        audioCtx,
        destination,
        sources: new Map(),
        // Note: browsers throttle timers in background tabs, so the video
        // frame rate drops if this tab is hidden while recording.
        drawTimer: setInterval(() => drawFrame(ctx, containerRef.current), 1000 / FPS),
        clockTimer: setInterval(() => setElapsedMs(Date.now() - startedAt), 500),
      };
      syncAudio(audioTracks);
      recorder.start(1000);
      setElapsedMs(0);
      setIsRecording(true);
      return true;
    } catch (err) {
      cleanup();
      setError(err?.message || "Recording could not start.");
      return false;
    }
  }, [supported, mimeType, containerRef, meetingCode, audioTracks, syncAudio, cleanup]);

  const stop = useCallback(() => {
    const recorder = sessionRef.current?.recorder;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }, []);

  // Keep the audio mix in sync while recording.
  useEffect(() => {
    if (isRecording) syncAudio(audioTracks);
  }, [isRecording, audioTracks, syncAudio]);

  // Leaving the page stops the recording; onstop still saves what was captured.
  useEffect(() => stop, [stop]);

  return { supported, isRecording, elapsedMs, error, start, stop };
}
