import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { isAllowedOrigin } from "../config.js";

// Security headers for a JSON API (no HTML is served).
export const securityHeaders = helmet({
  contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
});

// Exact-match CORS allowlist from CLIENT_ORIGIN. Requests without an Origin
// header (health checks, curl) are allowed but get no CORS headers.
export const corsPolicy = cors({
  origin: (origin, callback) => callback(null, !origin || isAllowedOrigin(origin)),
  methods: ["GET", "POST"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 600,
});

const limiter = (options) =>
  rateLimit({
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res, _next, opts) =>
      res.status(opts.statusCode).json({ message: "Too many requests. Please try again later." }),
    ...options,
  });

// Everything under /api.
export const apiLimiter = limiter({ windowMs: 15 * 60_000, limit: 300 });

// Brute-force protection: failed logins per IP.
export const loginLimiter = limiter({ windowMs: 15 * 60_000, limit: 10, skipSuccessfulRequests: true });

// Account creation per IP.
export const registerLimiter = limiter({ windowMs: 60 * 60_000, limit: 10 });
