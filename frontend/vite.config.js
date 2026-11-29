import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// Production builds must know the deployed backend URL, and it must be https
// (browsers block camera/mic and mixed content otherwise). localhost is allowed
// so the production bundle can still be tested locally.
const checkBackendUrl = (mode) => {
  if (mode !== "production") return;
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const url = env.VITE_BACKEND_URL;
  if (!url) {
    throw new Error("VITE_BACKEND_URL is not set. Set it to your deployed backend URL (e.g. https://connectx-api.onrender.com).");
  }
  const { protocol, hostname } = new URL(url);
  const local = hostname === "localhost" || hostname === "127.0.0.1";
  if (protocol !== "https:" && !local) {
    throw new Error(`VITE_BACKEND_URL must use https in production (got ${url}).`);
  }
};

export default defineConfig(({ mode }) => {
  checkBackendUrl(mode);
  return {
    plugins: [react()],
    server: {
      port: 3000,
      strictPort: true,
    },
    build: {
      sourcemap: false,
    },
  };
});
