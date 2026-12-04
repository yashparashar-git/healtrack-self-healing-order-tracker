import { useCallback, useMemo } from "react";
import { AlertTriangle, CheckCircle2, Clock3, Activity, RefreshCw, ShieldCheck, TrendingUp } from "lucide-react";
import MetricCard from "../components/MetricCard";
import Badge from "../components/Badge";
import { api } from "../lib/api";
import useLiveData from "../hooks/useLiveData";

const STATUS_ORDER = ["detected", "diagnosing", "awaiting_approval", "approved", "recovering", "verifying", "recovered", "degraded", "failed", "rejected"];
const STATUS_TONES = { recovered: "green", degraded: "amber", failed: "red", rejected: "red" };
const seconds = (value) => value == null ? "—" : `${(Number(value) / 1000).toFixed(1)} s`;

export default function Reliability() {
  const load = useCallback(() => api("/reliability/overview"), []);
  const { data, error, loading, refresh } = useLiveData(load, 10000);
  const metrics = data?.metrics || {};
  const statuses = metrics.byStatus || {};
  const total = Number(metrics.totalIncidents || 0);
  const statusRows = useMemo(() => STATUS_ORDER.map((status) => ({
    status, count: Number(statuses[status] || 0),
    width: total ? (Number(statuses[status] || 0) / total) * 100 : 0,
  })), [statuses, total]);
  const successRate = metrics.successRate;

  return <>
    <div className="page-heading"><div><div className="eyebrow">SERVICE PERFORMANCE & RESILIENCE</div><h1>Reliability Dashboard</h1><p>Live reliability indicators calculated from persisted HealTrack incidents and verified recovery timestamps.</p></div><button className="button button-secondary" onClick={refresh} disabled={loading}><RefreshCw size={15}/> Refresh</button></div>
    {error && <div className="notice notice-error"><AlertTriangle size={18}/><div><strong>Reliability data could not be loaded</strong><span>{error} · Confirm the Node.js API is running, the admin session is valid and /api/reliability/overview is reachable.</span></div></div>}
    <div className="reliability-banner"><div className="reliability-banner-icon"><ShieldCheck size={22}/></div><div><strong>Reliability based on recorded incidents</strong><span>Only verified incidents with persisted recovery timestamps contribute to successful recovery and MTTR calculations. Unresolved incidents are not counted as failures in the success-rate denominator.</span></div><Badge tone={error ? "red" : "green"}>{error ? "API unavailable" : loading ? "Updating" : "Live API"}</Badge></div>
    <div className="metric-grid reliability-metrics">
      <MetricCard label="Total incidents" value={metrics.totalIncidents ?? "—"} note="All persisted incident records" icon={AlertTriangle} tone="amber"/>
      <MetricCard label="Verified recoveries" value={metrics.successfulRecoveries ?? "—"} note="Incident status: recovered" icon={CheckCircle2} tone="green"/>
      <MetricCard label="Mean time to detect" value={seconds(metrics.avgTtdMs)} note="Fault start to detection" icon={Clock3} tone="blue"/>
      <MetricCard label="Mean time to recover" value={seconds(metrics.avgTtrMs)} note="Verified recoveries only" icon={Activity} tone="purple"/>
    </div>
    <div className="content-grid reliability-content">
      <section className="panel reliability-panel"><div className="panel-heading-row"><div><h2>Incident lifecycle</h2><p>Distribution across persisted statuses</p></div><Activity size={19}/></div>
        <div className="reliability-status-list">{statusRows.map(({ status, count, width }) => <div className="reliability-status-row" key={status}><div className="reliability-status-label"><span>{status.replaceAll("_", " ")}</span><strong>{count}</strong></div><div className="reliability-track"><div className={`reliability-fill fill-${status}`} style={{ width: `${width}%` }}/></div></div>)}</div>
        {!total && !loading && <p className="muted-small">No incident records have been counted yet. Inject a controlled test failure to populate reliability metrics.</p>}
      </section>
      <section className="panel reliability-panel"><div className="panel-heading-row"><div><h2>Recovery performance</h2><p>Calculated from the backend metrics response</p></div><TrendingUp size={19}/></div>
        <div className="reliability-score"><strong>{successRate == null ? "—" : `${successRate}%`}</strong><span>Recovery success rate</span><div className="reliability-track score-track"><div className="reliability-fill fill-recovered" style={{ width: `${Math.max(0, Math.min(100, Number(successRate || 0)))}%` }}/></div></div>
        <div className="recovery-detail reliability-detail"><span>Legacy recovery rate</span><strong>{metrics.recoveryRate == null ? "—" : `${metrics.recoveryRate}%`}</strong><span>Total retries</span><strong>{metrics.totalRetries ?? "—"}</strong><span>Active incidents</span><strong>{metrics.activeIncidents ?? "—"}</strong><span>Recovering now</span><strong>{metrics.recovering ?? statuses.recovering ?? "—"}</strong><span>Degraded incidents</span><strong>{metrics.degradedIncidents ?? "—"}</strong><span>Failed incidents</span><strong>{metrics.failedIncidents ?? "—"}</strong></div>
      </section>
    </div>
    <section className="panel reliability-definitions"><h2>How HealTrack calculates reliability</h2><div className="definition-grid"><div><strong>MTTD</strong><p>{metrics.definitions?.ttd || "Detection time minus fault start time."}</p></div><div><strong>MTTR</strong><p>{metrics.definitions?.ttr || "Recovery time minus detection time for verified recoveries."}</p></div><div><strong>Success rate</strong><p>{metrics.definitions?.successRate || "Recovered / (recovered + degraded + failed). Unresolved incidents are excluded."}</p></div></div></section>
    {loading && <p className="muted-small">Refreshing reliability metrics…</p>}
  </>;
}
