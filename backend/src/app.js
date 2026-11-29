import config, { isAllowedOrigin } from "./config.js";
import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import mongoose from "mongoose";
import userRoutes from "./routes/users.routes.js";
import initSocketManager, { RECOVERY_MS } from "./controllers/socketManager.js";
import { securityHeaders, corsPolicy, apiLimiter } from "./middleware/security.js";

const app = express();
const server = createServer(app);

// Behind Render/Railway's proxy, so req.ip (used by rate limiting) is the real client.
app.set("trust proxy", config.trustProxy);

// Socket.IO instance; signaling and chat handlers live in controllers/socketManager.js.
const io = new Server(server, {
  cors: {
    origin: config.clientOrigins,
    methods: ["GET", "POST"],
  },
  // CORS headers don't apply to WebSocket upgrades, so check the Origin here too.
  // Requests without an Origin (non-browser clients) are allowed; they still need
  // a valid token to act as a signed-in user.
  allowRequest: (req, callback) => {
    const origin = req.headers.origin;
    callback(null, !origin || isAllowedOrigin(origin));
  },
  // Largest legitimate message is an SDP offer (well under 64 KB).
  maxHttpBufferSize: 100_000,
  // Restore id, rooms and missed events for sockets that drop briefly.
  connectionStateRecovery: {
    maxDisconnectionDuration: RECOVERY_MS,
    skipMiddlewares: true,
  },
});

app.use(securityHeaders);
app.use(corsPolicy);
app.use(express.json({ limit: "40kb" }));

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    mongo: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
  });
});

app.use("/api", apiLimiter);
app.use("/api/v1/users", userRoutes);

app.use((req, res) => {
  res.status(404).json({ message: "Not found" });
});

// Express 5 forwards rejected async handlers here. Never send internals to the client.
app.use((err, req, res, _next) => {
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid JSON body" });
  }
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ message: "Request body too large" });
  }
  console.error("[error]", err);
  res.status(500).json({ message: "Internal server error" });
});

initSocketManager(io);

const start = async () => {
  try {
    await mongoose.connect(config.mongoUrl);
    console.log("[mongo] connected");
  } catch (err) {
    console.error(`[mongo] connection failed: ${err.message}`);
    process.exit(1);
  }

  server.listen(config.port, () => {
    console.log(
      `[server] listening on port ${config.port} (${config.isProduction ? "production" : "development"}), ` +
        `allowed origins: ${config.clientOrigins.join(", ")}`
    );
  });
};

// Hosts send SIGTERM before replacing an instance: stop accepting work, then exit.
let shuttingDown = false;
const shutdown = (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] ${signal} received, shutting down`);
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  // Disconnects all sockets and closes the HTTP server.
  io.close(async () => {
    await mongoose.disconnect().catch(() => {});
    process.exit(0);
  });
};
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

start();
