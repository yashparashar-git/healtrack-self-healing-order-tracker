import { useCallback, useState } from "react"; import { Search, RefreshCw, AlertTriangle } from "lucide-react";
import Badge from "../components/Badge"; import { api,formatDate,humanStatus } from "../lib/api"; import useLiveData from "../hooks/useLiveData";
export default function Incidents(){
 const [query,setQuery]=useState(""); const load=useCallback(()=>api("/reliability/incidents?limit=200"),[]); const {data,error,loading,refresh}=useLiveData(load,8000);
 const rows=(data?.incidents||[]).filter(i=>`${i._id} ${i.incidentType} ${i.service} ${i.status} ${i.orderId||""}`.toLowerCase().includes(query.toLowerCase()));
 return <><div className="page-heading"><div><div className="eyebrow">INVESTIGATION</div><h1>Incident Management</h1><p>Live incident records from MongoDB through the HealTrack API.</p></div><button className="button button-secondary" onClick={refresh}><RefreshCw size={15}/> Refresh</button></div>
 {error&&<div className="notice"><AlertTriangle size={18}/><div><strong>Incident API unavailable</strong><span>{error}</span></div></div>}
 <div className="panel table-panel"><div className="table-toolbar"><div className="search-box"><Search size={16}/><input placeholder="Search incidents" value={query} onChange={e=>setQuery(e.target.value)}/></div><Badge>{rows.length} records</Badge></div>
 <div className="table-scroll"><table><thead><tr><th>Incident ID</th><th>Type / Service</th><th>Severity</th><th>Status</th><th>Order</th><th>Detected</th><th>Source</th></tr></thead><tbody>{rows.map(i=><tr key={i._id}><td><strong>{i._id}</strong></td><td>{humanStatus(i.incidentType)}<span className="cell-sub">{i.service}</span></td><td><Badge tone={i.severity==="critical"||i.severity==="high"?"red":i.severity==="medium"?"amber":"neutral"}>{i.severity}</Badge></td><td><Badge tone={i.status==="recovered"?"green":["failed","degraded"].includes(i.status)?"red":"amber"}>{humanStatus(i.status)}</Badge></td><td>{i.orderId?String(i.orderId).slice(-8):"—"}</td><td>{formatDate(i.detectedAt)}</td><td>{i.source}</td></tr>)}</tbody></table></div>
 {!loading&&rows.length===0&&<p className="muted-small">No matching incidents found.</p>}</div></>;
}
