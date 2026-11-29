/**
 * Socket.IO signaling + chat for meeting rooms.
 *
 * Event contract (keep in sync with frontend/src/pages/VideoMeet.jsx):
 *
 *   Client -> Server
 *     join-call    { meetingCode, name }           join a room (one room per socket)
 *     signal       { to, data }                    relay SDP offer/answer or ICE candidate to one peer
 *     chat-message { text }                        send a chat message to the room
 *     media-state  { audio, video, screen }        announce local mic/camera/screen state
 *     leave-call                                   leave the current room
 *
 *   Server -> Client
 *     room-joined  { socketId, name, peers[], messages[] }  sent to the joiner only
 *     user-joined  { socketId, name, media }        a new peer entered the room
 *     user-left    { socketId }                     a peer left or disconnected
 *     signal       { from, data }                   relayed SDP / ICE from a peer
 *     chat-message { id, socketId, name, text, timestamp }
 *     media-state  { socketId, audio, video, screen }
 *     call-error   { message }
 *
 * Connection model: the newcomer sends an offer to every existing peer;
 * existing peers only answer. This avoids offer glare.
 */
import { randomUUID } from "node:crypto";
import { getUserFromToken, endActiveMeeting } from "./user.controller.js";

const MEETING_CODE_RE = /^[a-z0-9-]{3,32}$/;
const MAX_NAME_LENGTH = 40;
const MAX_MESSAGE_LENGTH = 1000;
const MAX_STORED_MESSAGES = 100;
const MAX_SIGNAL_BYTES = 64 * 1024;
// Wait before marking a meeting ended so page refreshes / brief drops don't end it.
const END_GRACE_MS = 10_000;

// meetingCode -> { participants: Map<socketId, Participant>, messages: Message[] }
const rooms = new Map();
// socketId -> meetingCode
const socketRooms = new Map();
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

const getRoom = (meetingCode) => {
  let room = rooms.get(meetingCode);
  if (!room) {
    room = { participants: new Map(), messages: [] };
    rooms.set(meetingCode, room);
  }
  return room;
};

const scheduleMeetingEnd = (meetingCode) => {
  clearTimeout(pendingEnds.get(meetingCode));
  const handle = setTimeout(async () => {
    pendingEnds.delete(meetingCode);
    const room = rooms.get(meetingCode);
    if (room && room.participants.size > 0) return; // someone came back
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

const cancelMeetingEnd = (meetingCode) => {
  const handle = pendingEnds.get(meetingCode);
  if (handle) {
    clearTimeout(handle);
    pendingEnds.delete(meetingCode);
  }
};

export default function initSocketManager(io) {
  // Identify signed-in users from the handshake token; guests are allowed.
  io.use(async (socket, next) => {
    try {
      const user = await getUserFromToken(socket.handshake.auth?.token);
      socket.data.user = user ? { id: String(user._id), name: user.name, username: user.username } : null;
    } catch {
      socket.data.user = null;
    }
    next();
  });

  io.on("connection", (socket) => {
    const leaveCurrentRoom = () => {
      const meetingCode = socketRooms.get(socket.id);
      if (!meetingCode) return;
      socketRooms.delete(socket.id);
      socket.leave(meetingCode);

      const room = rooms.get(meetingCode);
      if (!room) return;
      room.participants.delete(socket.id);
      socket.to(meetingCode).emit("user-left", { socketId: socket.id });

      if (room.participants.size === 0) scheduleMeetingEnd(meetingCode);
    };

    socket.on("join-call", (payload) => {
      const meetingCode = typeof payload?.meetingCode === "string" ? payload.meetingCode.trim().toLowerCase() : "";
      if (!MEETING_CODE_RE.test(meetingCode)) {
        socket.emit("call-error", { message: "Invalid meeting code" });
        return;
      }

      leaveCurrentRoom();
      cancelMeetingEnd(meetingCode);

      const name = socket.data.user?.name || cleanName(payload?.name) || "Guest";
      const room = getRoom(meetingCode);
      const participant = {
        socketId: socket.id,
        name,
        username: socket.data.user?.username || null,
        media: cleanMedia(payload?.media),
      };

      const peers = [...room.participants.values()];
      room.participants.set(socket.id, participant);
      socketRooms.set(socket.id, meetingCode);
      socket.join(meetingCode);

      socket.emit("room-joined", {
        socketId: socket.id,
        name,
        peers,
        messages: room.messages,
      });
      socket.to(meetingCode).emit("user-joined", participant);
    });

    socket.on("signal", (payload) => {
      const meetingCode = socketRooms.get(socket.id);
      const to = payload?.to;
      if (!meetingCode || typeof to !== "string" || to === socket.id) return;
      // Only relay between members of the same room.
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

    socket.on("leave-call", leaveCurrentRoom);
    socket.on("disconnect", leaveCurrentRoom);
  });
}
