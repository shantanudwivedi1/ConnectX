import assert from "node:assert/strict";
import { test } from "node:test";

// Import the signaling controller with isolated config. These guest-only tests
// exercise its handlers without starting a production server or connecting to MongoDB.
process.env.NODE_ENV = "test";
process.env.MONGO_URL = "mongodb://127.0.0.1:27017/connectx-test";
process.env.JWT_SECRET = "local-test-secret";
process.env.CLIENT_ORIGIN = "http://localhost:3000";
const { default: initSocketManager } = await import("../src/controllers/socketManager.js");

// Minimal Socket.IO test double: client events invoke registered handlers and
// server emissions are captured per recipient. Separate connections use unique IDs.
function harness() {
  const sockets = new Map();
  let middleware;
  let onConnection;

  const broadcast = (target, excluded) => ({
    emit(event, payload) {
      for (const socket of sockets.values()) {
        if (socket.id !== excluded && (socket.id === target || socket.rooms.has(target))) {
          socket.emit(event, payload);
        }
      }
    },
  });

  const io = {
    sockets: { sockets },
    use(fn) { middleware = fn; },
    on(event, fn) { if (event === "connection") onConnection = fn; },
    to(target) { return broadcast(target); },
  };
  initSocketManager(io);

  async function connect(id) {
    const handlers = new Map();
    const events = [];
    const socket = {
      id, data: {}, handshake: { auth: {} }, connected: true, recovered: false,
      rooms: new Set([id]), events,
      on(event, fn) { handlers.set(event, fn); },
      emit(event, payload) { events.push({ event, payload }); },
      join(room) { this.rooms.add(room); },
      leave(room) { this.rooms.delete(room); },
      to(room) { return broadcast(room, id); },
      async receive(event, payload) { return handlers.get(event)?.(payload); },
      disconnect(reason = "server namespace disconnect") {
        this.connected = false;
        sockets.delete(id);
        this.rooms.clear();
        handlers.get("disconnect")?.(typeof reason === "string" ? reason : "server namespace disconnect");
      },
      messages(event) { return events.filter((entry) => entry.event === event).map((entry) => entry.payload); },
    };
    await new Promise((resolve) => middleware(socket, resolve));
    sockets.set(id, socket);
    onConnection(socket);
    return socket;
  }

  return { connect };
}

async function join(socket, meetingCode, name, rejoinToken) {
  await socket.receive("join-request", { meetingCode, name, rejoinToken, media: { audio: true } });
  return socket.messages("room-joined").at(-1);
}

test("a host reconnecting with a valid token replaces the stale live connection", async () => {
  const { connect } = harness();
  const host = await connect("old-host");
  const guest = await connect("existing-guest");
  const original = await join(host, "rejoin-host-test", "Host");
  await join(guest, "rejoin-host-test", "Guest");
  await host.receive("admit-user", { socketId: guest.id });
  assert.equal(guest.messages("room-joined").at(-1).hostSocketId, host.id);

  const replacement = await connect("new-host");
  const joined = await join(replacement, "rejoin-host-test", "Host", original.rejoinToken);

  assert.equal(host.connected, false, "stale host must be disconnected");
  assert.equal(joined.hostSocketId, replacement.id, "host authority follows the replacement");
  assert.deepEqual(joined.peers.map((peer) => peer.socketId), [guest.id]);
  assert.deepEqual(guest.messages("user-left"), [{ socketId: host.id }]);
  assert.deepEqual(guest.messages("host-changed"), [{ hostSocketId: replacement.id }]);
  assert.notEqual(joined.rejoinToken, original.rejoinToken);

  // A consumed token must not bypass the waiting room again.
  const replay = await connect("replayed-host");
  await join(replay, "rejoin-host-test", "Replay", original.rejoinToken);
  assert.deepEqual(replay.messages("room-joined"), []);
  assert.deepEqual(replay.messages("join-pending"), [{ meetingCode: "rejoin-host-test" }]);
});

test("an admitted guest reconnecting after a transport drop keeps one participant entry", async () => {
  const { connect } = harness();
  const host = await connect("drop-host");
  const guest = await connect("drop-guest");
  await join(host, "rejoin-guest-test", "Host");
  await join(guest, "rejoin-guest-test", "Guest");
  await host.receive("admit-user", { socketId: guest.id });
  const original = guest.messages("room-joined").at(-1);

  guest.disconnect("transport close");
  assert.deepEqual(host.messages("user-reconnecting"), [{ socketId: guest.id }]);

  const replacement = await connect("new-guest");
  const joined = await join(replacement, "rejoin-guest-test", "Guest", original.rejoinToken);

  assert.equal(joined.hostSocketId, host.id, "guest recovery must not transfer host authority");
  assert.deepEqual(joined.peers.map((peer) => peer.socketId), [host.id]);
  assert.deepEqual(host.messages("user-left"), [{ socketId: guest.id }]);
  assert.equal(host.messages("user-joined").at(-1).socketId, replacement.id);
  assert.deepEqual(replacement.messages("join-pending"), []);
});

test("only the host can approve or reject a guest in the waiting room", async () => {
  const { connect } = harness();
  const host = await connect("moderation-host");
  const member = await connect("moderation-member");
  const waiting = await connect("moderation-waiting");
  await join(host, "moderation-test", "Host");
  await join(member, "moderation-test", "Member");
  await host.receive("admit-user", { socketId: member.id });
  await join(waiting, "moderation-test", "Waiting");

  await member.receive("admit-user", { socketId: waiting.id });
  await member.receive("reject-user", { socketId: waiting.id });
  assert.deepEqual(member.messages("call-error"), [
    { message: "Only the host can do that" },
    { message: "Only the host can do that" },
  ]);
  assert.deepEqual(waiting.messages("room-joined"), []);
  assert.deepEqual(waiting.messages("join-rejected"), []);

  await host.receive("admit-user", { socketId: waiting.id });
  assert.equal(waiting.messages("user-admitted").length, 1);
  assert.equal(waiting.messages("room-joined").at(-1).hostSocketId, host.id);
});

test("signaling only reaches admitted peers in the same meeting", async () => {
  const { connect } = harness();
  const host = await connect("signal-host");
  const peer = await connect("signal-peer");
  const waiting = await connect("signal-waiting");
  const outsider = await connect("signal-outsider");
  await join(host, "signal-test", "Host");
  await join(peer, "signal-test", "Peer");
  await host.receive("admit-user", { socketId: peer.id });
  await join(waiting, "signal-test", "Waiting");
  await join(outsider, "other-signal-test", "Outsider");

  const data = { type: "offer", sdp: "test-description" };
  await waiting.receive("signal", { to: host.id, data });
  await outsider.receive("signal", { to: host.id, data });
  await host.receive("signal", { to: waiting.id, data });
  await host.receive("signal", { to: outsider.id, data });
  await host.receive("signal", { to: peer.id, data: { type: "invalid" } });
  await host.receive("signal", { to: peer.id, data: { type: "offer", sdp: "x".repeat(70_000) } });
  assert.deepEqual(host.messages("signal"), []);
  assert.deepEqual(waiting.messages("signal"), []);
  assert.deepEqual(outsider.messages("signal"), []);
  assert.deepEqual(peer.messages("signal"), []);

  await host.receive("signal", { to: peer.id, data });
  assert.deepEqual(peer.messages("signal"), [{ from: host.id, data }]);
});
