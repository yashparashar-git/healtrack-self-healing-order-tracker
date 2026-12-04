import { useCallback, useMemo, useState } from "react";
import {
  AlertTriangle, RefreshCw, Zap, Truck, Route, Database,
  MapPinOff, ServerCrash, ShieldCheck, Activity, Clock3,
} from "lucide-react";
import Badge from "../components/Badge";
import { api, formatDate, humanStatus } from "../lib/api";
import useLiveData from "../hooks/useLiveData";

const ICONS = {
  rider_tracking: Truck,
  osrm_outage: Route,
  db_failure: Database,
  invalid_tracking_data: MapPinOff,
  process_crash: ServerCrash,
};
const LABELS = {
  rider_tracking: "Rider tracking failure",
  osrm_outage: "OSRM routing outage",
  db_failure: "Database write failure",
  invalid_tracking_data: "Invalid tracking data",
  process_crash: "API process crash",
};

function defaultParams(id) {
  if (id === "rider_tracking") return { mode: "stuck_worker", durationMs: 12000 };
  if (id === "osrm_outage") return { durationMs: 5000 };
  if (id === "db_failure") return { failCount: 2 };
  return {};
}

export default function ChaosLab() {
  const load = useCallback(async () => {
    const [status, scenarios, targets, runs] = await Promise.all([
      api("/chaos/status"), api("/chaos/scenarios"),
      api("/chaos/targets"), api("/chaos/runs?limit=20"),
    ]);
    return {
      status,
      scenarios: scenarios.scenarios || [],
      targets: targets.targets || [],
      runs: runs.runs || [],
    };
  }, []);
  const { data, error, loading, refresh } = useLiveData(load, 5000);
  const [forms, setForms] = useState({});
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [messageError, setMessageError] = useState(false);

  const scenarios = data?.scenarios || [];
  const activeRun = data?.status?.activeRun;
  const isEnabled = Boolean(data?.status?.enabled);
  const targets = data?.targets || [];

  const getForm = (id) => ({ ...defaultParams(id), ...(forms[id] || {}) });
  const update = (id, key, value) => setForms((old) => ({
    ...old, [id]: { ...getForm(id), [key]: value },
  }));

  const inject = async (scenario) => {
    const id = scenario.id;
    const form = getForm(id);
    const requiresOrder = scenario.requiresOrder;
    const orderId = form.orderId || "";
    if ((requiresOrder === "running" || requiresOrder === "any") && !orderId) {
      setMessage("Select an eligible test order before injecting this scenario.");
      setMessageError(true);
      return;
    }
    if (id === "rider_tracking" && !targets.some((t) => t.id === orderId && t.simulationRunning)) {
      setMessage("Rider tracking injection requires an order with a running rider simulation.");
      setMessageError(true);
      return;
    }
    const warning = id === "osrm_outage"
      ? "This temporarily affects route calculations for the whole API, including new orders. Continue only in local development?"
      : id === "process_crash"
        ? "HIGH RISK: this will terminate the Node.js API process. Continue only in an isolated PM2 test environment?"
        : id === "invalid_tracking_data"
          ? "This sends invalid GPS test payloads through the selected order's real tracking update path. Continue?"
          : id === "db_failure"
            ? "This injects transient errors only into the test ReliabilityProbe collection. Continue?"
            : "Inject a rider tracking fault for this selected test order?";
    if (!window.confirm(warning)) return;

    setBusy(id); setMessage(""); setMessageError(false);
    try {
      const params = { ...form };
      delete params.orderId;
      if (id === "process_crash" && !window.confirm("Final confirmation: crash the local API process now?")) return;
      const result = await api("/chaos/runs", {
        method: "POST",
        body: { scenario: id, orderId: orderId || undefined, params },
      });
      setMessage(`${result.message || "Chaos run started"}${result.run?.runId ? ` · Run ${result.run.runId}` : ""}`);
      await refresh();
    } catch (e) {
      setMessage(e.message || "Unable to start scenario.");
      setMessageError(true);
    } finally {
      setBusy("");
    }
  };

  const orderedScenarios = useMemo(() => {
    const order = ["rider_tracking", "osrm_outage", "db_failure", "invalid_tracking_data", "process_crash"];
    return [...scenarios].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }, [scenarios]);

  const renderControls = (scenario) => {
    const id = scenario.id;
    const form = getForm(id);
    const orderRequired = scenario.requiresOrder === "running" || scenario.requiresOrder === "any";
    return <div className="chaos-controls">
      {orderRequired && <label className="chaos-field"><span>{scenario.requiresOrder === "running" ? "Running rider test order" : "Test order"}</span>
        <select className="select-control" value={form.orderId || ""} onChange={(e) => update(id, "orderId", e.target.value)}>
          <option value="">Select a test order</option>
          {targets.filter((t) => scenario.requiresOrder !== "running" || t.simulationRunning).map((t) => <option key={t.id} value={t.id}>{t.orderNumber || t.id} · {t.status}{t.simulationRunning ? " · Rider active" : ""}</option>)}
        </select>
      </label>}
      {id === "rider_tracking" && <label className="chaos-field"><span>Failure mode</span><select className="select-control" value={form.mode} onChange={(e) => update(id, "mode", e.target.value)}><option value="stuck_worker">Stuck rider worker</option><option value="device_offline">Rider device offline</option></select></label>}
      {id === "rider_tracking" && form.mode === "device_offline" && <label className="chaos-field"><span>Fault duration (seconds)</span><input type="number" min="5" max="30" value={Math.round(form.durationMs / 1000)} onChange={(e) => update(id, "durationMs", Math.max(5000, Math.min(30000, Number(e.target.value) * 1000)))} /></label>}
      {id === "osrm_outage" && <label className="chaos-field"><span>Outage window (seconds)</span><input type="number" min="3" max="20" value={Math.round(form.durationMs / 1000)} onChange={(e) => update(id, "durationMs", Math.max(3000, Math.min(20000, Number(e.target.value) * 1000)))} /></label>}
      {id === "db_failure" && <label className="chaos-field"><span>Simulated failed writes (1–5)</span><input type="number" min="1" max="5" value={form.failCount} onChange={(e) => update(id, "failCount", Math.max(1, Math.min(5, Number(e.target.value))))} /></label>}
      {id === "process_crash" && <p className="chaos-danger-copy">Only available under local PM2 supervision with ENABLE_CRASH_DEMO=true. This stops the API process.</p>}
      <div className="chaos-expected"><strong>Expected result</strong><span>{scenario.expected}</span></div>
      <button className={`button ${id === "process_crash" ? "button-danger" : "button-primary"}`} disabled={!isEnabled || !scenario.available || Boolean(activeRun) || Boolean(busy) || (orderRequired && !form.orderId)} onClick={() => inject(scenario)}>
        <Zap size={15}/>{busy === id ? "Starting…" : `Inject ${LABELS[id] || scenario.name}`}
      </button>
      {!scenario.available && <small className="chaos-disabled-reason">{scenario.unavailableReason || "Scenario unavailable in this environment."}</small>}
    </div>;
  };

  return <>
    <div className="page-heading"><div><div className="eyebrow">CONTROLLED FAILURE TESTING</div><h1>Chaos Lab</h1><p>Choose a failure scenario, configure its test parameters and observe the incident lifecycle.</p></div><button className="button button-secondary" onClick={refresh} disabled={Boolean(busy)}><RefreshCw size={15}/> Refresh</button></div>
    <div className="safety-banner"><ShieldCheck size={20}/><div><strong>Admin-only · Local development safety guard</strong><span>Injection requires an authenticated admin, ENABLE_CHAOS_LAB=true, localhost access and the server's development guard. Use test data only. Recovery is a separate admin approval and manual action.</span></div></div>
    {error && <div className="notice"><AlertTriangle size={18}/><div><strong>Chaos API unavailable</strong><span>{error}</span></div></div>}
    {message && <div className={`notice ${messageError ? "notice-error" : ""}`}><Activity size={18}/><div><strong>{messageError ? "Scenario not started" : "Chaos Lab response"}</strong><span>{message}</span></div></div>}
    <div className="chaos-status-grid">
      <div className="panel"><span className="muted-small">Lab protection</span><strong className="chaos-status-value">{isEnabled ? "Enabled" : "Disabled"}</strong><span className="muted-small">{data?.status?.reason || "Waiting for server status"}</span></div>
      <div className="panel"><span className="muted-small">Active run</span><strong className="chaos-status-value">{activeRun?.runId || "None"}</strong><span className="muted-small">{activeRun?.scenario ? humanStatus(activeRun.scenario) : "No active injection"}</span></div>
      <div className="panel"><span className="muted-small">Available test orders</span><strong className="chaos-status-value">{targets.length}</strong><span className="muted-small">Returned by backend</span></div>
      <div className="panel"><span className="muted-small">Recent runs</span><strong className="chaos-status-value">{data?.runs?.length ?? "—"}</strong><span className="muted-small">Latest 20 persisted runs</span></div>
    </div>
    {!isEnabled && <div className="notice"><AlertTriangle size={18}/><div><strong>Injection is disabled</strong><span>Check the server's local Chaos Lab configuration and restart the backend. Do not enable this in production.</span></div></div>}
    <div className="section-title"><div><h2>Failure scenarios</h2><p>Five backend-defined scenarios · controls follow the server's parameter definitions</p></div></div>
    <div className="chaos-scenario-grid">
      {orderedScenarios.map((scenario) => {
        const Icon = ICONS[scenario.id] || Zap;
        const dangerous = scenario.id === "process_crash";
        return <article className={`panel chaos-scenario-card ${dangerous ? "chaos-card-danger" : ""}`} key={scenario.id}>
          <div className="chaos-card-top"><div className="scenario-icon"><Icon size={20}/></div><Badge tone={dangerous ? "red" : scenario.available ? "green" : "amber"}>{dangerous ? "High risk" : scenario.available ? "Available" : "Unavailable"}</Badge></div>
          <div className="chaos-card-title"><h3>{LABELS[scenario.id] || scenario.name}</h3><code>{scenario.id}</code></div>
          <p>{scenario.description}</p>
          <div className="chaos-risk"><strong>Impact</strong><span>{scenario.risk}</span></div>
          {renderControls(scenario)}
        </article>;
      })}
      {!loading && !orderedScenarios.length && <div className="panel"><p className="muted-small">No scenario metadata returned by the backend.</p></div>}
    </div>
    <section className="panel table-panel chaos-runs-panel"><div className="table-toolbar"><div><h2>Recent Chaos runs</h2><p className="muted-small">Persisted test execution history</p></div><Clock3 size={18}/></div><div className="table-scroll"><table><thead><tr><th>Run ID</th><th>Scenario</th><th>Status</th><th>Order</th><th>Started</th><th>Observation</th></tr></thead><tbody>{(data?.runs || []).map((run) => <tr key={run.runId}><td><strong>{run.runId}</strong></td><td>{humanStatus(run.scenario)}</td><td><Badge tone={run.status === "PASSED" ? "green" : run.status === "FAILED" ? "red" : "amber"}>{humanStatus(run.status)}</Badge></td><td>{run.orderId ? String(run.orderId).slice(-8) : "—"}</td><td>{formatDate(run.startedAt)}</td><td>{run.observed || run.message || "—"}</td></tr>)}</tbody></table></div>{!loading && !(data?.runs || []).length && <p className="muted-small" style={{padding:16}}>No Chaos Lab runs recorded yet.</p>}</section>
  </>;
}
