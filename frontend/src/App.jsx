import { Routes, Route, Link, useParams } from "react-router-dom";
import { AuthProvider } from "./contexts/AuthContext.jsx";
import Landing from "./pages/Landing.jsx";
import Authentication from "./pages/Authentication.jsx";
import Home from "./pages/Home.jsx";

// Temporary stand-in for VideoMeet.jsx, which is built in Phase 2.
function MeetingPlaceholder() {
  const { meetingCode } = useParams();
  return (
    <div className="page-center">
      <div className="card">
        <h2>Meeting {meetingCode}</h2>
        <p className="muted">The video call screen is coming in Phase 2.</p>
        <Link to="/" className="btn btn-secondary">
          Back
        </Link>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/auth" element={<Authentication />} />
        <Route path="/home" element={<Home />} />
        <Route path="/:meetingCode" element={<MeetingPlaceholder />} />
      </Routes>
    </AuthProvider>
  );
}
