import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../auth/useAuth.js";
import { request, statusTone, timeAgo } from "../../lib/api.js";

const content = {
  diagnosis: { eyebrow: "INTELLIGENCE / DIAGNOSIS", title: "Failure diagnosis", intro: "Review diagnosis results saved by the Node.js incident lifecycle after Python analysis." },
  recovery: { eyebrow: "CONTROL / RECOVERY", title: "Recovery management", intro: "Review the diagnosis, approve or reject recovery, then explicitly execute and verify the repair." },
  reports: { eyebrow: "RELIABILITY / REPORTS", title: "Reliability reports", intro: "A live view of incident outcomes and reliability metrics reported by the backend." },
};

// Keep these values aligned with Incident.incidentType on the backend.
// The legacy process_crash alias is retained so older incident records remain visible.
const REPAIRABLE = new Set([
  "rider_tracking_stale",
  "external_route_service_failure",
  "database_operation_failure",
  "invalid_tracking_data",
  "api_process_crash",
  "process_crash",
]);
const TYPE_LABELS = {
  rider_tracking_stale: "Rider tracking",
  external_route_service_failure: "Routing / OSRM",
  database_operation_failure: "Database",
  invalid_tracking_data: "Invalid tracking data",
  api_process_crash: "API process crash",
  process_crash: "API process crash (legacy record)",
};

function unwrapList(payload) {
  if (Array.isArray(payload)) return payload;
  const list = payload?.incidents || payload?.data?.incidents || payload?.items;
  return Array.isArray(list) ? list : [];
}

function diagnosisState(incident) {
  return incident?.diagnosisDetails?.status || (incident?.diagnosisDetails ? "completed" : "pending");
}

const RECOVERY_ACTIONS = new Set(["queue", "approve", "reject", "execute"]);
function pathsafeAction(action) {
  return RECOVERY_ACTIONS.has(action);
}

