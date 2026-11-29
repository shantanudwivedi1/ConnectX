// Central source for backend URLs and WebRTC config. Import from here; never hardcode URLs in components.
const DEFAULT_DEV_BACKEND = "http://localhost:8000";

const backendUrl = (import.meta.env.VITE_BACKEND_URL || DEFAULT_DEV_BACKEND).replace(/\/+$/, "");

const DEFAULT_ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

// Optional override (e.g. to add a TURN server): VITE_ICE_SERVERS='[{"urls":"turn:...","username":"...","credential":"..."}]'
const parseIceServers = () => {
  const raw = import.meta.env.VITE_ICE_SERVERS;
  if (!raw) return DEFAULT_ICE_SERVERS;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length ? parsed : DEFAULT_ICE_SERVERS;
  } catch {
    console.warn("VITE_ICE_SERVERS is not valid JSON; using default STUN servers.");
    return DEFAULT_ICE_SERVERS;
  }
};

const environment = {
  isProduction: import.meta.env.PROD,
  backendUrl,
  apiBaseUrl: `${backendUrl}/api/v1`,
  socketUrl: backendUrl,
  iceServers: parseIceServers(),
};

export default environment;
