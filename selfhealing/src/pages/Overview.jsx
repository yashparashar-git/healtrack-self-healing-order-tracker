import { useCallback } from "react";
import { Activity, AlertTriangle, CheckCircle2, Clock3, ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import MetricCard from "../components/MetricCard"; import Badge from "../components/Badge";
import { api } from "../lib/api"; import useLiveData from "../hooks/useLiveData";
export default function Overview(){
 const load=useCallback(async()=>{const [o,i]=await Promise.all([api("/reliability/overview"),api("/reliability/incidents?limit=5")]);return {overview:o,incidents:i.incidents||[]};},[]);
 const {data,error,loading,refresh}=useLiveData(load,10000); const m=data?.overview?.metrics||{}; const services=data?.overview?.services||{};
 const metric=(n)=>m[n]??"—";
 return <><div className="page-heading"><div><div className="eyebrow">SYSTEM OPERATIONS</div><h1>Self-Healing Overview</h1><p>Live operational data from the existing HealTrack backend.</p></div><button className="button button-secondary" onClick={refresh}>Refresh</button></div>
 {error&&<div className="notice"><AlertTriangle size={18}/><div><strong>Backend connection issue</strong><span>{error}. Check server availability and admin token.</span></div></div>}
 <div className="metric-grid">
 <MetricCard label="Total incidents" value={metric("totalIncidents")} note="Persisted incident records" icon={AlertTriangle} tone="amber"/>
 <MetricCard label="Active incidents" value={metric("activeIncidents")} note="Detected / diagnosing / recovering" icon={Activity} tone="blue"/>
 <MetricCard label="Verified recoveries" value={metric("successfulRecoveries")} note="Verified recovered incidents" icon={CheckCircle2} tone="green"/>
 <MetricCard label="Average detection" value={m.avgTtdMs==null?"—":`${Math.round(m.avgTtdMs/1000)}s`} note="Average TTD" icon={Clock3} tone="purple"/>
 </div>
 <div className="content-grid"><section className="panel"><div className="panel-head"><div><h2>Service health</h2><p>Current backend-reported status</p></div><Link to="/health" className="text-link">View all <ArrowUpRight size={15}/></Link></div>
 <div className="service-list">{Object.entries(services).filter(([k])=>["api","database","routing","tracking","healingEngine","supervisor"].includes(k)).map(([name,value])=><div className="service-row" key={name}><div className="service-symbol"><Activity size={17}/></div><div className="service-info"><strong>{name}</strong><span>{typeof value==="object"?JSON.stringify(value):String(value)}</span></div><Badge tone={String(value?.status||value).toLowerCase().includes("healthy")||String(value).toLowerCase()==="running"?"green":"amber"}>{typeof value==="object"?(value.status||"Available"):String(value)}</Badge></div>)}</div></section>
 <section className="panel"><div className="panel-head"><div><h2>Recent incidents</h2><p>Latest backend incident records</p></div><Link to="/incidents" className="text-link">View all <ArrowUpRight size={15}/></Link></div>
 <div className="incident-list">{(data?.incidents||[]).map(i=><div className="incident-item" key={i._id}><div className="incident-top"><strong>{i.incidentType}</strong><Badge tone={i.status==="recovered"?"green":["failed","degraded"].includes(i.status)?"red":"amber"}>{i.status}</Badge></div><span>{i._id} · {i.service} · {new Date(i.detectedAt).toLocaleString()}</span></div>)}{!loading&&!(data?.incidents||[]).length&&<p className="muted-small">No incidents recorded yet.</p>}</div></section></div>
 </>;
}
