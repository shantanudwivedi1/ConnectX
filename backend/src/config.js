// Central, validated configuration. All secrets come from environment variables
// (backend/.env locally, the host's dashboard in production) and are never logged.
import "dotenv/config";

const isProduction = process.env.NODE_ENV === "production";

const parseOrigins = (value) =>
  (value || "")
    .split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean);

const clientOrigins = parseOrigins(process.env.CLIENT_ORIGIN || (isProduction ? "" : "http://localhost:3000"));

// Render / Railway / Heroku put one proxy in front of the app; needed for real client IPs in rate limiting.
const trustProxy = process.env.TRUST_PROXY !== undefined ? Number(process.env.TRUST_PROXY) : isProduction ? 1 : 0;

const config = {
  isProduction,
  port: Number(process.env.PORT) || 8000,
  mongoUrl: process.env.MONGO_URL || "",
  jwtSecret: process.env.JWT_SECRET || "",
  clientOrigins,
  trustProxy: Number.isFinite(trustProxy) ? trustProxy : 0,
};

const problems = [];
if (!config.mongoUrl) problems.push("MONGO_URL is not set.");
if (!config.jwtSecret) problems.push("JWT_SECRET is not set.");
if (isProduction) {
  if (config.jwtSecret.length < 32 || config.jwtSecret === "change-me") {
    problems.push("JWT_SECRET must be a random value of at least 32 characters in production.");
  }
  if (!clientOrigins.length) problems.push("CLIENT_ORIGIN must list the frontend URL(s) in production.");
  const insecure = clientOrigins.filter((o) => !o.startsWith("https://"));
  if (insecure.length) problems.push(`CLIENT_ORIGIN must use https in production (got ${insecure.join(", ")}).`);
}
if (clientOrigins.includes("*")) problems.push("CLIENT_ORIGIN must not be '*'; list the exact frontend origin(s).");

if (problems.length) {
  console.error("[config] Invalid configuration:\n  - " + problems.join("\n  - "));
  console.error("[config] See backend/.env.example and README.md.");
  process.exit(1);
}

export const isAllowedOrigin = (origin) => clientOrigins.includes(String(origin).replace(/\/+$/, ""));

export default config;
