ConnectX — Greenfield Development Roadmap & Checklist (PLAN.md)
An operational blueprint designed for building the ConnectX WebRTC video conferencing application from scratch inside a brand-new empty ConnectX/ directory using AI coding agents (such as Claude Code, Cursor, or ChatGPT Codex).


Operating Protocol for AI Agents
To maintain clean architecture and prevent scope creep, adhere strictly to the following agent execution lifecycle for every phase:

Atomic Scope Execution: Work strictly one phase (or sub-task) at a time. Never attempt multi-phase refactoring in a single prompt context window.
Commit & Reset Boundary: After successfully implementing and manually validating a milestone locally, run:
git add . && git commit -m "feat(<phase>): <milestone-description>"
Clear your AI agent chat session before starting the next task to prevent context degradation.
Synchronization Guarantee: Maintain exact 1:1 mapping between client-side WebRTC listeners in frontend/src/pages/VideoMeet.jsx and server-side socket handlers in backend/src/controllers/socketManager.js.


Technical Architecture Overview
Layer
Stack / File Path
Key Responsibilities
Root Directory
ConnectX/
Root repository containing independent backend/ and frontend/ applications
Backend Express Server
ConnectX/backend/
Express HTTP server, Socket.IO signaling server, MongoDB models, and Auth REST API
Frontend React App
ConnectX/frontend/
Modular React UI components (VideoGrid, ControlBar, ChatPanel, WaitingRoom), hooks, and page views
Signaling Controller
ConnectX/backend/src/controllers/socketManager.js
Real-time room management, WebRTC offer/answer relay, lobby queues, and host moderation events



Phase 0: Project Initialization & Boilerplate Setup
Initialize the root repository and set up foundational Express backend and React frontend application skeletons from scratch.

Create Workspace & Version Control
Target File(s): ConnectX/.gitignore, ConnectX/README.md
Action: Create clean empty folder ConnectX/ and initialize Git repository (git init). Create a root .gitignore excluding node_modules/, .env files, and build outputs across subprojects.
Scaffold Express + Socket.IO Backend Skeleton
Target File(s): ConnectX/backend/package.json, ConnectX/backend/src/app.js, ConnectX/backend/.env
Action: Initialize Node project in backend/. Install express, socket.io, mongoose, cors, dotenv, and bcrypt. Scaffold src/app.js attaching an HTTP server with Socket.IO instance and MongoDB connection logic.
Scaffold React Frontend Skeleton
Target File(s): ConnectX/frontend/package.json, ConnectX/frontend/src/App.jsx, ConnectX/frontend/src/environment.js
Action: Initialize React application using Vite or CRA under frontend/. Install react-router-dom, socket.io-client, axios, and lucide-react. Create dynamic backend URL configuration loader in environment.js.
Phase 0 Verification
Both backend HTTP server (port 8000) and frontend development server (port 3000) boot cleanly without errors, MongoDB establishes a test connection, and Socket.IO handshake completes across local origins.


Phase 1: Authentication & Meeting Dashboard
Build user identity infrastructure, MongoDB schemas, secure authentication routes, and meeting management dashboard UI.

Implement Mongoose Models
Target File(s): ConnectX/backend/src/models/user.model.js, ConnectX/backend/src/models/meeting.model.js
Action: Define User schema (name, username, password hash, token) and Meeting schema (meetingCode, hostUser, participants, startTime, endTime).
Build Auth REST Controllers & Endpoints
Target File(s): ConnectX/backend/src/controllers/user.controller.js, ConnectX/backend/src/routes/users.routes.js
Action: Create REST controllers for register, login, meeting history fetching, and token verification. Wire routes to Express application.
Build Frontend Auth & Dashboard Pages
Target File(s): ConnectX/frontend/src/contexts/AuthContext.jsx, ConnectX/frontend/src/pages/Landing.jsx, ConnectX/frontend/src/pages/Authentication.jsx, ConnectX/frontend/src/pages/Home.jsx
Action: Wrap app with AuthContext for session management. Implement Landing page, Login/Signup modal forms, and /home dashboard with room code generator and past meeting history list.


ConnectX/
├── backend/src/
│   ├── controllers/        # user.controller.js & socketManager.js
│   ├── models/             # user.model.js & meeting.model.js
│   └── routes/             # users.routes.js
└── frontend/src/
    ├── components/         # VideoGrid, ControlBar, ChatPanel, WaitingRoom
    ├── contexts/           # AuthContext.jsx
    ├── hooks/              # useMeetingRecorder.js
    └── pages/              # Landing.jsx, Authentication.jsx, Home.jsx, VideoMeet.jsx
Phase 1 Verification
User can register a new account, log in, persist auth token in localStorage, view past meeting logs, and generate a meeting code on the dashboard that redirects to /:meetingCode.


Phase 2: Core WebRTC Video Conferencing & Live Chat
Implement peer-to-peer WebRTC signaling and construct modularized meeting UI components cleanly from day one.

