import "dotenv/config";
import express from "express";
import { createServer } from "node:http";
import { Server } from "socket.io";
import mongoose from "mongoose";
import cors from "cors";
import userRoutes from "./routes/users.routes.js";
import initSocketManager, { RECOVERY_MS } from "./controllers/socketManager.js";

const PORT = process.env.PORT || 8000;
const MONGO_URL = process.env.MONGO_URL;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://localhost:3000";

const app = express();
const server = createServer(app);

// Socket.IO instance; signaling and chat handlers live in controllers/socketManager.js.
const io = new Server(server, {
  cors: {
    origin: CLIENT_ORIGIN,
    methods: ["GET", "POST"],
    credentials: true,
  },
  // Restore id, rooms and missed events for sockets that drop briefly.
  connectionStateRecovery: {
    maxDisconnectionDuration: RECOVERY_MS,
    skipMiddlewares: true,
  },
});

app.use(cors({ origin: CLIENT_ORIGIN, credentials: true }));
app.use(express.json({ limit: "40kb" }));
app.use(express.urlencoded({ limit: "40kb", extended: true }));

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    mongo: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
  });
});

app.use("/api/v1/users", userRoutes);

app.use((req, res) => {
  res.status(404).json({ message: "Not found" });
});

// Express 5 forwards rejected async handlers here.
app.use((err, req, res, _next) => {
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid JSON body" });
  }
  console.error("[error]", err);
  res.status(500).json({ message: "Internal server error" });
});

initSocketManager(io);

const start = async () => {
  if (!MONGO_URL) {
    console.error("MONGO_URL is not set. Copy backend/.env.example to backend/.env.");
    process.exit(1);
  }
  try {
    const conn = await mongoose.connect(MONGO_URL);
    console.log(`[mongo] connected: ${conn.connection.host}`);
  } catch (err) {
    console.error(`[mongo] connection failed: ${err.message}`);
    process.exit(1);
  }

  server.listen(PORT, () => {
    console.log(`[server] listening on port ${PORT}`);
  });
};

start();

export { app, server, io };
