import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import axios from "axios";
import environment from "../environment.js";

const TOKEN_KEY = "connectx_token";

const readToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};

const writeToken = (token) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable (private mode) — session just won't persist */
  }
};

const client = axios.create({ baseURL: `${environment.apiBaseUrl}/users` });

client.interceptors.request.use((config) => {
  const token = readToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Turn axios errors into a plain Error with the server's message.
const toError = (err) => {
  const message =
    err?.response?.data?.message ||
    (err?.request && !err?.response ? "Cannot reach the server. Is the backend running?" : null) ||
    err?.message ||
    "Something went wrong";
  const e = new Error(message);
  e.status = err?.response?.status;
  return e;
};

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // True until the stored token (if any) has been checked against the server.
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    writeToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const token = readToken();
    if (!token) {
      setLoading(false);
      return;
    }
    client
      .get("/verify")
      .then(({ data }) => {
        if (!cancelled) setUser(data.user);
      })
      .catch((err) => {
        // Only drop the token if the server rejected it, not on a network blip.
        if (!cancelled && err?.response?.status === 401) clearSession();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clearSession]);

  const register = useCallback(async ({ name, email, password, confirmPassword }) => {
    try {
      const { data } = await client.post("/register", { name, email, password, confirmPassword });
      return data;
    } catch (err) {
      throw toError(err);
    }
  }, []);

  const login = useCallback(async ({ email, password }) => {
    try {
      const { data } = await client.post("/login", { email, password });
      writeToken(data.token);
      setUser(data.user);
      return data.user;
    } catch (err) {
      throw toError(err);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await client.post("/logout");
    } catch {
      /* clear locally even if the server call fails */
    } finally {
      clearSession();
    }
  }, [clearSession]);

  // Wraps authenticated calls: a 401 means the session is gone.
  const authed = useCallback(
    async (fn) => {
      try {
        return await fn();
      } catch (err) {
        if (err?.response?.status === 401) clearSession();
        throw toError(err);
      }
    },
    [clearSession]
  );

  const getHistory = useCallback(
    () => authed(async () => (await client.get("/history")).data.meetings),
    [authed]
  );

  const addToHistory = useCallback(
    (meetingCode) => authed(async () => (await client.post("/history", { meetingCode })).data.meeting),
    [authed]
  );

  // Current session token, for the Socket.IO handshake in VideoMeet.
  const getToken = useCallback(() => readToken(), []);

  const value = useMemo(
    () => ({
      user,
      loading,
      isAuthenticated: Boolean(user),
      register,
      login,
      logout,
      getHistory,
      addToHistory,
      getToken,
    }),
    [user, loading, register, login, logout, getHistory, addToHistory, getToken]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components -- hook lives beside its provider
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
