import { useCallback } from "react"; import Badge from "../components/Badge"; import { api,formatDate,humanStatus } from "../lib/api"; import useLiveData from "../hooks/useLiveData";
export default function History(){
 const load=useCallback(()=>api("/reliability/incidents?limit=200"),[]); const {data,error,loading,refresh}=useLiveData(load,10000);
 const events=(data?.incidents||[]).flatMap(i=>[
 ...(i.approvalHistory||[]).map(a=>({id:`${i._id}-approval-${a.at}`,incident:i._id,action:`Admin ${a.decision}`,result:a.decision,by:a.adminLabel||a.adminId,at:a.at,detail:a.reason})),
 ...(i.actions||[]).map((a,n)=>({id:`${i._id}-action-${n}`,incident:i._id,action:a.name,result:a.ok===true?"Verified":a.ok===false?"Failed":"Executed",by:"Backend recovery executor",at:a.at,detail:a.detail})),
 ...(i.verification?.at?[{id:`${i._id}-verification`,incident:i._id,action:"Recovery verification",result:i.verification.passed?"Verified":"Failed",by:"Backend verifier",at:i.verification.at,detail:i.verification.detail}]:[])
 ]).sort((a,b)=>new Date(b.at)-new Date(a.at));
 return <><div className="page-heading"><div><div className="eyebrow">AUDIT TRAIL</div><h1>Recovery History</h1><p>Derived from persisted incident approvals, actions and verification records.</p></div><button className="button button-secondary" onClick={refresh}>Refresh</button></div>
 {error&&<div className="notice"><span className="notice-symbol">!</span><div><strong>History API unavailable</strong><span>{error}</span></div></div>}
 <div className="panel table-panel"><div className="table-scroll"><table><thead><tr><th>Incident</th><th>Action</th><th>Result</th><th>Executed by</th><th>Time</th><th>Details</th></tr></thead><tbody>{events.map(e=><tr key={e.id}><td><strong>{e.incident}</strong></td><td>{humanStatus(e.action)}</td><td><Badge tone={e.result==="Verified"||e.result==="approved"?"green":e.result==="Failed"||e.result==="rejected"?"red":"amber"}>{humanStatus(e.result)}</Badge></td><td>{e.by}</td><td>{formatDate(e.at)}</td><td>{e.detail||"—"}</td></tr>)}</tbody></table></div>
 {!loading&&events.length===0&&<p className="muted-small">No approval or recovery audit events recorded yet.</p>}</div>
 </>;
}
