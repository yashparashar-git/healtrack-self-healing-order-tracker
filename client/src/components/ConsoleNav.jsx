import { Link, NavLink } from "react-router-dom";
import { useAuth } from "../auth/useAuth.js";

export default function ConsoleNav({ apiState = "checking", apiLabel = "Checking API", theme = "light", onToggleTheme }) {
  const { logout } = useAuth();
  return <aside className="app-sidebar" aria-label="Delivery console navigation">
    <Link className="sidebar-brand" to="/" aria-label="HealTrack home"><span className="sidebar-brand__mark">H</span><span><b>HealTrack</b><small>DELIVERY WORKSPACE</small></span></Link>
    <div className="sidebar-section-label">CUSTOMER OPERATIONS</div>
    <nav className="sidebar-nav" aria-label="Delivery navigation">
      <NavLink to="/console" end className={({ isActive }) => `sidebar-link${isActive ? " is-active" : ""}`}><span className="sidebar-link__icon">◫</span><span>Delivery console</span></NavLink>
      <NavLink to="/order" className={({ isActive }) => `sidebar-link${isActive ? " is-active" : ""}`}><span className="sidebar-link__icon">＋</span><span>Create delivery</span></NavLink>
      <NavLink to="/track" className={({ isActive }) => `sidebar-link${isActive ? " is-active" : ""}`}><span className="sidebar-link__icon">⌖</span><span>Track order</span></NavLink>
      <a href="/#contact" className="sidebar-link"><span className="sidebar-link__icon">✉</span><span>Contact support</span></a>
    </nav>
    <div className="sidebar-section-label">SYSTEM RELIABILITY</div>
    <nav className="sidebar-nav" aria-label="Reliability navigation">
      <NavLink to="/healing" className={({ isActive }) => `sidebar-link${isActive ? " is-active" : ""}`}><span className="sidebar-link__icon">⌁</span><span>Self-Healing dashboard</span></NavLink>
      <NavLink to="/chaos" className={({ isActive }) => `sidebar-link${isActive ? " is-active" : ""}`}><span className="sidebar-link__icon">⚡</span><span>Chaos Lab</span></NavLink>
    </nav>
    <div className="sidebar-bottom">
      <div className="sidebar-status"><span className={`status-dot status-dot--${apiState}`} /><span><b>Backend connection</b><small>{apiLabel}</small></span></div>
      <button type="button" className="sidebar-theme" onClick={onToggleTheme}>{theme === "light" ? "☾  Switch to dark theme" : "☀  Switch to light theme"}</button>
      <Link className="sidebar-home" to="/">← Back to website</Link>
      <button type="button" className="sidebar-theme" onClick={logout}>Sign out</button>
      <small className="sidebar-version">HealTrack · Delivery operations</small>
    </div>
  </aside>;
}
