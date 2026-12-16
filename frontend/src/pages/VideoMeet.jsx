/**
 * Meeting page: owns local media, RTCPeerConnections and the signaling socket.
 * UI pieces (VideoGrid, ControlBar, ChatPanel) are presentational.
 *
 * Socket events must stay in sync with backend/src/controllers/socketManager.js:
 *   emits:    join-request, admit-user, reject-user, force-mute, kick-participant,
 *             signal, chat-message, media-state, recording-state, leave-call
 *   listens:  join-pending, user-waiting, waiting-list, user-admitted, join-rejected,
 *             room-joined, host-changed, user-joined, user-left, user-reconnecting,
 *             user-reconnected, force-muted, kicked, signal, chat-message, media-state,
 *             recording-state, call-error
 *
 * Connection model: on room-joined, this client offers to every existing peer;
 * peers that were already in the room only answer incoming offers. The side that
 * made the original offer also drives ICE restarts for that connection.
 *
 * Reconnection: a briefly dropped socket is recovered by Socket.IO with the same
 * id (peer connections are kept and ICE is restarted if needed). If recovery
 * fails, join-request carries the rejoinToken from room-joined so the server lets
 * us straight back in without the waiting room.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { io } from "socket.io-client";
import { Mic, MicOff, Video as VideoIcon, VideoOff, Copy, Check, Loader2 } from "lucide-react";
import environment from "../environment.js";
import { useAuth } from "../contexts/AuthContext.jsx";
import { normalizeMeetingCode } from "../utils/meetingCode.js";
import VideoGrid, { VideoTile } from "../components/VideoGrid.jsx";
import ControlBar from "../components/ControlBar.jsx";
import ChatPanel from "../components/ChatPanel.jsx";
import WaitingRoom, { LobbyBanner } from "../components/WaitingRoom.jsx";
import ParticipantDrawer from "../components/ParticipantDrawer.jsx";
import useMeetingRecorder from "../hooks/useMeetingRecorder.js";
import useActiveSpeaker from "../hooks/useActiveSpeaker.js";
import styles from "../styles/videoComponent.module.css";

const VIDEO_CONSTRAINTS = { width: { ideal: 1280 }, height: { ideal: 720 } };
const AUDIO_CONSTRAINTS = { echoCancellation: true, noiseSuppression: true };

const MAX_ICE_RESTARTS = 5;
const DISCONNECTED_GRACE_MS = 2500; // "disconnected" often recovers by itself

const rejoinKey = (code) => `connectx_rejoin_${code}`;
const readRejoinToken = (code) => {
  try {
    return sessionStorage.getItem(rejoinKey(code));
  } catch {
    return null;
  }
};
const writeRejoinToken = (code, token) => {
  try {
    if (token) sessionStorage.setItem(rejoinKey(code), token);
    else sessionStorage.removeItem(rejoinKey(code));
  } catch {
    /* storage unavailable: a refresh will go through the waiting room */
  }
};

const hasMediaDevices = () => typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
const canShareScreen = () => typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia);

// Ask for camera + mic, falling back to whichever one is available.
async function acquireMedia() {
  if (!hasMediaDevices()) {
    return { audio: null, video: null, note: "This browser can't access a camera or microphone (HTTPS is required)." };
  }
  const gum = (c) => navigator.mediaDevices.getUserMedia(c);
  try {
    const s = await gum({ video: VIDEO_CONSTRAINTS, audio: AUDIO_CONSTRAINTS });
    return { audio: s.getAudioTracks()[0] || null, video: s.getVideoTracks()[0] || null, note: null };
  } catch {
    /* try each device separately */
  }
  const [a, v] = await Promise.allSettled([gum({ audio: AUDIO_CONSTRAINTS }), gum({ video: VIDEO_CONSTRAINTS })]);
  const audio = a.status === "fulfilled" ? a.value.getAudioTracks()[0] : null;
  const video = v.status === "fulfilled" ? v.value.getVideoTracks()[0] : null;
  let note = null;
  if (!audio && !video) note = "No camera or microphone access. You can still join, watch and chat.";
  else if (!audio) note = "Microphone unavailable. Others won't hear you.";
  else if (!video) note = "Camera unavailable. Others will see your name instead.";
  return { audio, video, note };
}

