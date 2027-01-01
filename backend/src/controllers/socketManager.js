/**
 * Socket.IO signaling, waiting room, host moderation and chat for meeting rooms.
 *
 * Event contract (keep in sync with frontend/src/pages/VideoMeet.jsx):
 *
 *   Client -> Server
 *     join-request     { meetingCode, name, media }   ask to enter a room (admitted directly or queued)
 *     admit-user       { socketId }                   host: let a waiting user in
 *     reject-user      { socketId }                   host: deny a waiting user
 *     force-mute       { socketId }                   host: mute a participant's microphone
 *     kick-participant { socketId }                   host: remove a participant from the call
 *     signal           { to, data }                   relay SDP offer/answer or ICE candidate to one peer
 *     chat-message     { text }                       send a chat message to the room
 *     media-state      { audio, video, screen }       announce local mic/camera/screen state
 *     recording-state  { recording }                  announce that you started/stopped recording
 *     leave-call       { keepRejoin? }                leave the room or the waiting queue
 *                                                     (keepRejoin: page unload, keep the rejoin token)
 *
 *   Server -> Client
 *     join-pending     { meetingCode }                you are in the waiting room
 *     user-waiting     { socketId, name, requestedAt } host: someone is waiting
 *     waiting-list     { users[] }                    host: full current waiting queue
 *     user-admitted    { meetingCode }                you were let in (room-joined follows)
 *     join-rejected    { message }                    the host denied your request
 *     room-joined      { socketId, name, peers[], messages[], hostSocketId, rejoinToken }
 *                                                     you are in the call
 *     host-changed     { hostSocketId }               the room has a new host
 *     user-joined      { socketId, name, media }      a new peer entered the room
 *     user-left        { socketId }                   a peer left, was removed or disconnected
 *     user-reconnecting { socketId }                  a peer's connection dropped; held for a short time
 *     user-reconnected { socketId }                   that peer is back (same socket id)
 *     recording-state  { socketId, recording }        a peer started/stopped recording
 *     force-muted      { by }                         the host muted your microphone
 *     kicked           { message }                    the host removed you from the call
 *     signal           { from, data }                 relayed SDP / ICE from a peer
 *     chat-message     { id, socketId, name, text, timestamp }
 *     media-state      { socketId, audio, video, screen }
 *     call-error       { message }
 *
 * Rules: the first person into an empty room becomes host; the signed-in owner
 * of the meeting always enters directly and takes host back; everyone else waits
 * for the host. If the host leaves, the longest-present participant becomes host.
 * Reconnection: Socket.IO connection-state recovery restores a briefly dropped
 * socket with the same id, rooms and missed events, so its participant entry is
 * held (not removed) for RECOVERY_MS. If recovery fails, the client presents the
 * rejoinToken from room-joined to skip the waiting room for REJOIN_TTL_MS.
 * Connection model: the newcomer sends an offer to every existing peer; existing
 * peers only answer. This avoids offer glare.
 */
import { randomUUID } from "node:crypto";
import { getUserFromToken, endActiveMeeting, isMeetingHost } from "./user.controller.js";

const MEETING_CODE_RE = /^[a-z0-9-]{3,32}$/;
const MAX_NAME_LENGTH = 40;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_STORED_MESSAGES = 100;
const MAX_SIGNAL_BYTES = 64 * 1024;
// Wait before marking a meeting ended so page refreshes / brief drops don't end it.
const END_GRACE_MS = 10_000;
// How long Socket.IO keeps a dropped socket's session for recovery (used in app.js).
export const RECOVERY_MS = 20_000;
// How long an admitted participant can rejoin without the waiting room after leaving unexpectedly.
const REJOIN_TTL_MS = 2 * 60_000;
// Disconnect reasons that may be followed by a recovered reconnection.
const RECOVERABLE_REASONS = new Set(["transport close", "transport error", "ping timeout"]);

// meetingCode -> Room
//   { hostSocketId, hostUserId, participants: Map<socketId, Participant>,
//     waiting: Map<socketId, WaitingEntry>, messages: Message[],
//     rejoinTokens: Map<token, { socketId, expiresAt }> }
const rooms = new Map();
// socketId -> meetingCode, for admitted participants only
const socketRooms = new Map();
// socketId -> meetingCode, for sockets in a waiting room
const waitingRooms = new Map();
// meetingCode -> timeout handle for a pending "meeting ended" write
const pendingEnds = new Map();
// socketId -> { timer, socket } for dropped sockets held while they may recover
const pendingLeaves = new Map();

