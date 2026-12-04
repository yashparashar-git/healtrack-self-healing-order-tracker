import { useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { useAuth } from "../auth/AuthContext.jsx";

const linkClass = ({ isActive }) => `nav__link${isActive ? " nav__link--active" : ""}`;

export default function Navbar({ theme = "light", onToggleTheme }) {
  const [open, setOpen] = useState(false);
  const { user, isAuthenticated, logout } = useAuth();
  const close = () => setOpen(false);
  return <header className="nav">
    <div className="container nav__inner">
      <Link className="nav__brand" to="/" onClick={close} aria-label="HealTrack home">
        <span className="nav__mark"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 12h4l2-6 4 12 2-6h6" /></svg></span>
        <span className="nav__text">HealTrack<span className="nav__sub">Order & delivery tracking</span></span>
      </Link>
      <button type="button" className="nav__toggle" aria-label="Toggle menu" aria-expanded={open} onClick={() => setOpen(!open)}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">{open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}</svg></button>
      <div className={`nav__panel${open ? " is-open" : ""}`}>
        <nav className="nav__menu" aria-label="Main navigation">
          <a className="nav__link" href="/#features" onClick={close}>Features</a>
          <NavLink className={linkClass} to="/order" onClick={close}>Book delivery</NavLink>
          <NavLink className={linkClass} to="/track" onClick={close}>Track order</NavLink>
          <NavLink className={linkClass} to="/console" onClick={close}>Delivery console</NavLink>
          <a className="nav__link" href="/#contact" onClick={close}>Contact</a>
        </nav>
        <div className="nav__actions">
          <button type="button" className="theme-toggle" onClick={onToggleTheme} aria-label={`Switch to ${theme === "light" ? "dark" : "light"} theme`} title={`Switch to ${theme === "light" ? "dark" : "light"} theme`}><span>{theme === "light" ? "☾" : "☀"}</span><small>{theme === "light" ? "Dark" : "Light"}</small></button>
          {isAuthenticated ? <><Link className="btn btn--ghost btn--sm" to={user?.role === "admin" ? "/console" : "/app"} onClick={close}>Workspace</Link><button className="btn btn--primary btn--sm" onClick={() => { logout(); close(); }}>Sign out</button></> : <><Link className="btn btn--ghost btn--sm" to="/login" onClick={close}>Sign in</Link><Link className="btn btn--primary btn--sm" to="/register" onClick={close}>Get started <span aria-hidden="true">↗</span></Link></>}
        </div>
      </div>
    </div>
  </header>;
}
