import React, { createContext, useContext, useState, useEffect, ReactNode } from "react";
import axios from "axios";

export interface UserProfile {
  id: string;
  email: string;
  username: string;
  role?: string;
  diet?: string;
  allergens?: string[];
  budget?: number;
  city?: string;
  profile?: any;
  addresses?: any[];
}

interface AuthContextType {
  user: UserProfile | null;
  token: string | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, username: string, password: string) => Promise<void>;
  logout: () => void;
  updateProfile: (profile: Partial<UserProfile>) => Promise<void>;
  setToken: (token: string | null) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [token, setTokenState] = useState<string | null>(localStorage.getItem("token"));

  useEffect(() => {
    if (token) {
      axios.defaults.headers.common["Authorization"] = `Bearer ${token}`;
      fetchProfile();
    }
  }, [token]);

  async function fetchProfile() {
    try {
      const res = await axios.get(`${API_URL}/api/auth/me`);
      setUser(res.data.user);
    } catch {
      setTokenState(null);
      setUser(null);
      localStorage.removeItem("token");
    }
  }

  async function login(email: string, password: string) {
    const res = await axios.post(`${API_URL}/api/auth/login`, { email, password });
    setToken(res.data.token);
    setUser(res.data.user);
  }

  async function register(email: string, username: string, password: string) {
    const res = await axios.post(`${API_URL}/api/auth/register`, { email, username, password });
    setToken(res.data.token);
    setUser(res.data.user);
  }

  function setToken(newToken: string | null) {
    setTokenState(newToken);
    if (newToken) {
      localStorage.setItem("token", newToken);
      axios.defaults.headers.common["Authorization"] = `Bearer ${newToken}`;
      fetchProfile();
    } else {
      localStorage.removeItem("token");
      axios.defaults.headers.common["Authorization"] = "";
      setUser(null);
    }
  }

  function logout() {
    setTokenState(null);
    setUser(null);
    localStorage.removeItem("token");
    axios.defaults.headers.common["Authorization"] = "";
  }

  async function updateProfile(profile: Partial<UserProfile>) {
    const res = await axios.patch(`${API_URL}/api/users/profile`, profile);
    if (user) setUser({ ...user, profile: { ...user.profile, ...(res.data.profile || {}) } });
  }

  return (
    <AuthContext.Provider value={{ user, token, login, register, logout, updateProfile, setToken }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
