import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ShieldCheck, LogIn } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
export default function Login() {
  const { user, login } = useAuth(); const navigate = useNavigate();
  const [email,setEmail]=useState(""); const [password,setPassword]=useState("");
  const [error,setError]=useState(""); const [busy,setBusy]=useState(false);
  if (user) return <Navigate to="/" replace />;
  async function submit(e) { e.preventDefault(); setError(""); setBusy(true);
    try { await login(email,password); navigate("/",{replace:true}); }
    catch(err) { setError(err.message); } finally { setBusy(false); }
  }
  return <div className="login-shell"><form className="login-card" onSubmit={submit}>
    <div className="brand-mark login-mark"><ShieldCheck size={25}/></div>
    <div className="eyebrow">HEALTRACK ADMIN ACCESS</div><h1>Self-Healing Portal</h1>
    <p>Sign in with your existing HealTrack administrator account.</p>
    <label>Email address</label><input type="email" value={email} onChange={e=>setEmail(e.target.value)} required autoComplete="username" placeholder="admin@example.com"/>
    <label>Password</label><input type="password" value={password} onChange={e=>setPassword(e.target.value)} required autoComplete="current-password" placeholder="Enter admin password"/>
    {error && <div className="login-error">{error}</div>}
    <button className="button button-primary login-submit" disabled={busy}>{busy?"Signing in…":<><LogIn size={16}/> Sign in</>}</button>
    <small>Customer accounts cannot access this portal. Admin role is verified by the backend.</small>
  </form></div>;
}
