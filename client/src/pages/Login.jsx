import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/useAuth.js";

export default function Login() {
  const { login } = useAuth(); const navigate = useNavigate(); const location = useLocation();
  const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError("");
    try { const user = await login(email.trim(), password); const target = location.state?.from?.pathname; navigate(target || (user?.role === "admin" ? "/console" : "/app"), { replace: true }); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  return <main className="auth-page"><section className="auth-art"><Link to="/" className="auth-brand"><span className="nav__mark">H</span> HealTrack</Link><div><span className="eyebrow">ORDER INTELLIGENCE PLATFORM</span><h1>Every delivery.<br/>In better shape.</h1><p>One workspace for reliable order operations and proactive system health.</p><div className="auth-art-stats"><span><b>01</b> Live delivery operations</span><span><b>02</b> Self-healing intelligence</span></div></div><small>HEALTRACK · RELIABLE BY DESIGN</small></section>
    <section className="auth-panel"><div className="auth-card"><span className="eyebrow">WELCOME BACK</span><h2>Sign in to HealTrack</h2><p>Use your customer or administrator account to continue.</p>{error && <div className="auth-alert">{error}</div>}<form onSubmit={submit}><label className="auth-field">Email address<input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" required/></label><label className="auth-field">Password<input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Enter your password" autoComplete="current-password" required/></label><button className="btn btn--primary btn--block" disabled={busy}>{busy ? "Signing in…" : "Sign in →"}</button></form><div className="auth-divider"><span>NEW TO HEALTRACK?</span></div><Link className="btn btn--ghost btn--block" to="/register">Create a customer account</Link><Link className="auth-back" to="/">← Back to website</Link></div></section></main>;
}
