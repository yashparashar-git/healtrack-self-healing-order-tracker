import { useCallback, useEffect, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import { request, statusTone, timeAgo } from "../../lib/api.js";
import { useAuth } from "../../auth/useAuth.js";

const PANELS = [
  { key:"overview", label:"Overview", path:"/healing", endpoint:"/api/reliability/overview", description:"Reliability snapshot and service health" },
  { key:"tracking", label:"Tracking", path:"/healing/tracking", endpoint:"/api/reliability/tracking", description:"Tracking freshness and active simulations" },
  { key:"incidents", label:"Incidents", path:"/healing/incidents", endpoint:"/api/reliability/incidents", description:"Detected faults and incident lifecycle" },
  { key:"chaos", label:"Chaos Lab", path:"/chaos", endpoint:"/api/reliability/routing/chaos/config", description:"Controlled fault-injection configuration" },
];
function unwrap(data){return data?.data ?? data?.result ?? data;}
function pretty(value){return JSON.stringify(value,null,2);}
function metricEntries(value){
  if(!value || typeof value!=="object") return [];
  const candidates=value.metrics || value.overview || value.summary || value;
  return Object.entries(candidates).filter(([,v])=>["string","number","boolean"].includes(typeof v)).slice(0,12);
}

export default function HealingDashboard({ panel="overview" }) {
  const active = PANELS.find(p=>p.key===panel) || PANELS[0];
  const {user,logout}=useAuth();
  const [data,setData]=useState(null); const [loading,setLoading]=useState(true); const [error,setError]=useState(""); const [updated,setUpdated]=useState(null);
  const load=useCallback(async()=>{setError("");try{const result=await request(active.endpoint);setData(unwrap(result));setUpdated(new Date());}catch(err){setError(err.message);setData(null);}finally{setLoading(false);}},[active.endpoint]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(()=>{load();const timer=setInterval(load,15000);return()=>clearInterval(timer);},[load]);
  const metrics=metricEntries(data);
  const list=Array.isArray(data)?data:(data?.incidents || data?.orders || data?.items || data?.records || []);
  return <div className="heal-shell"><aside className="heal-sidebar"><Link to="/" className="sidebar-brand"><span className="sidebar-brand__mark">H</span><span><b>HealTrack</b><small>SELF-HEALING CENTER</small></span></Link><div className="heal-side-label">RELIABILITY</div><nav className="heal-nav">{PANELS.map(p=><NavLink key={p.key} to={p.path} end={p.key==="overview"} className={({isActive})=>`heal-nav-link${isActive?" active":""}`}><span>{({overview:"◫",tracking:"⌖",incidents:"⚑",chaos:"⌁"})[p.key]}</span>{p.label}</NavLink>)}<NavLink to="/healing/diagnosis" className={({isActive})=>`heal-nav-link${isActive?" active":""}`}><span>⌕</span>Diagnosis</NavLink><NavLink to="/healing/recovery" className={({isActive})=>`heal-nav-link${isActive?" active":""}`}><span>✓</span>Recovery</NavLink><NavLink to="/healing/reports" className={({isActive})=>`heal-nav-link${isActive?" active":""}`}><span>▤</span>Reports</NavLink></nav><div className="heal-side-bottom"><div className="heal-user"><b>{user?.name || "Administrator"}</b><small>{user?.role || "admin"}</small></div><Link to="/console" className="heal-back-link">← Delivery console</Link><button onClick={logout}>Sign out</button></div></aside>
  <main className="heal-main"><header className="heal-header"><div><span className="eyebrow">SYSTEM RELIABILITY / {active.label.toUpperCase()}</span><h1>{active.label}</h1><p>{active.description}</p></div><div className="heal-header-actions"><span className="heal-updated">{updated?`Updated ${updated.toLocaleTimeString()}`:"Waiting for API"}</span><button className="btn btn--ghost btn--sm" onClick={()=>{setLoading(true);load();}}>↻ Refresh</button></div></header>
    {error&&<div className="heal-alert"><b>Could not load this panel</b><span>{error}</span><small>Confirm the backend is running and the matching reliability route is mounted.</small></div>}
    {loading&&!data?<div className="heal-loading">Loading reliability data…</div>:<>
      {active.key==="overview"&&<div className="heal-intro"><div><span className="heal-pulse"/> LIVE RELIABILITY VIEW<h2>Know about delivery failures before they become customer problems.</h2><p>This dashboard reads the reliability APIs. Diagnosis and recovery execution are intentionally separated: the administrator reviews recommendations and performs approved recovery manually.</p></div><div className="heal-intro-mark">⌁</div></div>}
      {metrics.length>0&&<div className="heal-metrics">{metrics.map(([key,value])=><article className="heal-metric" key={key}><small>{key.replace(/([A-Z])/g," $1").replace(/[_-]/g," ").toUpperCase()}</small><strong>{typeof value==="boolean"?(value?"Yes":"No"):String(value)}</strong><span>Backend reported value</span></article>)}</div>}
      {(active.key==="incidents"||active.key==="tracking")&&list.length>0&&<div className="heal-table-wrap"><div className="heal-table-head"><div><h2>{active.key==="incidents"?"Recent incidents":"Tracking records"}</h2><p>{list.length} records returned by the backend</p></div></div><div className="heal-records">{list.map((item,index)=><article className="heal-record" key={item._id||item.id||index}><div><b>{item.title||item.type||item.orderNumber||item.incidentType||`Record ${index+1}`}</b><small>{item.message||item.description||item.orderId||item.service||"Backend record"}</small></div><span className={`heal-status ${statusTone(item.status||item.state)}`}>{item.status||item.state||"Reported"}</span><small>{timeAgo(item.detectedAt||item.createdAt||item.updatedAt)}</small></article>)}</div></div>}
      {active.key==="chaos"&&<div className="heal-note"><b>Controlled testing only</b><p>This panel currently reads the backend routing-chaos configuration. Failure injection controls will be enabled only after matching server-side controls and their authorization contract are verified. Recovery is never executed automatically.</p></div>}
      {!metrics.length&&!list.length&&<div className="heal-empty"><span>◎</span><h2>{active.key==="incidents"?"No incident records returned":"No structured records returned"}</h2><p>The API responded, but its payload did not contain a recognized list or metric object. Raw response is available below for mapping the exact backend schema.</p></div>}
      <details className="heal-raw"><summary>Inspect raw API response</summary><pre>{pretty(data)}</pre></details>
    </>}
    <footer className="heal-footer">HealTrack Reliability Workspace · Recommendations do not execute recovery actions.</footer></main></div>;
}
