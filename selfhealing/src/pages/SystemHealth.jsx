import { useCallback } from "react";
import { Activity, RefreshCw, Server, Database, Route, AlertTriangle } from "lucide-react";
import Badge from "../components/Badge"; import { api } from "../lib/api"; import useLiveData from "../hooks/useLiveData";
export default function SystemHealth(){
 const load=useCallback(async()=>{const [health,overview]=await Promise.all([fetch((import.meta.env.VITE_API_BASE_URL||"http://localhost:5000/api").replace(/\/api$/,"")+"/api/health").then(r=>r.json()),api("/reliability/overview")]);return {health,services:overview.services||{},circuit:overview.circuit||{}};},[]);
 const {data,error,loading,refresh}=useLiveData(load,10000);
 const rows=[["Node.js Backend",data?.health?.status||"unknown",data?.health?.uptime?`${Math.round(data.health.uptime)}s uptime`:"API health"],["MongoDB",data?.health?.database||"unknown","Database connection"],["OSRM Routing",data?.services?.routing?.status||"unknown",`Circuit: ${data?.circuit?.circuitState||"—"}`],["Rider Tracking",data?.services?.tracking?.status||"unknown",`${data?.services?.tracking?.activeDeliveries??"—"} active deliveries`],["Tracking Monitor",data?.services?.healingEngine?.status||"unknown",`Checks: ${data?.services?.healingEngine?.checksRun??"—"}`],["Process Supervisor",data?.services?.supervisor?.status||"unknown",`PID: ${data?.services?.supervisor?.pid??"—"}`]];
 const tone=s=>String(s).toLowerCase().includes("healthy")||String(s).toLowerCase()==="connected"||String(s).toLowerCase()==="running"||String(s).toLowerCase()==="pm2"?"green":String(s).toLowerCase().includes("degraded")||String(s).toLowerCase().includes("unknown")?"amber":"red";
 return <><div className="page-heading"><div><div className="eyebrow">OBSERVABILITY</div><h1>Live System Health</h1><p>Health checks from HealTrack API and reliability services.</p></div><button className="button button-secondary" onClick={refresh}><RefreshCw size={16}/> Refresh</button></div>
 {error&&<div className="notice"><AlertTriangle size={18}/><div><strong>Unable to load live health</strong><span>{error}</span></div></div>}
 <div className="service-cards">{rows.map(([name,status,detail])=><div className="panel service-card" key={name}><div className="service-card-top"><div className="service-symbol"><Activity size={20}/></div><Badge tone={tone(status)}>{status}</Badge></div><h3>{name}</h3><p>{detail}</p></div>)}</div>
 <p className="muted-small">{loading?"Loading live checks…":`Last refreshed: ${new Date().toLocaleTimeString()}`}. Python Diagnosis and payment provider health are not exposed by the current backend.</p></>;
}
