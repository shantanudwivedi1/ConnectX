import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import User from "../models/user.model.js";
import Meeting from "../models/meeting.model.js";
import config from "../config.js";

const SALT_ROUNDS = 10;
const TOKEN_TTL = "7d";
// Pragmatic check: something@domain.tld, no spaces.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;
const MEETING_CODE_RE = /^[a-z0-9-]{3,32}$/;

const JWT_ALGORITHM = "HS256";
const getSecret = () => config.jwtSecret;

// Compared against when the email doesn't exist, so a failed login takes the
// same time either way and doesn't reveal which emails have accounts.
const DUMMY_HASH = bcrypt.hashSync("connectx-timing-equalizer", SALT_ROUNDS);

const asString = (value) => (typeof value === "string" ? value.trim() : "");

const issueToken = (userId) =>
  jwt.sign({ sub: String(userId) }, getSecret(), { expiresIn: TOKEN_TTL, algorithm: JWT_ALGORITHM });

const isTokenValid = (token) => {
  try {
    jwt.verify(token, getSecret(), { algorithms: [JWT_ALGORITHM] });
    return true;
  } catch {
    return false;
  }
};

// ---------- Session helpers ----------

// Resolves a bearer token to its user, or null if invalid/revoked.
// Also used by socketManager.js to identify signed-in socket clients.
export const getUserFromToken = async (token) => {
  if (typeof token !== "string" || !token) return null;
  let payload;
  try {
    payload = jwt.verify(token, getSecret(), { algorithms: [JWT_ALGORITHM] });
  } catch {
    return null;
  }
  const user = await User.findById(payload.sub).select("+token");
  // The token must match the one stored on the user so logout revokes it.
  if (!user || user.token !== token) return null;
  return user;
};

// ---------- Middleware ----------

export const requireAuth = async (req, res, next) => {
  const header = req.headers.authorization || "";
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) {
    return res.status(401).json({ message: "Authentication required" });
  }

  const user = await getUserFromToken(token);
  if (!user) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  req.user = user;
  next();
};

// ---------- Auth ----------

export const register = async (req, res) => {
  const name = asString(req.body?.name);
  const email = asString(req.body?.email).toLowerCase();
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const confirmPassword = req.body?.confirmPassword;

  if (!name || !email || !password) {
    return res.status(400).json({ message: "Name, email and password are required" });
  }
  if (name.length > 80) {
    return res.status(400).json({ message: "Name must be at most 80 characters" });
  }
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_RE.test(email)) {
    return res.status(400).json({ message: "Enter a valid email address" });
  }
  if (password.length < 8 || password.length > 72) {
    return res.status(400).json({ message: "Password must be 8-72 characters" });
  }
  // Optional server-side check; the signup form always sends it.
  if (confirmPassword !== undefined && confirmPassword !== password) {
    return res.status(400).json({ message: "Passwords do not match" });
  }

  const existing = await User.exists({ email });
  if (existing) {
    return res.status(409).json({ message: "An account with this email already exists" });
  }

  const hashed = await bcrypt.hash(password, SALT_ROUNDS);
  try {
    await User.create({ name, email, password: hashed });
  } catch (err) {
    if (err?.code === 11000) {
      return res.status(409).json({ message: "An account with this email already exists" });
    }
    throw err;
  }

  return res.status(201).json({ message: "Account created" });
};

export const login = async (req, res) => {
  const email = asString(req.body?.email).toLowerCase();
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  if (!email || !password) {
    return res.status(400).json({ message: "Email and password are required" });
  }
  if (email.length > MAX_EMAIL_LENGTH || password.length > 72) {
    return res.status(401).json({ message: "Invalid email or password" });
  }

  const user = await User.findOne({ email }).select("+password +token");
  const ok = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);
  if (!ok || !user) {
    return res.status(401).json({ message: "Invalid email or password" });
  }

  // Reuse a still-valid session token so logging in on a second device
  // doesn't sign the first one out.
  if (!user.token || !isTokenValid(user.token)) {
    user.token = issueToken(user._id);
    await user.save();
  }

  return res.json({ token: user.token, user: user.toJSON() });
};

export const verify = async (req, res) => {
  return res.json({ user: req.user.toJSON() });
};

export const logout = async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $unset: { token: 1 } });
  return res.json({ message: "Logged out" });
};

// ---------- Meeting history ----------

export const getHistory = async (req, res) => {
  const userId = req.user._id;
  const meetings = await Meeting.find({ $or: [{ hostUser: userId }, { participants: userId }] })
    .sort({ startTime: -1 })
    .limit(50)
    .populate("hostUser", "name")
    .lean();

  const history = meetings.map((m) => ({
    id: m._id,
    meetingCode: m.meetingCode,
    host: m.hostUser ? { name: m.hostUser.name } : null,
    isHost: m.hostUser ? String(m.hostUser._id) === String(userId) : false,
    participantCount: m.participants.length,
    startTime: m.startTime,
    endTime: m.endTime,
  }));

  return res.json({ meetings: history });
};

export const addToHistory = async (req, res) => {
  const meetingCode = asString(req.body?.meetingCode).toLowerCase();
  if (!MEETING_CODE_RE.test(meetingCode)) {
    return res.status(400).json({
      message: "Meeting code must be 3-32 characters: lowercase letters, numbers or dashes",
    });
  }

  const userId = req.user._id;

  // Join the active (not yet ended) meeting with this code, or start a new one as host.
  const active = await Meeting.findOne({ meetingCode, endTime: null }).sort({ startTime: -1 });
  if (active) {
    if (String(active.hostUser) !== String(userId)) {
      await Meeting.updateOne({ _id: active._id }, { $addToSet: { participants: userId } });
    }
    return res.json({ meeting: { id: active._id, meetingCode, isHost: String(active.hostUser) === String(userId) } });
  }

  const meeting = await Meeting.create({ meetingCode, hostUser: userId });
  return res.status(201).json({ meeting: { id: meeting._id, meetingCode, isHost: true } });
};

// Marks the active meeting(s) for a code as ended. Called by socketManager.js
// once the last participant has left the call.
export const endActiveMeeting = async (meetingCode) => {
  if (!MEETING_CODE_RE.test(meetingCode)) return 0;
  const result = await Meeting.updateMany({ meetingCode, endTime: null }, { $set: { endTime: new Date() } });
  return result.modifiedCount;
};

// True if this user created the currently active meeting with this code.
// Used by socketManager.js so the meeting owner always enters as host.
export const isMeetingHost = async (meetingCode, userId) => {
  if (!userId || !MEETING_CODE_RE.test(meetingCode)) return false;
  return Boolean(await Meeting.exists({ meetingCode, endTime: null, hostUser: userId }));
};
