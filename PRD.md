ConnectX — Project Documentation & PRD
1. Project Overview
Project Name
ConnectX (ConnectX)
Summary
A brand-new, built-from-scratch full-stack real-time video conferencing web application enabling users to host and join video meetings, share screens, exchange live in-meeting chat messages, and track past meeting history seamlessly through modern web browsers. Designed as a greenfield architecture inspired by standard WebRTC video conferencing patterns.
Target Audience
Students, remote teams, educators, and individuals seeking lightweight, browser-based peer-to-peer video communications without needing external desktop app installations.
Architecture Style
Decoupled client-server architecture featuring a React Single Page Application (SPA) frontend and a Node.js/Express REST API paired with a Socket.IO signaling backend.

+-----------------------------------------------------------------------+

|                             CLIENT SPA                                |
|---|
|   WebRTC API (Media)        |  Socket.IO Client (Signaling)           |
+-----------------------------------++----------------------------------+
                                    ||
                HTTP REST Requests  ||  WebSocket Events (Socket.IO)
               (Auth / History API) ||  (WebRTC Signaling / Chat)
                                    ||
+-----------------------------------v-----------------------------------+
|                           BACKEND SERVER                              |
|   Node.js / Express.js       |  Socket.IO Signaling Manager           |
|   REST Controllers           |  Session & Route Guards                |
+-----------------------------------++----------------------------------+
                                    ||
                                    || Mongoose ODM
                                    v
+-----------------------------------------------------------------------+
|                              DATABASE                                 |
|   MongoDB (Users & Meeting History Records)                          |
+-----------------------------------------------------------------------+


2. Tech Stack
Frontend Architecture
Core Framework: React (Create React App)
Routing: React Router DOM
State Management: React Context API (AuthContext.jsx)
Styling: CSS Modules (videoComponent.module.css), standard CSS
Media & Real-time: Native WebRTC API, Socket.IO Client
Backend Architecture
Runtime: Node.js
Framework: Express.js (backend/src/app.js)
Real-time Server: Socket.IO Server (socketManager.js)
HTTP Middleware: CORS, Body Parser, Express JSON
Database & Security
Database: MongoDB
ORM/ODM: Mongoose ODM (user.model.js, meeting.model.js)
Authentication: Token-based authentication with protected HOC wrappers (withAuth.jsx)


3. Core Features
1. Landing & Guest Access
File Reference: landing.jsx
Capabilities: Serves as the public entry point. Provides immediate actions to register a new account, log in, or bypass authentication to join an ongoing meeting instantly as a guest.
2. User Authentication
File References: authentication.jsx, AuthContext.jsx, user.controller.js
Capabilities: Handles user registration and login workflows. Generates secure tokens, syncs global authentication state across the frontend via Context API, and enforces protected routes.
3. Meeting Dashboard
File Reference: home.jsx
Capabilities: Authenticated central hub where users can generate unique room codes, join existing meetings, or quickly jump to their account history.
4. Real-Time Video Conferencing
File References: VideoMeet.jsx, socketManager.js
Capabilities:
Peer-to-Peer Streaming: High-quality audio and video transfer via WebRTC peer connections.
Signaling Server: Socket.IO handles room allocation, peer discovery, SDP offer/answer exchanges, and ICE candidate distribution.
In-Call Controls: Real-time toggles for microphone mute/unmute, camera video start/stop, display screen sharing, and graceful call termination.
In-Meeting Chat: Dedicated sidebar for real-time text messaging between active call participants.
5. Meeting History
File References: history.jsx, meeting.model.js
Capabilities: Logs meeting history records per user account, allowing authenticated users to view previous meeting codes, timestamps, and access logs.


4. Repository & Folder Structure
Relative Path
Module / Target
Description
ConnectX/README.md
 Documentation
Root project documentation and setup overview
ConnectX/backend/package.json
 Configuration
Backend dependencies, scripts, and package metadata
ConnectX/backend/src/app.js
 Server Core