export default function VideoMeet() {
  const { meetingCode: rawCode } = useParams();
  const meetingCode = normalizeMeetingCode(rawCode);
  const navigate = useNavigate();
  const { user, isAuthenticated, getToken, addToHistory } = useAuth();

  const [phase, setPhase] = useState("lobby"); // lobby | joining | waiting | rejected | in-call
  const [mediaReady, setMediaReady] = useState(false);
  const [name, setName] = useState("");
  const [selfId, setSelfId] = useState(null);
  const [localPreview, setLocalPreview] = useState(null);
  const [media, setMedia] = useState({ audio: false, video: false, screen: false });
  const [hasMic, setHasMic] = useState(false);
  const [peers, setPeers] = useState([]); // { socketId, name, media, stream, connectionState, reconnecting, recording }
  const [messages, setMessages] = useState([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [notice, setNotice] = useState(null);
  const [copied, setCopied] = useState(false);
  const [hostSocketId, setHostSocketId] = useState(null);
  const [waitingUsers, setWaitingUsers] = useState([]); // host only
  const [lobbyOpen, setLobbyOpen] = useState(true);
  const [rejectedMessage, setRejectedMessage] = useState("");
  const [participantsOpen, setParticipantsOpen] = useState(false);

  // --- WebRTC / socket state (refs so socket handlers never see stale values) ---
  const socketRef = useRef(null);
  const peerConnectionsRef = useRef({}); // socketId -> RTCPeerConnection
  const remoteStreamsRef = useRef({}); // socketId -> MediaStream
  const pendingCandidatesRef = useRef({}); // socketId -> RTCIceCandidateInit[]
  const signalQueuesRef = useRef({}); // socketId -> Promise (serializes signal handling per peer)
  const localStreamRef = useRef(null); // MediaStream with the mic track and camera track (when on)
  const audioTrackRef = useRef(null);
  const cameraTrackRef = useRef(null);
  const screenTrackRef = useRef(null);
  const mediaStateRef = useRef({ audio: false, video: false, screen: false });
  const chatOpenRef = useRef(false);
  const nameRef = useRef("");
  const phaseRef = useRef("lobby");
  const initiatorRef = useRef({}); // socketId -> true when we sent the original offer
  const iceRestartRef = useRef({}); // socketId -> { attempts, timer }
  const rejoinTokenRef = useRef(meetingCode ? readRejoinToken(meetingCode) : null);
  const isRecordingRef = useRef(false);
  const gridRef = useRef(null);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    if (user?.name) setName((current) => current || user.name);
  }, [user]);

  useEffect(() => {
    nameRef.current = name;
  }, [name]);

  useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) setUnread(0);
  }, [chatOpen]);

  // ---------- Local media helpers ----------

  const refreshLocalPreview = () => {
    const tracks = [];
    if (screenTrackRef.current) tracks.push(screenTrackRef.current);
    else if (cameraTrackRef.current) tracks.push(cameraTrackRef.current);
    setLocalPreview(tracks.length ? new MediaStream(tracks) : null);
  };

  const outgoingTrack = (kind) =>
    kind === "audio" ? audioTrackRef.current : screenTrackRef.current || cameraTrackRef.current;

  const publishMedia = (patch) => {
    const next = { ...mediaStateRef.current, ...patch };
    mediaStateRef.current = next;
    setMedia(next);
    socketRef.current?.emit("media-state", next);
  };

  // Swap the outgoing video on every peer connection without renegotiating.
  const replaceVideoForAllPeers = (track) => {
    Object.values(peerConnectionsRef.current).forEach((pc) => {
      pc.getTransceivers()
        .filter((t) => t.receiver.track?.kind === "video" && !t.stopped)
        .forEach((t) => t.sender.replaceTrack(track).catch((err) => console.warn("replaceTrack failed", err)));
    });
  };

  // ---------- Peer state helpers ----------

  const upsertPeer = (socketId, patch) => {
    setPeers((list) => {
      const idx = list.findIndex((p) => p.socketId === socketId);
      if (idx === -1) {
        return [
          ...list,
          {
            socketId,
            name: "Guest",
            media: { audio: false, video: false, screen: false },
            stream: null,
            reconnecting: false,
            recording: false,
            ...patch,
          },
        ];
      }
      const next = [...list];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  // Status updates (mic/camera, recording, reconnecting) only change peers we
  // already know. Never add a tile for an unknown id, including our own.
  const updatePeer = (socketId, patch) => {
    if (!socketId || socketId === socketRef.current?.id) return;
    setPeers((list) => {
      const idx = list.findIndex((p) => p.socketId === socketId);
      if (idx === -1) return list;
      const next = [...list];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  const closePeerConnection = (socketId) => {
    const pc = peerConnectionsRef.current[socketId];
    if (pc) {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
    clearTimeout(iceRestartRef.current[socketId]?.timer);
    delete iceRestartRef.current[socketId];
    delete initiatorRef.current[socketId];
    delete peerConnectionsRef.current[socketId];
    delete remoteStreamsRef.current[socketId];
    delete pendingCandidatesRef.current[socketId];
  };

  const removePeer = (socketId) => {
    closePeerConnection(socketId);
    delete signalQueuesRef.current[socketId];
    setPeers((list) => list.filter((p) => p.socketId !== socketId));
  };

  // ---------- RTCPeerConnection lifecycle ----------

  const createPeerConnection = (peerId) => {
    // Keep candidates that arrived before this connection existed.
    const queued = pendingCandidatesRef.current[peerId];
    closePeerConnection(peerId);
    if (queued) pendingCandidatesRef.current[peerId] = queued;
    const pc = new RTCPeerConnection({ iceServers: environment.iceServers });
    peerConnectionsRef.current[peerId] = pc;

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socketRef.current?.emit("signal", {
          to: peerId,
          data: { type: "candidate", candidate: event.candidate.toJSON() },
        });
      }
    };

    pc.ontrack = (event) => {
      let stream = remoteStreamsRef.current[peerId];
      if (!stream) {
        stream = new MediaStream();
        remoteStreamsRef.current[peerId] = stream;
      }
      if (!stream.getTracks().includes(event.track)) stream.addTrack(event.track);
      // New MediaStream identity so the tile re-binds srcObject.
      upsertPeer(peerId, { stream: new MediaStream(stream.getTracks()) });
    };

    pc.onconnectionstatechange = () => {
      if (peerConnectionsRef.current[peerId] !== pc) return;
      const state = pc.connectionState;
      upsertPeer(peerId, { connectionState: state });
      if (state === "connected") {
        const st = iceRestartRef.current[peerId];
        if (st) {
          clearTimeout(st.timer);
          st.attempts = 0;
        }
      } else if (state === "disconnected") {
        scheduleIceRestart(peerId, DISCONNECTED_GRACE_MS);
      } else if (state === "failed") {
        scheduleIceRestart(peerId, 0);
      }
    };

    upsertPeer(peerId, { connectionState: pc.connectionState });
    return pc;
  };

  const flushCandidates = async (peerId, pc) => {
    const queued = pendingCandidatesRef.current[peerId] || [];
    delete pendingCandidatesRef.current[peerId];
    for (const candidate of queued) {
      await pc.addIceCandidate(candidate).catch((err) => console.warn("addIceCandidate failed", err));
    }
  };

  const sendOffer = async (peerId) => {
    const pc = createPeerConnection(peerId);
    initiatorRef.current[peerId] = true;
    // One sendrecv transceiver per kind; tracks are swapped later with replaceTrack.
    pc.addTransceiver(outgoingTrack("audio") || "audio", { direction: "sendrecv" });
    pc.addTransceiver(outgoingTrack("video") || "video", { direction: "sendrecv" });
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socketRef.current?.emit("signal", { to: peerId, data: { type: "offer", sdp: pc.localDescription.sdp } });
  };

  const handleSignal = async (from, data) => {
    if (data.type === "offer") {
      // An offer on an existing connection is a renegotiation / ICE restart: keep the
      // connection (and its media). Otherwise this is a new peer.
      let pc = peerConnectionsRef.current[from];
      const isNew = !pc || pc.signalingState === "closed";
      if (isNew) pc = createPeerConnection(from);
      await pc.setRemoteDescription({ type: "offer", sdp: data.sdp });
      if (isNew) {
        for (const t of pc.getTransceivers()) {
          const kind = t.receiver.track?.kind;
          if (!kind) continue;
          t.direction = "sendrecv";
          await t.sender.replaceTrack(outgoingTrack(kind));
        }
      }
      await flushCandidates(from, pc);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socketRef.current?.emit("signal", { to: from, data: { type: "answer", sdp: pc.localDescription.sdp } });
      return;
    }

    const pc = peerConnectionsRef.current[from];

    if (data.type === "answer") {
      if (pc && pc.signalingState === "have-local-offer") {
        await pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
        await flushCandidates(from, pc);
      }
      return;
    }

    if (data.type === "candidate" && data.candidate) {
      if (pc && pc.remoteDescription) {
        await pc.addIceCandidate(data.candidate).catch((err) => console.warn("addIceCandidate failed", err));
      } else {
        (pendingCandidatesRef.current[from] ||= []).push(data.candidate);
      }
    }
  };

  const enqueue = (peerId, task, label) => {
    const prev = signalQueuesRef.current[peerId] || Promise.resolve();
    signalQueuesRef.current[peerId] = prev.then(task).catch((err) => console.error(`${label} (${peerId}) failed`, err));
  };

  const enqueueSignal = (from, data) => enqueue(from, () => handleSignal(from, data), "Signal");

  // ---------- ICE restart ----------

  // Only the side that sent the original offer restarts, so both ends never offer at once.
  const restartIce = async (peerId) => {
    const pc = peerConnectionsRef.current[peerId];
    if (!pc || pc.signalingState === "closed" || pc.connectionState === "connected") return;
    if (!initiatorRef.current[peerId]) return;
    if (!socketRef.current?.connected) return; // retried when the socket comes back

    const st = (iceRestartRef.current[peerId] ||= { attempts: 0, timer: null });
    if (st.attempts >= MAX_ICE_RESTARTS) return;
    st.attempts += 1;

    if (pc.signalingState === "have-local-offer") {
      // A previous restart offer was never answered; start over.
      await pc.setLocalDescription({ type: "rollback" });
    }
    pc.restartIce();
    const offer = await pc.createOffer({ iceRestart: true });
    await pc.setLocalDescription(offer);
    socketRef.current?.emit("signal", { to: peerId, data: { type: "offer", sdp: pc.localDescription.sdp } });

    // Try again with backoff if this attempt doesn't reconnect.
    scheduleIceRestart(peerId, 4000 * st.attempts);
  };

  function scheduleIceRestart(peerId, delay) {
    const st = (iceRestartRef.current[peerId] ||= { attempts: 0, timer: null });
    clearTimeout(st.timer);
    st.timer = setTimeout(() => {
      st.timer = null;
      enqueue(peerId, () => restartIce(peerId), "ICE restart");
    }, delay);
  }

  // Restart every connection we own that isn't healthy (network came back, socket recovered).
  const restartUnhealthyConnections = () => {
    Object.entries(peerConnectionsRef.current).forEach(([peerId, pc]) => {
      if (!initiatorRef.current[peerId]) return;
      if (pc.connectionState === "disconnected" || pc.connectionState === "failed") {
        const st = (iceRestartRef.current[peerId] ||= { attempts: 0, timer: null });
        st.attempts = 0;
        scheduleIceRestart(peerId, 0);
      }
    });
  };

  useEffect(() => {
    const onOnline = () => restartUnhealthyConnections();
    // Leaving or refreshing the page: leave now (no ghost tile for others) but keep
    // the rejoin token so a refresh skips the waiting room.
    const onPageHide = () => {
      if (socketRef.current?.connected) socketRef.current.emit("leave-call", { keepRejoin: true });
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pagehide", onPageHide);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- Teardown ----------

  const teardown = () => {
    Object.keys(peerConnectionsRef.current).forEach(closePeerConnection);
    signalQueuesRef.current = {};
    [audioTrackRef, cameraTrackRef, screenTrackRef].forEach((ref) => {
      ref.current?.stop();
      ref.current = null;
    });
    localStreamRef.current = null;
    if (socketRef.current) {
      socketRef.current.removeAllListeners();
      socketRef.current.disconnect();
      socketRef.current = null;
    }
  };

  // Acquire camera/mic for the lobby preview; tear everything down on unmount.
  useEffect(() => {
    if (!meetingCode) return undefined;
    let cancelled = false;
    acquireMedia().then(({ audio, video, note }) => {
      if (cancelled) {
        audio?.stop();
        video?.stop();
        return;
      }
      audioTrackRef.current = audio;
      cameraTrackRef.current = video;
      localStreamRef.current = new MediaStream([audio, video].filter(Boolean));
      mediaStateRef.current = { audio: Boolean(audio), video: Boolean(video), screen: false };
      setMedia(mediaStateRef.current);
      setHasMic(Boolean(audio));
      setNotice(note);
      refreshLocalPreview();
      setMediaReady(true);
    });
    return () => {
      cancelled = true;
      teardown();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meetingCode]);

  // ---------- Controls ----------

  const toggleAudio = () => {
    const track = audioTrackRef.current;
    if (!track) return;
    track.enabled = !track.enabled;
    publishMedia({ audio: track.enabled });
  };

  const toggleVideo = async () => {
    if (cameraTrackRef.current) {
      // Turn the camera off completely so the light goes out.
      const track = cameraTrackRef.current;
      cameraTrackRef.current = null;
      track.stop();
      localStreamRef.current?.removeTrack(track);
      if (!screenTrackRef.current) replaceVideoForAllPeers(null);
      publishMedia({ video: false });
      refreshLocalPreview();
      return;
    }
    if (!hasMediaDevices()) return;
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS });
      const track = s.getVideoTracks()[0];
      if (!track) return;
      cameraTrackRef.current = track;
      localStreamRef.current?.addTrack(track);
      if (!screenTrackRef.current) replaceVideoForAllPeers(track);
      publishMedia({ video: true });
      refreshLocalPreview();
      setNotice(null);
    } catch {
      setNotice("Couldn't start the camera. Check browser permissions.");
    }
  };

  const stopScreenShare = () => {
    const track = screenTrackRef.current;
    if (!track) return;
    screenTrackRef.current = null;
    track.onended = null;
    track.stop();
    replaceVideoForAllPeers(cameraTrackRef.current);
    publishMedia({ screen: false });
    refreshLocalPreview();
  };

  const startScreenShare = async () => {
    if (!canShareScreen()) return;
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = display.getVideoTracks()[0];
      if (!track) return;
      track.contentHint = "detail";
      // Fires when the user clicks the browser's own "Stop sharing" button.
      track.onended = stopScreenShare;
      screenTrackRef.current = track;
      replaceVideoForAllPeers(track);
      publishMedia({ screen: true });
      refreshLocalPreview();
    } catch (err) {
      if (err?.name !== "NotAllowedError") setNotice("Screen sharing failed to start.");
    }
  };

  const toggleScreenShare = () => (screenTrackRef.current ? stopScreenShare() : startScreenShare());

  const sendChat = (text) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    socketRef.current?.emit("chat-message", { text: trimmed });
  };

  // ---------- Join / leave ----------

  const joinCall = () => {
    if (phase !== "lobby") return;
    setPhase("joining");
    setNotice(null);

    if (isAuthenticated) addToHistory(meetingCode).catch(() => {});

    const socket = io(environment.socketUrl, { auth: { token: getToken() || undefined } });
    socketRef.current = socket;

    socket.on("connect", () => {
      setNotice(null);
      if (socket.recovered) {
        // Same socket id and room membership; missed events were replayed.
        if (phaseRef.current === "waiting") {
          socket.emit("join-request", { meetingCode, name: nameRef.current, media: mediaStateRef.current });
        } else {
          socket.emit("media-state", mediaStateRef.current);
          restartUnhealthyConnections();
        }
        return;
      }
      socket.emit("join-request", {
        meetingCode,
        name: nameRef.current,
        media: mediaStateRef.current,
        rejoinToken: rejoinTokenRef.current || undefined,
      });
    });

    socket.on("join-pending", () => setPhase("waiting"));

    socket.on("user-admitted", () => setNotice(null));

    socket.on("join-rejected", ({ message }) => {
      rejoinTokenRef.current = null;
      writeRejoinToken(meetingCode, null);
      setRejectedMessage(message || "The host declined your request to join.");
      setPhase("rejected");
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }
    });

    socket.on("room-joined", ({ socketId, peers: existing, messages: history, hostSocketId: host, rejoinToken }) => {
      // Fresh start (also covers a reconnect that couldn't be recovered, which gets a new id).
      Object.keys(peerConnectionsRef.current).forEach(closePeerConnection);
      signalQueuesRef.current = {};
      rejoinTokenRef.current = rejoinToken || null;
      writeRejoinToken(meetingCode, rejoinToken || null);
      if (isRecordingRef.current) socket.emit("recording-state", { recording: true });
      setPeers(
        existing.map((p) => ({
          socketId: p.socketId,
          name: p.name,
          media: p.media,
          stream: null,
          connectionState: "new",
          reconnecting: false,
          recording: Boolean(p.recording),
        }))
      );
      setSelfId(socketId);
      setHostSocketId(host || null);
      setWaitingUsers([]);
      setMessages(history || []);
      setPhase("in-call");
      existing.forEach((p) => {
        signalQueuesRef.current[p.socketId] = sendOffer(p.socketId).catch((err) =>
          console.error(`Offer to ${p.socketId} failed`, err)
        );
      });
    });

    socket.on("user-joined", ({ socketId, name: peerName, media: peerMedia }) => {
      upsertPeer(socketId, { name: peerName, media: peerMedia });
    });

    socket.on("user-left", ({ socketId }) => removePeer(socketId));

    socket.on("user-reconnecting", ({ socketId }) => updatePeer(socketId, { reconnecting: true }));

    socket.on("user-reconnected", ({ socketId }) => {
      updatePeer(socketId, { reconnecting: false });
      const pc = peerConnectionsRef.current[socketId];
      if (pc && initiatorRef.current[socketId] && pc.connectionState !== "connected") {
        const st = (iceRestartRef.current[socketId] ||= { attempts: 0, timer: null });
        st.attempts = 0;
        scheduleIceRestart(socketId, 0);
      }
    });

    socket.on("recording-state", ({ socketId, recording }) => updatePeer(socketId, { recording: Boolean(recording) }));

    socket.on("host-changed", ({ hostSocketId: host }) => {
      setHostSocketId(host);
      if (host === socket.id) setNotice("You are now the host of this meeting.");
      else setWaitingUsers([]);
    });

    socket.on("waiting-list", ({ users }) => setWaitingUsers(Array.isArray(users) ? users : []));

    socket.on("user-waiting", () => setLobbyOpen(true));

    socket.on("force-muted", ({ by }) => {
      const track = audioTrackRef.current;
      if (track) track.enabled = false;
      publishMedia({ audio: false });
      setNotice(`${by || "The host"} muted your microphone.`);
    });

    socket.on("kicked", ({ message }) => {
      rejoinTokenRef.current = null;
      writeRejoinToken(meetingCode, null);
      recorderStopRef.current?.();
      teardown();
      navigate(isAuthenticated ? "/home" : "/", {
        replace: true,
        state: { notice: message || "The host removed you from the meeting." },
      });
    });

    socket.on("signal", ({ from, data }) => {
      if (from && data) enqueueSignal(from, data);
    });

    socket.on("media-state", ({ socketId, audio, video, screen }) => {
      updatePeer(socketId, { media: { audio, video, screen } });
    });

    socket.on("chat-message", (message) => {
      setMessages((list) => [...list, message].slice(-200));
      if (!chatOpenRef.current) setUnread((n) => n + 1);
    });

    socket.on("call-error", ({ message }) => setNotice(message || "Something went wrong."));

    socket.on("connect_error", () => setNotice("Can't reach the meeting server. Retrying…"));

    socket.on("disconnect", (reason) => {
      if (reason !== "io client disconnect") setNotice("Connection lost. Reconnecting…");
    });
  };

  const leaveCall = () => {
    if (isRecordingRef.current) recorder.stop(); // saves the recording
    rejoinTokenRef.current = null;
    writeRejoinToken(meetingCode, null);
    socketRef.current?.emit("leave-call");
    teardown();
    navigate(isAuthenticated ? "/home" : "/", { replace: true });
  };

  // ---------- Host moderation ----------

  const admitUser = (socketId) => socketRef.current?.emit("admit-user", { socketId });
  const rejectUser = (socketId) => socketRef.current?.emit("reject-user", { socketId });
  const admitAll = () => waitingUsers.forEach((u) => admitUser(u.socketId));
  const muteParticipant = (socketId) => socketRef.current?.emit("force-mute", { socketId });
  const removeParticipant = (socketId) => {
    const peer = peers.find((p) => p.socketId === socketId);
    if (window.confirm(`Remove ${peer?.name || "this participant"} from the meeting?`)) {
      socketRef.current?.emit("kick-participant", { socketId });
    }
  };

  const toggleRecording = () => {
    if (recorder.isRecording) recorder.stop();
    else if (!recorder.start()) setNotice("Recording couldn't start in this browser.");
  };

  const openChat = () => {
    setParticipantsOpen(false);
    setChatOpen((open) => !open);
  };

  const openParticipants = () => {
    setChatOpen(false);
    setParticipantsOpen((open) => !open);
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice("Couldn't copy the link. Copy it from the address bar.");
    }
  };

  // ---------- Recording & active speaker ----------

  const inCall = phase === "in-call";
  const peerAudioTracks = useMemo(
    () => peers.map((p) => ({ id: p.socketId, track: p.stream?.getAudioTracks()[0] || null, enabled: Boolean(p.media?.audio) })),
    [peers]
  );

  const speakerSources = useMemo(
    () =>
      inCall
        ? [{ id: selfId, track: audioTrackRef.current, enabled: media.audio }, ...peerAudioTracks]
        : [],
    // audioTrackRef is set once media is ready
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [inCall, selfId, media.audio, mediaReady, peerAudioTracks]
  );
  const activeSpeakerId = useActiveSpeaker(speakerSources);

  const recordingAudioTracks = useMemo(
    () => [audioTrackRef.current, ...peerAudioTracks.map((p) => p.track)].filter(Boolean),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mediaReady, peerAudioTracks]
  );
  const recorder = useMeetingRecorder({ containerRef: gridRef, audioTracks: recordingAudioTracks, meetingCode });
  const recorderStopRef = useRef(null);
  recorderStopRef.current = recorder.stop;

  // Tell everyone when this participant records, so nobody is recorded unknowingly.
  useEffect(() => {
    isRecordingRef.current = recorder.isRecording;
    socketRef.current?.emit("recording-state", { recording: recorder.isRecording });
  }, [recorder.isRecording]);

  useEffect(() => {
    if (recorder.error) setNotice(recorder.error);
  }, [recorder.error]);

  // ---------- Render ----------

  if (!meetingCode) {
    return (
      <div className="page-center">
        <div className="card">
          <h2>Invalid meeting code</h2>
          <p className="muted">Meeting codes use lowercase letters, numbers and dashes.</p>
          <Link to="/" className="btn btn-secondary">
            Back
          </Link>
        </div>
      </div>
    );
  }

  if (phase === "waiting") {
    return (
      <WaitingRoom
        meetingCode={meetingCode}
        name={name || user?.name}
        stream={localPreview}
        media={media}
        onCancel={leaveCall}
      />
    );
  }

  if (phase === "rejected") {
    return (
      <div className="page-center">
        <div className="card">
          <h2>Unable to join</h2>
          <p className="muted">{rejectedMessage}</p>
          <Link to={isAuthenticated ? "/home" : "/"} className="btn btn-secondary" onClick={teardown}>
            Back
          </Link>
        </div>
      </div>
    );
  }

  if (phase !== "in-call") {
    const joining = phase === "joining";
    return (
      <div className={styles.lobby}>
        <div className={styles.lobbyPreview}>
          <VideoTile
            name={name || "You"}
            stream={localPreview}
            isLocal
            mirrored={!media.screen}
            audioOn={media.audio}
            videoOn={media.video}
          />
          <div className={styles.lobbyToggles}>
            <button
              type="button"
              className={`${styles.ctrlBtn} ${!media.audio ? styles.off : ""}`}
              onClick={toggleAudio}
              disabled={!hasMic}
              aria-label={media.audio ? "Mute microphone" : "Unmute microphone"}
              aria-pressed={!media.audio}
            >
              {media.audio ? <Mic size={20} /> : <MicOff size={20} />}
            </button>
            <button
              type="button"
              className={`${styles.ctrlBtn} ${!media.video ? styles.off : ""}`}
              onClick={toggleVideo}
              disabled={!mediaReady}
              aria-label={media.video ? "Turn camera off" : "Turn camera on"}
              aria-pressed={!media.video}
            >
              {media.video ? <VideoIcon size={20} /> : <VideoOff size={20} />}
            </button>
          </div>
        </div>

        <form
          className={`card ${styles.lobbyCard}`}
          onSubmit={(e) => {
            e.preventDefault();
            joinCall();
          }}
        >
          <h2>Ready to join?</h2>
          <p className="muted">
            Meeting <span className={styles.code}>{meetingCode}</span>
          </p>
          {isAuthenticated ? (
            <p>
              Joining as <strong>{user.name}</strong>
            </p>
          ) : (
            <div className="field">
              <label htmlFor="display-name" className="label">
                Your name
              </label>
              <input
                id="display-name"
                className="input"
                value={name}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
                placeholder="Guest"
                autoComplete="name"
              />
            </div>
          )}
          {notice && <p className={styles.notice}>{notice}</p>}
          <div className={styles.lobbyActions}>
            <button type="submit" className="btn btn-primary" disabled={!mediaReady || joining}>
              {(joining || !mediaReady) && <Loader2 size={18} className="spin" aria-hidden="true" />}
              {mediaReady ? (joining ? "Joining…" : "Join now") : "Starting camera…"}
            </button>
            <Link to={isAuthenticated ? "/home" : "/"} className="btn btn-ghost">
              Cancel
            </Link>
          </div>
        </form>
      </div>
    );
  }

  const isHost = Boolean(selfId) && hostSocketId === selfId;

  const tiles = [
    {
      id: selfId || "local",
      name: `${name || user?.name || "Guest"} (You)`,
      stream: localPreview,
      isLocal: true,
      mirrored: !media.screen,
      audioOn: media.audio,
      videoOn: media.video || media.screen,
      screen: media.screen,
      isHostTile: hostSocketId === selfId,
    },
    ...peers.map((p) => ({
      id: p.socketId,
      name: p.name,
      stream: p.stream,
      isLocal: false,
      audioOn: p.media?.audio,
      videoOn: p.media?.video || p.media?.screen,
      screen: p.media?.screen,
      connectionState: p.connectionState,
      reconnecting: p.reconnecting,
      isHostTile: hostSocketId === p.socketId,
      onMute: isHost ? () => muteParticipant(p.socketId) : undefined,
      onRemove: isHost ? () => removeParticipant(p.socketId) : undefined,
    })),
  ];

  const othersRecording = peers.filter((p) => p.recording).map((p) => p.name);

  const drawerPeople = tiles.map((t) => ({
    id: t.id,
    name: t.isLocal ? name || user?.name || "Guest" : t.name,
    isSelf: t.isLocal,
    isHostTile: t.isHostTile,
    audioOn: Boolean(t.audioOn),
    videoOn: Boolean(t.isLocal ? media.video : peers.find((p) => p.socketId === t.id)?.media?.video),
    screen: Boolean(t.screen),
    recording: t.isLocal ? recorder.isRecording : Boolean(peers.find((p) => p.socketId === t.id)?.recording),
    connectionState: t.connectionState,
    reconnecting: t.reconnecting,
  }));

  return (
    <div className={styles.meet}>
      <header className={styles.meetHeader}>
        <span className={`${styles.code} ${styles.headerCode}`}>{meetingCode}</span>
        {isHost && <span className="badge">Host</span>}
        <span className={styles.count}>
          {peers.length + 1}
          <span className={styles.countLabel}> {peers.length === 0 ? "participant" : "participants"}</span>
        </span>
        {othersRecording.length > 0 && (
          <span className={styles.recNotice} role="status" title={`${othersRecording.join(", ")} recording`}>
            <span className={styles.recDot} aria-hidden="true" />
            <span className={styles.recNoticeText}>
              {othersRecording.length === 1 ? `${othersRecording[0]} is recording` : `${othersRecording.length} recording`}
            </span>
          </span>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={copyLink} aria-label="Copy meeting link">
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          <span className={styles.copyLabel}>{copied ? "Copied" : "Copy link"}</span>
        </button>
      </header>

      {notice && (
        <div className={styles.banner} role="status">
          {notice}
          <button type="button" className={styles.bannerClose} onClick={() => setNotice(null)} aria-label="Dismiss">
            ×
          </button>
        </div>
      )}

      {isHost && lobbyOpen && (
        <LobbyBanner
          users={waitingUsers}
          onAdmit={admitUser}
          onReject={rejectUser}
          onAdmitAll={admitAll}
          onClose={() => setLobbyOpen(false)}
        />
      )}

      <div className={styles.meetBody}>
        <VideoGrid tiles={tiles} activeSpeakerId={activeSpeakerId} containerRef={gridRef} />
        {chatOpen && (
          <ChatPanel messages={messages} selfId={selfId} onSend={sendChat} onClose={() => setChatOpen(false)} />
        )}
        {participantsOpen && (
          <ParticipantDrawer
            participants={drawerPeople}
            waitingUsers={waitingUsers}
            isHost={isHost}
            activeSpeakerId={activeSpeakerId}
            onMute={muteParticipant}
            onRemove={removeParticipant}
            onAdmit={admitUser}
            onReject={rejectUser}
            onClose={() => setParticipantsOpen(false)}
          />
        )}
      </div>

      <ControlBar
        audioOn={media.audio}
        videoOn={media.video}
        screenOn={media.screen}
        hasMic={hasMic}
        canShareScreen={canShareScreen()}
        chatOpen={chatOpen}
        unread={unread}
        onToggleAudio={toggleAudio}
        onToggleVideo={toggleVideo}
        onToggleScreen={toggleScreenShare}
        onToggleChat={openChat}
        onLeave={leaveCall}
        isHost={isHost}
        waitingCount={waitingUsers.length}
        participantsOpen={participantsOpen}
        onToggleParticipants={openParticipants}
        canRecord={recorder.supported}
        isRecording={recorder.isRecording}
        recordingElapsed={recorder.elapsedMs}
        onToggleRecording={toggleRecording}
      />
    </div>
  );
}
