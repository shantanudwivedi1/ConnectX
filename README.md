# ConnectX

Browser-based video meetings: peer-to-peer WebRTC video and audio, screen sharing, in-meeting chat, a waiting room with host controls, in-browser recording, and meeting history for signed-in users.

- **Frontend:** React 19 + Vite, React Router, Socket.IO client (`frontend/`)
- **Backend:** Node.js, Express 5, Socket.IO signaling, Mongoose (`backend/`)
- **Database:** MongoDB (Atlas in production)

Project report and presentation (CA222B): [`docs/ConnectX_Project_Report.docx`](docs/ConnectX_Project_Report.docx) and [`docs/ConnectX_Presentation.pptx`](docs/ConnectX_Presentation.pptx).

See `PRD.md` for the product spec.

---

## Contents

1. [Features](#features)
2. [Architecture](#architecture)
3. [Local development](#local-development)
4. [Environment variables](#environment-variables)
5. [Deploying to the cloud](#deploying-to-the-cloud)
6. [Security](#security)
7. [Scaling and limitations](#scaling-and-limitations)
8. [Troubleshooting](#troubleshooting)

---

## Features

- **Accounts:** sign up and log in with email and password. Passwords are hashed with bcrypt. Sessions use JWTs that are revoked on logout.
- **Dashboard:** start a new meeting or join one by code, and see your meeting history (when each meeting started, and whether you hosted). End times are recorded in the database when the last person leaves.
- **Guests:** anyone with a meeting link can join without an account.
- **Video calls:** WebRTC mesh with camera and mic toggles, plus screen sharing that switches tracks without renegotiating.
- **Chat:** live in-meeting chat. Late joiners see recent history.
- **Waiting room:** the first person in becomes host, and the signed-in owner of a meeting always enters as host. Everyone else waits until the host admits or denies them.
- **Host controls:** mute or remove participants. If the host leaves, host passes to the longest-present participant.
- **Recording:** records the meeting in the browser (`MediaRecorder`) and downloads a `.webm`. Nothing is uploaded, and everyone in the call sees who is recording.
- **Active speaker:** a highlight from Web Audio level analysis, plus a participant drawer showing live mic, camera, screen and connection state.
- **Resilience:**
  - ICE restart when a peer connection drops.
  - Socket.IO connection-state recovery for drops under 20s.
  - Rejoin tokens, so a page refresh or longer drop skips the waiting room.
- **Responsive:** works down to 375px-wide phones.

## Architecture

```
┌──────────────────────── Browser (React SPA) ────────────────────────┐
│  pages/VideoMeet.jsx ── RTCPeerConnection (P2P media) ◄──────────┐  │
│        │  Socket.IO client                                       │  │
│        │  (signaling, chat, waiting room, moderation)            │  │
│  contexts/AuthContext.jsx ── axios (REST: auth, history)         │  │
└────────┼───────────────────────────────┼─────────────────────────┼──┘
         │ wss://                        │ https://                │ WebRTC (STUN/TURN)
┌────────▼───────────────────────────────▼──────┐                  │
│  backend/src/app.js (Express + Socket.IO)     │        other participants
│   controllers/socketManager.js  (rooms, lobby,│
│                                 signaling)    │
│   controllers/user.controller.js (auth, history)
└────────────────────────┬──────────────────────┘
                         │ Mongoose
                  MongoDB (users, meetings)
```

```
backend/
  src/app.js                    Express app, Socket.IO server, startup and shutdown
  src/config.js                 validated environment configuration
  src/middleware/security.js    helmet headers, CORS allowlist, rate limits
  src/controllers/socketManager.js   real-time events (see header comment for the full contract)
  src/controllers/user.controller.js REST auth and meeting history
  src/models/                   user.model.js, meeting.model.js
  src/routes/users.routes.js    /api/v1/users/*
frontend/
  src/environment.js            backend URL and ICE servers (the only place URLs live)
  src/contexts/AuthContext.jsx  auth state and every REST call
  src/pages/                    Landing, Authentication, Home, VideoMeet
  src/components/               VideoGrid, ControlBar, ChatPanel, WaitingRoom, ParticipantDrawer
  src/hooks/                    useMeetingRecorder, useActiveSpeaker
  vercel.json / netlify.toml    static hosting config and security headers
render.yaml                     Render Blueprint for the backend
```

**REST API** (`/api/v1/users`):

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/register` | none | `{ name, email, password, confirmPassword }` |
| POST | `/login` | none | `{ email, password }` → `{ token, user }` |
| GET | `/verify` | Bearer | current user |
| POST | `/logout` | Bearer | revokes the token |
| GET | `/history` | Bearer | your meetings (host or participant) |
| POST | `/history` | Bearer | `{ meetingCode }`: join or start a meeting record |

`GET /health` returns `{ status, mongo }` for uptime checks.

---

## Local development

**Requirements:**
- Node.js 20 or newer (22 LTS recommended).
- A MongoDB database. Use a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster (see [step 1 below](#1-mongodb-atlas)) or a local `mongod`.
- Chrome, Edge or Firefox. Camera and mic access works on `localhost` without HTTPS.

### 1. Install

```bash
git clone <your-repo-url> connectx
```

```bash
cd connectx/backend && npm install
```

```bash
cd ../frontend && npm install
```

### 2. Configure

```bash
cp backend/.env.example backend/.env
```

```bash
cp frontend/.env.example frontend/.env
```

Edit `backend/.env`:
- Set `MONGO_URL` to your database.
- Set `JWT_SECRET` to a long random value. Generate one with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

The frontend default (`VITE_BACKEND_URL=http://localhost:8000`) works as-is.

### 3. Run

Use two terminals:

```bash
cd backend && npm run dev
```

```bash
cd frontend && npm run dev
```

Open http://localhost:3000. To try a call on one machine, open the meeting link in two different browsers (or a normal and a private window) so each has its own camera session.

### Scripts

| Where | Command | What it does |
|---|---|---|
| backend | `npm run dev` | API + Socket.IO on :8000, restarts on file changes |
| backend | `npm start` | production start (used by Render/Railway) |
| backend | `npm test` | Node test runner for reconnection, room isolation, moderation and chat limits |
| frontend | `npm run dev` | Vite dev server on :3000 |
| frontend | `npm run build` | production bundle in `frontend/dist` (needs `VITE_BACKEND_URL`) |
| frontend | `npm run preview` | serve the production bundle locally |
| frontend | `npm run lint` | ESLint (unused code, React hooks rules) |
| frontend | `npm test` | Node test runner for meeting-code generation and validation |

---

## Environment variables

### Backend (`backend/.env` locally; the host's dashboard in production)

| Variable | Required | Example | Notes |
|---|---|---|---|
| `MONGO_URL` | yes | `mongodb+srv://user:pass@cluster0.xxxxx.mongodb.net/connectx` | Include the database name (`/connectx`). |
| `JWT_SECRET` | yes | 96 hex chars | Production refuses fewer than 32 characters or the placeholder. Changing it signs everyone out. |
| `CLIENT_ORIGIN` | yes in prod | `https://connectx.vercel.app` | Exact frontend origin(s), comma-separated, no trailing slash. Production requires `https` and rejects `*`. Defaults to `http://localhost:3000` in development. |
| `NODE_ENV` | prod | `production` | Turns on the strict checks above. |
| `PORT` | no | `8000` | Hosts inject this automatically. |
| `TRUST_PROXY` | no | `1` | Number of proxies in front of the app. Defaults to 1 in production, which is right for Render and Railway. |

The server checks its configuration at startup and exits with a clear message if anything is wrong.

### Frontend (`frontend/.env` locally; build environment variables on Vercel/Netlify)

| Variable | Required | Example | Notes |
|---|---|---|---|
| `VITE_BACKEND_URL` | yes for builds | `https://connectx-api.onrender.com` | Backend base URL. Production builds fail if it's missing or not `https` (localhost excepted). |
| `VITE_ICE_SERVERS` | no | `[{"urls":"turn:turn.example.com:3478","username":"u","credential":"p"}]` | JSON array of ICE servers. Defaults to Google STUN. Add TURN for reliable calls (see [Scaling and limitations](#scaling-and-limitations)). |

> Everything prefixed `VITE_` is compiled into the public JavaScript bundle. **Never put secrets in the frontend env.** The bundle has been checked: it contains no backend secrets, no database host, and no source maps.

---

## Deploying to the cloud

Deploy in this order: database → backend → frontend → point the backend at the frontend URL.

### 1. MongoDB Atlas

1. Create a free **M0** cluster at https://cloud.mongodb.com.
2. **Database Access** → add a database user with a strong password and the *Read and write to any database* role.
3. **Network Access** → add the IP addresses your backend host connects from. Render and Railway free tiers have no fixed outbound IPs, so most people allow `0.0.0.0/0`. That's acceptable only with a strong database password. Use your host's static outbound IPs if you have them.
4. **Connect** → *Drivers* → copy the `mongodb+srv://` string. Put your password in and add the database name before the `?`, for example `...mongodb.net/connectx?retryWrites=true&w=majority`. This is your `MONGO_URL`.

### 2a. Backend on Render (recommended)

**Using the Blueprint (`render.yaml`):**
1. Push this repo to GitHub.
2. In Render: **New → Blueprint** → pick the repo. Render reads `render.yaml`, which creates a Node web service with root directory `backend`, `npm start`, and a health check on `/health`.
3. When prompted, set:
   - `MONGO_URL`: the Atlas string from step 1.
   - `CLIENT_ORIGIN`: your frontend URL. If you don't know it yet, use a placeholder like `https://example.com` and update it after step 3.
   - `JWT_SECRET` is generated automatically.
4. Deploy, then open `https://<service>.onrender.com/health`. It should return `{"status":"ok","mongo":"connected"}`.

**Or manually:** New → Web Service, root directory `backend`, build `npm ci --omit=dev`, start `npm start`, health check path `/health`, and the environment variables from the table above, including `NODE_ENV=production`.

> On Render's free plan the service sleeps after 15 minutes idle, and the first request after that takes about a minute. Use a paid instance for real meetings.

### 2b. Backend on Railway (alternative)

1. **New Project → Deploy from GitHub repo**, then set the service **Root Directory** to `backend`. Railway detects Node and runs `npm start` (a `Procfile` is included too).
2. **Variables:** add `MONGO_URL`, `JWT_SECRET` (generate one as shown above), `CLIENT_ORIGIN`, and `NODE_ENV=production`.
3. **Settings → Networking → Generate Domain**. Then set the health check path to `/health`.

WebSockets work on both Render and Railway with no extra setup.

### 3a. Frontend on Vercel (recommended)

1. **Add New → Project** → import the repo, and set **Root Directory** to `frontend`. The framework preset is Vite, and `vercel.json` supplies build settings, SPA rewrites and security headers.
2. **Environment Variables:** `VITE_BACKEND_URL` = your backend URL from step 2 (`https://...`, no trailing slash). Optionally add `VITE_ICE_SERVERS`.
3. Deploy. Your site is at `https://<project>.vercel.app`.

### 3b. Frontend on Netlify (alternative)

1. **Add new site → Import from Git**, then set **Base directory** to `frontend`. `netlify.toml` sets the build command, the publish directory (`dist`), SPA redirects and headers.
2. **Site configuration → Environment variables:** add `VITE_BACKEND_URL` (and optionally `VITE_ICE_SERVERS`), then trigger a deploy.

### 4. Connect the two

1. In the backend's environment, set `CLIENT_ORIGIN` to the exact frontend origin, for example `https://connectx.vercel.app`. To also allow a custom domain, list both: `https://connectx.vercel.app,https://meet.example.com`.
2. Redeploy or restart the backend.
3. Check it: sign up, start a meeting, and join it from a second device on a different network (for example a phone on mobile data).

> **Vercel preview deployments** get their own URLs, which aren't in `CLIENT_ORIGIN`, so their API and socket calls will be refused. Add a preview URL to `CLIENT_ORIGIN` only if you need to test it.

### Updating

Push to the default branch and both hosts redeploy automatically. Changing a `VITE_` variable needs a new frontend build. Changing a backend variable needs a backend restart.

---

## Security

What's in place:

- **Secrets:**
  - They live only in environment variables, and `.env` files are git-ignored and have never been committed.
  - `config.js` validates them at startup and never logs them.
  - The production bundle has no source maps and no backend values.
- **Auth:**
  - bcrypt password hashes.
  - JWTs pinned to HS256, with a 7-day expiry, checked against the token stored on the user (so logout revokes them).
  - Login takes the same time whether or not the email exists, so it can't be used to find accounts.
- **CORS:** an exact-match allowlist (`CLIENT_ORIGIN`) for REST. The Socket.IO handshake checks the `Origin` header too, because CORS headers don't apply to WebSocket upgrades.
- **Security headers:**
  - **API:** `helmet` adds CSP `default-src 'none'`, HSTS, nosniff and frame denial, and removes `X-Powered-By`.
  - **Frontend** (`vercel.json` / `netlify.toml`):
    - a strict CSP, `frame-ancestors 'none'` and HSTS
    - a Permissions-Policy limiting camera, mic and screen capture to the site itself
  - **Tighter option:** you can narrow `connect-src` in the CSP from `https: wss:` to your exact backend URL.
- **Rate limiting:**
  - **REST:**
    - 300 API requests per 15 minutes per IP
    - 10 *failed* logins per 15 minutes per IP
    - 10 sign-ups per hour per IP
  - **Sockets:** per-connection limits on chat (8 per 5s), join requests, signaling, media/recording updates and moderation, plus a 100 KB maximum message size.
- **Input validation:**
  - Emails, names, meeting codes and chat (1,000 characters) are type- and length-checked.
  - Non-string values are rejected, which blocks NoSQL operator injection.
  - Chat is rendered as text, never HTML.
- **Server-enforced authority:**
  - Only the host can admit, deny, mute or remove.
  - People in the waiting room can't send connection data or chat.
  - Signaling is only relayed between members of the same room.
- **Privacy:**
  - Other users' emails and account ids are never sent to other clients.
  - Recordings stay in the recorder's browser, and everyone sees a recording indicator.
- **Dependencies:** `npm audit` reports 0 known vulnerabilities in both projects.

Recommended next steps beyond this project's scope: put a TURN server behind authenticated, short-lived credentials; add a shared rate-limit store (Redis) if you run more than one backend instance; and set up uptime and error monitoring.

---

## Scaling and limitations

- **Single backend instance:** rooms, waiting rooms, chat history and rejoin tokens are held in server memory, so run exactly one backend instance (`render.yaml` pins `numInstances: 1`). A restart or redeploy ends live meetings; participants rejoin and go through the waiting room again.
  - **To scale out:** use the Socket.IO Redis adapter and move room state into Redis.
- **Mesh topology:** every participant sends media directly to every other participant, which works well for about 2–6 people. Larger meetings need an SFU (for example LiveKit or mediasoup).
- **TURN server:** STUN alone can't connect some corporate, school or mobile networks. For reliable calls, add a TURN server (for example coturn, or a managed one such as Twilio or Metered) through `VITE_ICE_SERVERS`.
- **Recording:**
  - Supported in Chrome, Edge and Firefox. The button is hidden where WebM recording isn't supported, such as Safari.
  - The recorder's tab should stay visible, because browsers throttle background tabs and the video frame rate drops.
- **HTTPS is required in production:** browsers only allow camera, mic and screen capture on secure origins. Vercel, Netlify, Render and Railway all provide HTTPS automatically.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| Backend exits with `[config] Invalid configuration` | Read the listed problems; usually `JWT_SECRET` is too short, or `CLIENT_ORIGIN` is missing or not `https` in production. |
| Frontend loads but login says "Cannot reach the server" | `VITE_BACKEND_URL` is wrong or the backend is asleep. Open `<backend>/health`, then rebuild the frontend after fixing the variable. |
| Browser console shows CORS errors, or the socket fails to connect | `CLIENT_ORIGIN` must exactly match the frontend origin (scheme + host, no trailing slash). Restart the backend after changing it. |
| `[mongo] connection failed` | Check the Atlas user and password, URL-encode special characters in the password, and check Atlas Network Access. |
| Both people joined but video stays "Connecting…" | A network is blocking peer-to-peer traffic, so add a TURN server via `VITE_ICE_SERVERS`. |
| Camera or mic unavailable | The page must be `https` (or localhost), and the browser's site permissions must allow camera and mic. |
| `npm run build` fails with `VITE_BACKEND_URL is not set` | Set it in `frontend/.env` locally or in the hosting provider's environment variables. |
