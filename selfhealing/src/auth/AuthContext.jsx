import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { api, clearToken, getToken, setToken } from "../lib/api";

const AuthContext = createContext(null);
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(getToken()));
  useEffect(() => {
    const onUnauthorized = () => setUser(null);
    window.addEventListener("healtrack:unauthorized", onUnauthorized);
    if (!getToken()) { setLoading(false); return () => window.removeEventListener("healtrack:unauthorized", onUnauthorized); }
    api("/auth/me").then(result => {
      if (result.user?.role !== "admin") throw new Error("Admin access required");
      setUser(result.user);
    }).catch(() => { clearToken(); setUser(null); }).finally(() => setLoading(false));
    return () => window.removeEventListener("healtrack:unauthorized", onUnauthorized);
  }, []);
  const value = useMemo(() => ({
    user, loading,
    async login(email, password) {
      const result = await api("/auth/login", { method: "POST", body: { email, password } });
      if (result.user?.role !== "admin") throw new Error("This portal is restricted to admin accounts.");
      setToken(result.token); setUser(result.user); return result.user;
    },
    logout() { clearToken(); setUser(null); }
  }), [user, loading]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth() { return useContext(AuthContext); }