Implement Socket.IO Signaling Server
Target File(s): ConnectX/backend/src/controllers/socketManager.js
Action: Build socket manager handling join-call, signal (SDP offer/answer and ICE candidates), chat-message, and disconnect lifecycle events across room channels.
Build Core Signaling Page
Target File(s): ConnectX/frontend/src/pages/VideoMeet.jsx
Action: Implement WebRTC connection orchestrator in VideoMeet.jsx managing local media streams (camera/mic/screen), RTCPeerConnection mapping for remote peers, and socket signaling coordination.
Build Modular Meeting UI Components
Target File(s): ConnectX/frontend/src/components/VideoGrid.jsx, ConnectX/frontend/src/components/ControlBar.jsx, ConnectX/frontend/src/components/ChatPanel.jsx
Action: Build VideoGrid.jsx to render dynamic adaptive video streams, ControlBar.jsx for audio/video/screen toggles and disconnect buttons, and ChatPanel.jsx for real-time text message exchanges.
Screen Sharing Integration
Target File(s): ConnectX/frontend/src/pages/VideoMeet.jsx, ConnectX/frontend/src/components/ControlBar.jsx
Action: Bind navigator.mediaDevices.getDisplayMedia() to screen share toggle in ControlBar.jsx and seamlessly swap video track senders across active peer connections.
Phase 2 Verification
Two distinct browser instances entering the same meeting code establish bidirectional WebRTC audio/video streams, exchange live text messages, and successfully toggle screen sharing without connection drops.


Phase 3: Waiting Room & Host Controls
Provide client-side session recording capabilities using standard browser APIs without external infrastructure costs.

Track Host Identity & Lobby Queue
Target File(s): ConnectX/backend/src/controllers/socketManager.js
Action: Assign room creator socket as hostSocketId in backend memory map. Route subsequent participant join requests into a pending lobby queue array instead of emitting immediate peer connection offers.
Add Host Lobby Socket Events
Target File(s): ConnectX/backend/src/controllers/socketManager.js, ConnectX/frontend/src/pages/VideoMeet.jsx
Action: Implement Socket.IO events: join-request, user-waiting, admit-user, reject-user, and user-admitted.
Build Waiting Room UI & Moderation Tools
Target File(s): ConnectX/frontend/src/components/WaitingRoom.jsx, ConnectX/frontend/src/components/ControlBar.jsx
Action: Create guest lobby overlay component (WaitingRoom.jsx) displaying entry authorization state. Build host admittance banner and wire server-side socket handlers for force-mute and kick-participant.
Phase 3 Verification
Guest users attempting to join are held in the waiting lobby until the meeting host approves their request. Host kick actions instantly disconnect target clients and redirect them to the home dashboard.


Phase 4: In-Browser Meeting Recording & UI/Reliability Polish
Add client-side recording capabilities, active speaker visual cues, participant management drawer, automatic ICE reconnection logic, and mobile responsiveness.

Add In-Browser MediaRecorder Hook
Target File(s): ConnectX/frontend/src/hooks/useMeetingRecorder.js, ConnectX/frontend/src/components/ControlBar.jsx
Action: Construct custom React hook using native MediaRecorder API to mix audio/video streams into a WebM blob, triggering an automatic browser download upon stopping.
Active Speaker Highlighting & Participant Drawer
Target File(s): ConnectX/frontend/src/components/VideoGrid.jsx, ConnectX/frontend/src/components/ParticipantDrawer.jsx
Action: Implement Web Audio API AudioContext volume metrics to apply active speaker visual borders in VideoGrid.jsx. Build sliding participant drawer showing live user media states.
ICE Restart & Mobile Layout Polish
Target File(s): ConnectX/frontend/src/pages/VideoMeet.jsx, ConnectX/frontend/src/styles/videoComponent.module.css
Action: Bind restartIce() renegotiation handlers to handle network drops gracefully. Refine CSS grid breakpoints to ensure fluid responsiveness on mobile viewports down to 375px.
Mobile Responsive Polish
Target File(s): frontend/src/styles/videoComponent.module.css
Action: Apply modern CSS Container Queries and Flexbox/Grid breakpoints to allow control bars, sidebars, and video grids to adapt cleanly to viewports as small as 375px width.
Phase 4 Verification
Recording session exports a playable WebM file locally, active speaker gets highlighted with visual borders during speech, and transient network drops trigger automatic ICE connection restarts without crashing the meeting.


Phase 5: Security Audit & Production Deployment
Harden build outputs, complete audit requirements, and deploy to production-grade cloud environments.

Security & Environment Audit
Target File(s): ConnectX/backend/.env, ConnectX/frontend/.env
Action: Audit frontend bundle to ensure zero secret key leaks. Secure CORS policy, rate limiting, and environment variable configuration across backend and client apps.
Deploy Backend & Database to Cloud
Target File(s): ConnectX/backend/src/app.js
Action: Deploy MongoDB Atlas instance and wire backend to platform hosts (e.g., Render, Railway). Enforce HTTPS/WSS protocols for WebRTC browser security compliance.
Deploy Frontend to Edge Host
Target File(s): ConnectX/frontend/src/environment.js
Action: Inject production backend HTTPS/WSS URL into production build configuration and deploy static bundle to Vercel/Netlify.
Phase 5 Verification
Two physical devices on separate external networks connect via the deployed HTTPS URL, performing end-to-end user authentication, lobby admittance, WebRTC video/audio streaming, live chat, and session termination seamlessly.
