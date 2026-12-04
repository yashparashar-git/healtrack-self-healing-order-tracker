import { NavLink, Outlet } from "react-router-dom";
import { Activity, AlertTriangle, BrainCircuit, ChartNoAxesCombined, ChevronDown, CircleHelp, FlaskConical, History, LayoutDashboard, ShieldCheck, Wrench, Menu, LogOut } from "lucide-react";
import { useState } from "react";
import { useAuth } from "../auth/AuthContext";
const nav = [
  {to:"/",label:"Overview",icon:LayoutDashboard,end:true},{to:"/health",label:"Live System Health",icon:Activity},
  {to:"/reliability",label:"Reliability Dashboard",icon:ChartNoAxesCombined},{to:"/chaos-lab",label:"Chaos Lab",icon:FlaskConical},
  {to:"/incidents",label:"Incident Management",icon:AlertTriangle},{to:"/diagnosis",label:"AI Diagnosis",icon:BrainCircuit},
  {to:"/recovery",label:"Manual Recovery",icon:Wrench},{to:"/history",label:"Recovery History",icon:History}
];
export default function Layout() {
  const [mobileOpen,setMobileOpen]=useState(false); const {user,logout}=useAuth();
  return <div className="app-shell">
    <aside className={`sidebar ${mobileOpen?"sidebar-open":""}`}>
      <div className="brand"><div className="brand-mark"><ShieldCheck size={22}/></div><div><strong>HealTrack</strong><span>SELF-HEALING PLATFORM</span></div></div>
      <div className="nav-caption">WORKSPACE</div><nav>{nav.map(({to,label,icon:Icon,end})=><NavLink key={to} to={to} end={end} onClick={()=>setMobileOpen(false)} className={({isActive})=>`nav-link ${isActive?"active":""}`}><Icon size={18}/><span>{label}</span></NavLink>)}</nav>
      <div className="sidebar-bottom"><div className="environment"><span className="status-dot green"/> Backend-connected workspace</div><div className="sidebar-help"><CircleHelp size={16}/> Live data from HealTrack API</div></div>
    </aside>
    <main className="main-area"><header className="topbar">
      <button className="mobile-menu" onClick={()=>setMobileOpen(!mobileOpen)} aria-label="Toggle menu"><Menu size={20}/></button>
      <div className="breadcrumb">HealTrack <span>/</span> Self-Healing Portal</div>
      <div className="topbar-right"><div className="demo-pill"><span className="status-dot green"/> Admin session</div><div className="avatar">{(user?.name||"A").charAt(0).toUpperCase()}</div><div className="admin-label">{user?.name||"Admin"}</div><button className="icon-button" title="Sign out" onClick={logout}><LogOut size={16}/></button></div>
    </header><div className="page-wrap"><Outlet/></div><footer className="footer">HealTrack Self-Healing Portal <span>Connected to existing HealTrack backend</span></footer></main>
  </div>;
}