const cleanName = (value) => {
  const name = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return name.slice(0, MAX_NAME_LENGTH);
};

const cleanMedia = (media) => ({
  audio: Boolean(media?.audio),
  video: Boolean(media?.video),
  screen: Boolean(media?.screen),
});

const cleanCode = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");

const getRoom = (meetingCode) => {
  let room = rooms.get(meetingCode);
  if (!room) {
    room = {
      hostSocketId: null,
      hostUserId: null,
      participants: new Map(),
      waiting: new Map(),
      messages: [],
      rejoinTokens: new Map(),
    };
    rooms.set(meetingCode, room);
  }
  return room;
};

const cancelMeetingEnd = (meetingCode) => {
  const handle = pendingEnds.get(meetingCode);
  if (handle) {
    clearTimeout(handle);
    pendingEnds.delete(meetingCode);
  }
};

// Per-socket event budgets: { event: [max events, window ms] }. Generous for real
// use (ICE candidates arrive in bursts), tight enough to stop floods.
const RATE_LIMITS = {
  "join-request": [10, 60_000],
  signal: [400, 10_000],
  "chat-message": [8, 5_000],
  "media-state": [30, 10_000],
  "recording-state": [10, 10_000],
  moderation: [30, 10_000],
};

// Fixed-window counter stored on the socket. Returns false when over budget.
const allow = (socket, bucket) => {
  const [max, windowMs] = RATE_LIMITS[bucket];
  const now = Date.now();
  const counters = (socket.data.rate ||= {});
  const c = counters[bucket];
  if (!c || now - c.start >= windowMs) {
    counters[bucket] = { start: now, count: 1, warned: false };
    return true;
  }
  c.count += 1;
  if (c.count <= max) return true;
  if (!c.warned) {
    c.warned = true;
    socket.emit("call-error", {
      message: bucket === "chat-message" ? "You're sending messages too quickly." : "Too many requests. Slow down.",
    });
  }
  return false;
};

// Returns the rejoin entry for a valid token (single use), or null.
const consumeRejoinToken = (room, token) => {
  if (typeof token !== "string" || !token) return null;
  const entry = room.rejoinTokens.get(token);
  if (!entry) return null;
  room.rejoinTokens.delete(token);
  return entry.expiresAt >= Date.now() ? entry : null;
};

// After a socket leaves: keep its tokens for a while (unexpected drop) or revoke them.
const releaseRejoinTokens = (room, socketId, keep) => {
  const now = Date.now();
  for (const [token, entry] of room.rejoinTokens) {
    if (entry.expiresAt < now) room.rejoinTokens.delete(token);
    else if (entry.socketId === socketId) {
      if (keep) entry.expiresAt = now + REJOIN_TTL_MS;
      else room.rejoinTokens.delete(token);
    }
  }
};

