// Central source for backend URLs. Import from here; never hardcode URLs in components.
const DEFAULT_DEV_BACKEND = "http://localhost:8000";

const backendUrl = (import.meta.env.VITE_BACKEND_URL || DEFAULT_DEV_BACKEND).replace(/\/+$/, "");

const environment = {
  isProduction: import.meta.env.PROD,
  backendUrl,
  apiBaseUrl: `${backendUrl}/api/v1`,
  socketUrl: backendUrl,
};

export default environment;