export default function HealingWorkflow({ panel = "diagnosis" }) {
  const { user, logout } = useAuth();
  const page = content[panel] || content.diagnosis;
  const [incidents, setIncidents] = useState([]);
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [incidentResponse, overviewResponse] = await Promise.all([
        request("/api/reliability/incidents?limit=200"),
        panel === "reports" ? request("/api/reliability/overview") : Promise.resolve(null),
      ]);
      setIncidents(unwrapList(incidentResponse));
      if (overviewResponse) setOverview(overviewResponse?.data || overviewResponse?.overview || overviewResponse);
    } catch (err) {
      setError(err.message || "Unable to load reliability data.");
    } finally {
      setLoading(false);
    }
  }, [panel]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 7000);
    return () => clearInterval(timer);
  }, [load]);

  async function performAction(incident, action) {
    const actionText = {
      queue: "Request admin approval for this incident? No repair will run yet.",
      approve: "Approve this recovery? You must separately execute the repair.",
      reject: "Reject this recovery request? No repair will run.",
      execute: "Execute the approved manual recovery now?",
    };
    if (!window.confirm(actionText[action])) return;

    const id = incident?._id;
    if (!id || !pathsafeAction(action)) {
      setNotice("Action unavailable: incident ID or recovery action is invalid.");
      return;
    }
    setBusy(`${id}:${action}`);
    setNotice("");
    try {
      const paths = {
        queue: `/api/reliability/incidents/${id}/request-approval`,
        approve: `/api/reliability/incidents/${id}/approve`,
        reject: `/api/reliability/incidents/${id}/reject`,
        execute: `/api/reliability/incidents/${id}/execute-recovery`,
      };
      const reasons = {
        queue: "Admin requested manual recovery review",
        approve: "Admin reviewed diagnosis and approved manual recovery",
        reject: "Admin rejected the proposed recovery",
      };
      const result = await request(paths[action], {
        method: "POST",
        body: action === "execute" ? {} : { reason: reasons[action] },
      });
      setNotice(result?.message || "Recovery action accepted by backend.");
      await load();
    } catch (err) {
      setNotice(`Action failed: ${err.message || "Backend request failed."}`);
    } finally {
      setBusy("");
    }
  }

  const nav = [
    ["/healing", "Overview", "◫"],
    ["/healing/tracking", "Tracking", "⌖"],
    ["/healing/incidents", "Incidents", "⚑"],
    ["/healing/diagnosis", "Diagnosis", "⌕"],
    ["/healing/recovery", "Recovery", "✓"],
    ["/healing/reports", "Reports", "▤"],
    ["/chaos", "Chaos Lab", "⌁"],
  ];

  const displayed = panel === "recovery"
    ? incidents.filter((item) => REPAIRABLE.has(item.incidentType))
    : incidents;
  const diagnosisCounts = {
    completed: incidents.filter((item) => diagnosisState(item) === "completed").length,
    pending: incidents.filter((item) => ["pending", "running"].includes(diagnosisState(item))).length,
    unavailable: incidents.filter((item) => diagnosisState(item) === "unavailable").length,
  };

  return (
    <div className="heal-shell">
      <aside className="heal-sidebar">
        <Link to="/" className="sidebar-brand"><span className="sidebar-brand__mark">H</span><span><b>HealTrack</b><small>SELF-HEALING CENTER</small></span></Link>
        <div className="heal-side-label">RELIABILITY</div>
        <nav className="heal-nav">{nav.map(([to, label, icon]) => <Link key={to} className={`heal-nav-link ${(panel === "diagnosis" && to.endsWith("diagnosis")) || (panel === "recovery" && to.endsWith("recovery")) || (panel === "reports" && to.endsWith("reports")) ? "active" : ""}`} to={to}><span>{icon}</span>{label}</Link>)}</nav>
        <div className="heal-side-bottom"><div className="heal-user"><b>{user?.name || "Administrator"}</b><small>{user?.role || "admin"}</small></div><Link to="/console" className="heal-back-link">← Delivery console</Link><button onClick={logout}>Sign out</button></div>
      </aside>

      <main className="heal-main">
        <header className="heal-header"><div><span className="eyebrow">{page.eyebrow}</span><h1>{page.title}</h1><p>{page.intro}</p></div><div className="heal-header-actions"><span className="heal-updated">Auto-refresh · 7 seconds</span><button className="btn btn--ghost btn--sm" onClick={load}>↻ Refresh</button></div></header>
        {error && <div className="heal-alert"><b>Backend request failed</b><span>{error}</span></div>}
        {notice && <div className="heal-note" role="status"><b>Action response</b><p>{notice}</p></div>}
        {loading && incidents.length === 0 ? <div className="heal-loading">Loading backend incidents…</div> : <>
          {panel === "diagnosis" && <>
            <div className="heal-metrics">
              {[["DIAGNOSIS COMPLETED", diagnosisCounts.completed], ["PENDING / RUNNING", diagnosisCounts.pending], ["UNAVAILABLE", diagnosisCounts.unavailable], ["INCIDENTS", incidents.length]].map(([label, value]) => <article className="heal-metric" key={label}><small>{label}</small><strong>{value}</strong><span>Live incident API</span></article>)}
            </div>
            <section className="heal-table-wrap"><div className="heal-table-head"><div><h2>Python diagnosis results</h2><p>Diagnosis is read from the incident record; this page does not fabricate AI results.</p></div></div>
              {incidents.length ? <div className="heal-records">{incidents.map((item) => {
                const detail = item.diagnosisDetails || {};
                const state = diagnosisState(item);
                return <article className="heal-record" key={item._id} style={{ display: "block", padding: "18px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}><b>{TYPE_LABELS[item.incidentType] || item.incidentType || item.service || "Incident"}</b><span className={`heal-status ${statusTone(state)}`}>{String(state).replaceAll("_", " ")}</span></div>
                  <small>{item._id} · {item.orderId ? `Order ${String(item.orderId).slice(-8)}` : "No linked order"} · {timeAgo(item.detectedAt)}</small>
                  <p><b>Root cause:</b> {item.rootCause || item.diagnosis || (state === "unavailable" ? "Diagnosis service unavailable" : "Waiting for diagnosis")}</p>
                  <p><b>Confidence:</b> {typeof detail.confidence === "number" ? `${Math.round(detail.confidence * 100)}%` : "Not supplied"}</p>
                  <p><b>Severity:</b> {item.severity || "Not supplied"}</p>
                  <p><b>Recommended action:</b> {detail.recommendedAction || item.recoveryAction || "Not supplied"}</p>
                  {detail.explanation && <p><b>Explanation:</b> {detail.explanation}</p>}
                  {detail.evidenceSummary && <p><b>Evidence:</b> {detail.evidenceSummary}</p>}
                  {detail.aiRecommendation && <p><b>AI recommendation:</b> {detail.aiRecommendation}</p>}
                  {detail.diagnosedAt && <small>Diagnosed {new Date(detail.diagnosedAt).toLocaleString()}</small>}
                </article>;
              })}</div> : <div className="heal-empty"><span>⌕</span><h2>No incidents to diagnose</h2><p>Once the backend detects an incident and runs its diagnosis lifecycle, the saved result will appear here.</p></div>}
            </section>
            <div className="heal-note"><b>AI safety boundary</b><p>Python diagnosis provides evidence and recommendations only. It does not approve or execute recovery. Rule-based fallback results may be stored when the AI provider is unavailable.</p></div>
          </>}

          {panel === "recovery" && <>
            <div className="heal-note"><b>Admin-controlled recovery</b><p>Request approval → Admin approves or rejects → Admin explicitly executes → Backend verifies. Diagnosis never triggers automatic repair.</p></div>
            <section className="heal-table-wrap"><div className="heal-table-head"><div><h2>Repairable incident queue</h2><p>{displayed.length} incidents · rider tracking, routing and database</p></div></div>
              {displayed.length ? <div className="heal-records">{displayed.map((item) => {
                const detail = item.diagnosisDetails || {};
                const label = TYPE_LABELS[item.incidentType] || item.incidentType;
                return <article className="heal-record" key={item._id} style={{ display: "block", padding: "18px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}><b>{label}</b><span className={`heal-status ${statusTone(item.status)}`}>{String(item.status || "unknown").replaceAll("_", " ")}</span></div>
                  <small>{item._id} · {item.orderId ? `Order ${String(item.orderId).slice(-8)}` : "No linked order"} · {item.service || "Service not specified"}</small>
                  <p><b>Diagnosis:</b> {item.rootCause || item.diagnosis || "Pending"}</p>
                  <p><b>Python result:</b> {diagnosisState(item)} · <b>Confidence:</b> {typeof detail.confidence === "number" ? `${Math.round(detail.confidence * 100)}%` : "—"}</p>
                  <p><b>Recommended action:</b> {detail.recommendedAction || item.recoveryAction || "No recommendation saved"}</p>
                  <p><b>Approval:</b> {item.approval?.decision ? `${item.approval.decision} by ${item.approval.adminLabel || "admin"}` : "Not approved"} · <b>Verification:</b> {item.verification?.passed === true ? "Passed" : "Not passed"}</p>
                  <div className="heal-header-actions" style={{ justifyContent: "flex-start", marginTop: "14px", flexWrap: "wrap" }}>
                    {["detected", "diagnosing", "degraded", "failed"].includes(item.status) && <button className="btn btn--ghost btn--sm" disabled={!!busy} onClick={() => performAction(item, "queue")}>{busy === `${item._id}:queue` ? "Working…" : "Request approval"}</button>}
                    {item.status === "awaiting_approval" && <><button className="btn btn--primary btn--sm" disabled={!!busy} onClick={() => performAction(item, "approve")}>{busy === `${item._id}:approve` ? "Working…" : "Approve recovery"}</button><button className="btn btn--ghost btn--sm" disabled={!!busy} onClick={() => performAction(item, "reject")}>Reject</button></>}
                    {item.status === "approved" && <button className="btn btn--primary btn--sm" disabled={!!busy} onClick={() => performAction(item, "execute")}>{busy === `${item._id}:execute` ? "Executing…" : "Execute repair"}</button>}
                    {["recovering", "verifying"].includes(item.status) && <span className="heal-status warn">Recovery in progress</span>}
                    {item.status === "recovered" && <span className="heal-status ok">Verified recovered</span>}
                    {item.status === "rejected" && <span className="heal-status bad">Rejected</span>}
                  </div>
                </article>;
              })}</div> : <div className="heal-empty"><span>✓</span><h2>No repairable incidents</h2><p>Supported recovery incidents will appear here when detected by the backend.</p></div>}
            </section>
          </>}

          {panel === "reports" && <>
            <div className="heal-metrics">{Object.entries(overview?.metrics || overview?.overview || overview || {}).filter(([, value]) => ["string", "number", "boolean"].includes(typeof value)).slice(0, 12).map(([key, value]) => <article className="heal-metric" key={key}><small>{key.replace(/([A-Z])/g, " $1").replaceAll("_", " ").toUpperCase()}</small><strong>{String(value)}</strong><span>Backend reported value</span></article>)}</div>
            <section className="heal-table-wrap"><div className="heal-table-head"><div><h2>Recent incident history</h2><p>Latest {incidents.length} records returned by the reliability API</p></div></div>{incidents.length ? <div className="heal-records">{incidents.map((item) => <article className="heal-record" key={item._id}><div><b>{TYPE_LABELS[item.incidentType] || item.incidentType || "Incident"}</b><small>{item._id} · {item.service || "Service"}</small></div><span className={`heal-status ${statusTone(item.status)}`}>{item.status}</span><small>{timeAgo(item.detectedAt)}</small></article>)}</div> : <div className="heal-empty"><h2>No incident history yet</h2><p>Incident and recovery records will appear after backend detection.</p></div>}</section>
          </>}
        </>}
        <footer className="heal-footer">HealTrack Reliability Workspace · AI recommendations only · Admin approval required for recovery.</footer>
      </main>
    </div>
  );
}