export default function initSocketManager(io) {
  const scheduleMeetingEnd = (meetingCode) => {
    cancelMeetingEnd(meetingCode);
    const handle = setTimeout(async () => {
      pendingEnds.delete(meetingCode);
      const room = rooms.get(meetingCode);
      if (room && (room.participants.size > 0 || room.waiting.size > 0)) return; // someone came back
      rooms.delete(meetingCode);
      try {
        const ended = await endActiveMeeting(meetingCode);
        if (ended) console.log(`[socket] meeting ${meetingCode} ended`);
      } catch (err) {
        console.error(`[socket] failed to end meeting ${meetingCode}:`, err.message);
      }
    }, END_GRACE_MS);
    handle.unref?.();
    pendingEnds.set(meetingCode, handle);
  };

  const sendWaitingList = (meetingCode) => {
    const room = rooms.get(meetingCode);
    if (!room?.hostSocketId) return;
    const users = [...room.waiting.values()].map(({ socketId, name, requestedAt }) => ({ socketId, name, requestedAt }));
    io.to(room.hostSocketId).emit("waiting-list", { users });
  };

  const setHost = (meetingCode, socketId) => {
    const room = rooms.get(meetingCode);
    if (!room) return;
    room.hostSocketId = socketId;
    const userId = room.participants.get(socketId)?.userId;
    if (userId) room.hostUserId = userId;
    io.to(meetingCode).emit("host-changed", { hostSocketId: socketId });
    sendWaitingList(meetingCode);
  };

  // Move a socket into the call (from the lobby or directly).
  const admit = (socket, meetingCode, entry, { asHost = false } = {}) => {
    const room = getRoom(meetingCode);
    cancelMeetingEnd(meetingCode);
    room.waiting.delete(socket.id);
    waitingRooms.delete(socket.id);

    const participant = {
      socketId: socket.id,
      name: entry.name,
      media: entry.media,
      userId: entry.userId || null,
      recording: false,
    };
    const peers = [...room.participants.values()].map(({ socketId, name, media, recording }) => ({
      socketId,
      name,
      media,
      recording,
    }));
    const rejoinToken = randomUUID();
    room.rejoinTokens.set(rejoinToken, { socketId: socket.id, expiresAt: Infinity });

    room.participants.set(socket.id, participant);
    socketRooms.set(socket.id, meetingCode);
    socket.join(meetingCode);

    const previousHost = room.hostSocketId;
    if (asHost || !room.hostSocketId) {
      room.hostSocketId = socket.id;
      if (participant.userId) room.hostUserId = participant.userId;
    }

    socket.emit("room-joined", {
      socketId: socket.id,
      name: participant.name,
      peers,
      messages: room.messages,
      hostSocketId: room.hostSocketId,
      rejoinToken,
    });
    socket.to(meetingCode).emit("user-joined", {
      socketId: socket.id,
      name: participant.name,
      media: participant.media,
    });
    if (room.hostSocketId !== previousHost && previousHost) {
      socket.to(meetingCode).emit("host-changed", { hostSocketId: room.hostSocketId });
    }
    sendWaitingList(meetingCode);
  };

  const leaveWaiting = (socket) => {
    const meetingCode = waitingRooms.get(socket.id);
    if (!meetingCode) return;
    waitingRooms.delete(socket.id);
    const room = rooms.get(meetingCode);
    if (!room) return;
    room.waiting.delete(socket.id);
    sendWaitingList(meetingCode);
    if (room.participants.size === 0 && room.waiting.size === 0) scheduleMeetingEnd(meetingCode);
  };

  const leaveRoom = (socket, { keepRejoin = false } = {}) => {
    const pending = pendingLeaves.get(socket.id);
    if (pending) {
      clearTimeout(pending.timer);
      pendingLeaves.delete(socket.id);
    }

    leaveWaiting(socket);

    const meetingCode = socketRooms.get(socket.id);
    if (!meetingCode) return;
    socketRooms.delete(socket.id);
    socket.leave(meetingCode);

    const room = rooms.get(meetingCode);
    if (!room) return;
    room.participants.delete(socket.id);
    releaseRejoinTokens(room, socket.id, keepRejoin);
    io.to(meetingCode).emit("user-left", { socketId: socket.id });

    if (room.hostSocketId === socket.id) {
      room.hostSocketId = null;
      // Map keeps insertion order, so this is the longest-present participant.
      const next = room.participants.values().next().value;
      if (next) setHost(meetingCode, next.socketId);
    }

    if (room.participants.size > 0) return;

    // Nobody left in the call: promote the first person waiting, if any.
    for (const entry of room.waiting.values()) {
      const waitingSocket = io.sockets.sockets.get(entry.socketId);
      if (!waitingSocket) {
        room.waiting.delete(entry.socketId);
        waitingRooms.delete(entry.socketId);
        continue;
      }
      waitingSocket.emit("user-admitted", { meetingCode });
      admit(waitingSocket, meetingCode, entry, { asHost: true });
      return;
    }
    scheduleMeetingEnd(meetingCode);
  };

  // Resolves the host's room and a target in it, or null if not allowed.
  const hostContext = (socket, targetId) => {
    const meetingCode = socketRooms.get(socket.id);
    const room = meetingCode && rooms.get(meetingCode);
    if (!room || room.hostSocketId !== socket.id) {
      socket.emit("call-error", { message: "Only the host can do that" });
      return null;
    }
    if (typeof targetId !== "string" || targetId === socket.id) return null;
    return { meetingCode, room };
  };

  // Identify signed-in users from the handshake token; guests are allowed.
  io.use(async (socket, next) => {
    try {
      const user = await getUserFromToken(socket.handshake.auth?.token);
      socket.data.user = user ? { id: String(user._id), name: user.name } : null;
    } catch {
      socket.data.user = null;
    }
    next();
  });

  io.on("connection", (socket) => {
    if (socket.recovered) {
      // Same socket id, rooms and missed packets restored by Socket.IO.
      const pending = pendingLeaves.get(socket.id);
      if (pending) {
        clearTimeout(pending.timer);
        pendingLeaves.delete(socket.id);
      }
      const meetingCode = socketRooms.get(socket.id);
      if (meetingCode) socket.to(meetingCode).emit("user-reconnected", { socketId: socket.id });
    }

    socket.on("join-request", async (payload) => {
      if (!allow(socket, "join-request")) return;
      const meetingCode = cleanCode(payload?.meetingCode);
      if (!MEETING_CODE_RE.test(meetingCode)) {
        socket.emit("call-error", { message: "Invalid meeting code" });
        return;
      }

      leaveRoom(socket);

      const userId = socket.data.user?.id || null;
      const entry = {
        socketId: socket.id,
        name: socket.data.user?.name || cleanName(payload?.name) || "Guest",
        media: cleanMedia(payload?.media),
        userId,
        requestedAt: Date.now(),
      };

      let isOwner = false;
      if (userId) {
        isOwner =
          userId === rooms.get(meetingCode)?.hostUserId ||
          (await isMeetingHost(meetingCode, userId).catch(() => false));
      }
      if (!socket.connected) return; // left while we were checking

      const room = getRoom(meetingCode);

      // Already-admitted participant coming back after a drop: skip the waiting room.
      const rejoin = consumeRejoinToken(room, payload?.rejoinToken);
      if (rejoin) {
        const staleId = rejoin.socketId;
        const wasHost = room.hostSocketId === staleId;
        const old = pendingLeaves.get(staleId);
        if (old) {
          clearTimeout(old.timer);
          pendingLeaves.delete(staleId);
        }
        // Swap the stale entry out directly so host isn't handed over in between. This
        // also covers a connection the server still thinks is alive (e.g. a phone that
        // switched networks): the token proves it's the same client, so it's replaced
        // instead of lingering as a duplicate "Reconnecting…" tile.
        if (staleId !== socket.id && room.participants.has(staleId)) {
          room.participants.delete(staleId);
          socketRooms.delete(staleId);
          releaseRejoinTokens(room, staleId, false);
          io.to(meetingCode).emit("user-left", { socketId: staleId });
        }
        const staleSocket = staleId !== socket.id && io.sockets.sockets.get(staleId);
        if (staleSocket) {
          staleSocket.leave(meetingCode);
          staleSocket.disconnect(true);
        }
        admit(socket, meetingCode, entry, {
          asHost: wasHost || isOwner || room.participants.size === 0,
        });
        return;
      }

      if (room.participants.size === 0 || isOwner) {
        admit(socket, meetingCode, entry, { asHost: true });
        return;
      }

      cancelMeetingEnd(meetingCode);
      room.waiting.set(socket.id, entry);
      waitingRooms.set(socket.id, meetingCode);
      socket.emit("join-pending", { meetingCode });
      const { socketId, name, requestedAt } = entry;
      if (room.hostSocketId) io.to(room.hostSocketId).emit("user-waiting", { socketId, name, requestedAt });
      sendWaitingList(meetingCode);
    });

    socket.on("admit-user", (payload) => {
      if (!allow(socket, "moderation")) return;
      const ctx = hostContext(socket, payload?.socketId);
      if (!ctx) return;
      const entry = ctx.room.waiting.get(payload.socketId);
      // An unrelated meeting host cannot mutate another room’s queue mapping.
      if (!entry) return;
      const target = io.sockets.sockets.get(payload.socketId);
      if (!target) {
        ctx.room.waiting.delete(payload.socketId);
        waitingRooms.delete(payload.socketId);
        sendWaitingList(ctx.meetingCode);
        return;
      }
      target.emit("user-admitted", { meetingCode: ctx.meetingCode });
      admit(target, ctx.meetingCode, entry);
    });

    socket.on("reject-user", (payload) => {
      if (!allow(socket, "moderation")) return;
      const ctx = hostContext(socket, payload?.socketId);
      if (!ctx || !ctx.room.waiting.has(payload.socketId)) return;
      ctx.room.waiting.delete(payload.socketId);
      waitingRooms.delete(payload.socketId);
      io.to(payload.socketId).emit("join-rejected", { message: "The host declined your request to join." });
      sendWaitingList(ctx.meetingCode);
    });

    socket.on("force-mute", (payload) => {
      if (!allow(socket, "moderation")) return;
      const ctx = hostContext(socket, payload?.socketId);
      const target = ctx && ctx.room.participants.get(payload.socketId);
      if (!target) return;
      target.media = { ...target.media, audio: false };
      io.to(target.socketId).emit("force-muted", { by: ctx.room.participants.get(socket.id)?.name || "The host" });
      // Everyone except the muted participant (who updates itself on force-muted).
      io.to(ctx.meetingCode).except(target.socketId).emit("media-state", { socketId: target.socketId, ...target.media });
    });

    socket.on("kick-participant", (payload) => {
      if (!allow(socket, "moderation")) return;
      const ctx = hostContext(socket, payload?.socketId);
      if (!ctx || !ctx.room.participants.has(payload.socketId)) return;
      const target = io.sockets.sockets.get(payload.socketId);
      if (!target) return;
      target.emit("kicked", { message: "The host removed you from the meeting." });
      leaveRoom(target);
      // Give the "kicked" packet a moment to flush, then close the connection.
      setTimeout(() => target.disconnect(true), 250);
    });

    socket.on("signal", (payload) => {
      if (!allow(socket, "signal")) return;
      const meetingCode = socketRooms.get(socket.id);
      const to = payload?.to;
      if (!meetingCode || typeof to !== "string" || to === socket.id) return;
      // Only relay between admitted members of the same room.
      if (socketRooms.get(to) !== meetingCode) return;

      const data = payload?.data;
      if (!data || typeof data !== "object") return;
      if (!["offer", "answer", "candidate"].includes(data.type)) return;
      if (JSON.stringify(data).length > MAX_SIGNAL_BYTES) return;

      io.to(to).emit("signal", { from: socket.id, data });
    });

    socket.on("chat-message", (payload) => {
      if (!allow(socket, "chat-message")) return;
      const meetingCode = socketRooms.get(socket.id);
      const room = meetingCode && rooms.get(meetingCode);
      if (!room) return;

      const text = typeof payload?.text === "string" ? payload.text.trim() : "";
      if (!text) return;

      const sender = room.participants.get(socket.id);
      const message = {
        id: randomUUID(),
        socketId: socket.id,
        name: sender?.name || "Guest",
        text: text.slice(0, MAX_MESSAGE_LENGTH),
        timestamp: Date.now(),
      };

      room.messages.push(message);
      if (room.messages.length > MAX_STORED_MESSAGES) room.messages.shift();

      io.to(meetingCode).emit("chat-message", message);
    });

    socket.on("recording-state", (payload) => {
      if (!allow(socket, "recording-state")) return;
      const meetingCode = socketRooms.get(socket.id);
      const participant = meetingCode && rooms.get(meetingCode)?.participants.get(socket.id);
      if (!participant) return;

      participant.recording = Boolean(payload?.recording);
      socket.to(meetingCode).emit("recording-state", { socketId: socket.id, recording: participant.recording });
    });

    socket.on("media-state", (payload) => {
      if (!allow(socket, "media-state")) return;
      const meetingCode = socketRooms.get(socket.id);
      const participant = meetingCode && rooms.get(meetingCode)?.participants.get(socket.id);
      if (!participant) return;

      participant.media = cleanMedia(payload);
      socket.to(meetingCode).emit("media-state", { socketId: socket.id, ...participant.media });
    });

    socket.on("leave-call", (payload) => leaveRoom(socket, { keepRejoin: Boolean(payload?.keepRejoin) }));

    socket.on("disconnect", (reason) => {
      const inRoom = socketRooms.get(socket.id);
      if (!RECOVERABLE_REASONS.has(reason) || (!inRoom && !waitingRooms.has(socket.id))) {
        leaveRoom(socket);
        return;
      }
      // Network drop: hold the participant while Socket.IO may recover the session.
      if (inRoom) io.to(inRoom).emit("user-reconnecting", { socketId: socket.id });
      const timer = setTimeout(() => {
        pendingLeaves.delete(socket.id);
        leaveRoom(socket, { keepRejoin: true });
      }, RECOVERY_MS + 5_000);
      timer.unref?.();
      pendingLeaves.set(socket.id, { timer, socket });
    });
  });
}
