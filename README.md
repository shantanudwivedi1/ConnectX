# ConnectX

Browser-based video conferencing: React SPA frontend + Express REST API / Socket.IO signaling backend + MongoDB.

See `PRD.md` for the product spec, `PLAN.md` for the phased roadmap, and `CLAUDE.md` for contributor/agent rules.

## Structure

```
backend/   Express + Socket.IO + Mongoose (port 8000)
frontend/  React (Vite) SPA (port 3000)
```

## Setup

Requirements: Node.js 20+, a MongoDB instance (local or Atlas).

```bash
# Backend
cd backend
cp .env.example .env   # set MONGO_URL, JWT_SECRET, etc.
npm install
npm run dev

# Frontend (separate terminal)
cd frontend
cp .env.example .env   # optional: VITE_BACKEND_URL
npm install
npm run dev
```

Backend health check: `GET http://localhost:8000/health`. The frontend's placeholder page shows the Socket.IO connection status.