Express app initialization, CORS setup, and HTTP/Socket.IO server startup
ConnectX/backend/src/controllers/socketManager.js
 Signaling Controller
Socket.IO event listeners for room connection, SDP exchange, ICE routing, and chat
ConnectX/backend/src/controllers/user.controller.js
 REST Controller
Business logic for authentication, account creation, and user meeting history
ConnectX/backend/src/models/user.model.js
 Database Schema
Mongoose schema defining user profiles and credentials
ConnectX/backend/src/models/meeting.model.js
 Database Schema
Mongoose schema tracking user meeting history logs
ConnectX/backend/src/routes/users.routes.js
 REST Router
API route definitions mapping user authentication and history endpoints
ConnectX/frontend/package.json
 Configuration
Frontend React scripts and client-side dependencies
ConnectX/frontend/public/
 Static Assets
HTML entry point (index.html), PWA manifest, favicons, and UI imagery
ConnectX/frontend/src/App.js
 Client Entry
Top-level React component defining route paths and application wrapper
ConnectX/frontend/src/App.css
 Styling
Global application styles and base CSS resets
ConnectX/frontend/src/environment.js
 Configuration
Environment-specific URL endpoints for API and WebSocket connections
ConnectX/frontend/src/contexts/AuthContext.jsx
 State Management
React Context for global auth state, user login sessions, and API tokens
ConnectX/frontend/src/utils/withAuth.jsx
 Security / Utility
Higher-Order Component (HOC) securing private client-side routes
ConnectX/frontend/src/pages/landing.jsx
 View Component
Public landing page offering quick action buttons for login/signup/guest entry
ConnectX/frontend/src/pages/authentication.jsx
 View Component
Authentication page rendering login and registration forms
ConnectX/frontend/src/pages/home.jsx
 View Component
User home dashboard for creating/joining meetings and navigating to history
ConnectX/frontend/src/pages/VideoMeet.jsx
 View Component
Core video call view managing WebRTC peer instances, media tracks, and chat
ConnectX/frontend/src/pages/history.jsx
 View Component
User dashboard page rendering prior meeting logs
ConnectX/frontend/src/styles/videoComponent.module.css
 Styling
Scoped CSS module rules for the video grid, control dock, and chat panel



5. User Flow
+-----------------------------------------------------------------------------------+
|                                  1. ENTRY                                         |
|                       User navigates to '/' (landing.jsx)                         |
|           +-------------------------+-------------------------+                   |
|           |                         |                         |                   |
|           v                         v                         v                   |
|   Register New Account         Login to Account            Join as Guest          |
+-----------+-------------------------+-------------------------+-------------------+
            |                         |                         |
            +------------+------------+                         |
                         |                                      |
                         v                                      |
+---------------------------------------------------+           |
|                 2. AUTHENTICATION                 |           |
|         User accesses '/auth' (authentication.jsx)|           |
|        Credentials validated via user.controller  |           |
|       Tokens/session saved in AuthContext.jsx     |           |
+------------------------+--------------------------+           |
                         |                                      |
                         v                                      |
+---------------------------------------------------+           |
|                3. ROOM DASHBOARD                  |           |
|         User accesses '/home' (home.jsx)          |           |
|  - Enter existing meeting code                    |           |
|  - Generate new meeting code                      |           |
|  - Saves session log to history.jsx               |           |
+------------------------+--------------------------+           |
                         |                                      |
                         +------------------+-------------------+
                                            |
                                            v
+-----------------------------------------------------------------------------------+
|                            4. IN-MEETING EXPERIENCE                               |
|                     Redirects to '/:url' (VideoMeet.jsx)                          |
|                                                                                   |
|  - Prompts browser for Camera & Microphone permissions                            |
|  - Connects to backend Socket.IO instance (socketManager.js)                      |
|  - Discovers peers and exchanges SDP Offers/Answers & ICE Candidates              |
|  - Streams peer video/audio and provides media control buttons                    |
|  - Enables real-time text chat via Socket.IO data broadcasts                      |
+-----------------------------------------------------------------------------------+