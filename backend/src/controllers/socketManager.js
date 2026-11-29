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
 *     leave-call                                      leave the room or the waiting queue
 *
 *   Server -> Client
 *     join-pending     { meetingCode }                you are in the waiting room
 *     user-waiting     { socketId, name, requestedAt } host: someone is waiting
 *     waiting-list     { users[] }                    host: full current waiting queue
 *     user-admitted    { meetingCode }                you were let in (room-joined follows)
 *     join-rejected    { message }                    the host denied your request
 *     room-joined      { socketId, name, peers[], messages[], hostSocketId }  you are in the call
 *     host-changed     { hostSocketId }               the room has a new host
 *     user-joined      { socketId, name, media }      a new peer entered the room
 *     user-left        { socketId }                   a peer left, was removed or disconnected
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

// meetingCode -> Room
//   { hostSocketId, hostUserId, participants: Map<socketId, Participant>,
//     waiting: Map<socketId, WaitingEntry>, messages: Message[] }
const rooms = new Map();
// socketId -> meetingCode, for admitted participants only
const socketRooms = new Map();
// socketId -> meetingCode, for sockets in a waiting room
const waitingRooms = new Map();
// meetingCode -> timeout handle for a pending "meeting ended" write
const pendingEnds = new Map();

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
    room = { hostSocketId: null, hostUserId: null, participants: new Map(), waiting: new Map(), messages: [] };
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
    };
    const peers = [...room.participants.values()].map(({ socketId, name, media }) => ({ socketId, name, media }));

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

  const leaveRoom = (socket) => {
    leaveWaiting(socket);

    const meetingCode = socketRooms.get(socket.id);
    if (!meetingCode) return;
    socketRooms.delete(socket.id);
    socket.leave(meetingCode);

    const room = rooms.get(meetingCode);
    if (!room) return;
    room.participants.delete(socket.id);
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
    socket.on("join-request", async (payload) => {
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
      const ctx = hostContext(socket, payload?.socketId);
      if (!ctx) return;
      const entry = ctx.room.waiting.get(payload.socketId);
      const target = entry && io.sockets.sockets.get(payload.socketId);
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
      const ctx = hostContext(socket, payload?.socketId);
      if (!ctx || !ctx.room.waiting.has(payload.socketId)) return;
      ctx.room.waiting.delete(payload.socketId);
      waitingRooms.delete(payload.socketId);
      io.to(payload.socketId).emit("join-rejected", { message: "The host declined your request to join." });
      sendWaitingList(ctx.meetingCode);
    });

    socket.on("force-mute", (payload) => {
      const ctx = hostContext(socket, payload?.socketId);
      const target = ctx && ctx.room.participants.get(payload.socketId);
      if (!target) return;
      target.media = { ...target.media, audio: false };
      io.to(target.socketId).emit("force-muted", { by: ctx.room.participants.get(socket.id)?.name || "The host" });
      socket.to(ctx.meetingCode).emit("media-state", { socketId: target.socketId, ...target.media });
      socket.emit("media-state", { socketId: target.socketId, ...target.media });
    });

    socket.on("kick-participant", (payload) => {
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

    socket.on("media-state", (payload) => {
      const meetingCode = socketRooms.get(socket.id);
      const participant = meetingCode && rooms.get(meetingCode)?.participants.get(socket.id);
      if (!participant) return;

      participant.media = cleanMedia(payload);
      socket.to(meetingCode).emit("media-state", { socketId: socket.id, ...participant.media });
    });

    socket.on("leave-call", () => leaveRoom(socket));
    socket.on("disconnect", () => leaveRoom(socket));
  });
}
