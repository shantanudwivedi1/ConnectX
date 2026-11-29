6. AI Agent Development Rules (RULES.md / CLAUDE.md)
This rulebook must be followed by AI coding agents and automated contributors developing the greenfield ConnectX repository:
1. Separation of Concerns
Signaling vs. REST: Keep WebRTC signaling, room socket subscription, and real-time event handlers strictly inside backend/src/controllers/socketManager.js.
Database Operations: Keep REST authentication, user management, and meeting history operations strictly inside backend/src/controllers/user.controller.js and their respective Mongoose models (user.model.js, meeting.model.js).
UI vs. State: Do not inline direct database network requests within UI presentation elements; route all authentication and user state operations through frontend/src/contexts/AuthContext.jsx.
2. Environment Configuration & Constants
Backend Config: Always store sensitive credentials, MongoDB connection URIs (MONGO_URL), JWT secrets, and server target ports inside root .env files. Do not hardcode secret keys in source files.
Frontend Config: Maintain backend base URLs and Socket server addresses centrally within frontend/src/environment.js. Always import this configuration instead of declaring static URL strings inside page components.
3. Component Modularity & Safety
Incremental Refactoring: When refactoring complex monolithic views such as VideoMeet.jsx, break them down into modular sub-components (e.g., VideoGrid, ControlBar, ChatSidebar).
Preserve State Lifecycle: Never alter the main WebRTC state bindings (peerConnections, localStream) or Socket lifecycle hooks during UI component extraction to avoid dropped calls or media desynchronization.
4. Safe Real-Time Iteration Protocols
Strict Event Parity: Client-side event emitters in VideoMeet.jsx and server-side listeners in socketManager.js must remain synchronized. Modifying an event name in one layer requires updating the corresponding layer.
Git Commit Requirement: Agents must commit all stable changes to source control prior to altering WebRTC connection logic, ICE candidate exchange routines, or socket event signatures.
