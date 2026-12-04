import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { request, statusTone, timeAgo } from "../lib/api.js";

const SCENARIO_LABELS = {
  rider_tracking: "Rider tracking failure",
  osrm_outage: "Routing / OSRM outage",
  db_failure: "Database probe failure",
  invalid_tracking_data: "Invalid tracking data",
  process_crash: "API process crash",
};

function unwrapList(payload, key) {
  return Array.isArray(payload?.[key]) ? payload[key] : [];
}

function needsOrder(scenario) {
  return ["running", "any"].includes(scenario?.requiresOrder);
}

export default function ChaosLab() {
  const [status, setStatus] = useState(null);
  const [scenarios, setScenarios] = useState([]);
  const [targets, setTargets] = useState([]);
  const [runs, setRuns] = useState([]);
  const [scenarioId, setScenarioId] = useState("rider_tracking");
  const [orderId, setOrderId] = useState("");
  const [mode, setMode] = useState("stuck_worker");
  const [durationMs, setDurationMs] = useState(12000);
  const [failCount, setFailCount] = useState(2);
  const [loading, setLoading] = useState(true);
  const [injecting, setInjecting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [statusData, scenarioData, targetData, runData] = await Promise.all([
        request("/api/chaos/status"),
        request("/api/chaos/scenarios"),
        request("/api/chaos/targets"),
        request("/api/chaos/runs?limit=20"),
      ]);
      setStatus(statusData);
      setScenarios(unwrapList(scenarioData, "scenarios"));
      setTargets(unwrapList(targetData, "targets"));
      setRuns(unwrapList(runData, "runs"));
      setError("");
    } catch (err) {
      setError(err.message || "Unable to connect to the Chaos Lab API.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [load]);

  const selectedScenario = useMemo(
    () => scenarios.find((item) => item.id === scenarioId) || null,
    [scenarios, scenarioId]
  );

  const eligibleTargets = useMemo(() => {
    if (selectedScenario?.requiresOrder === "running") {
      return targets.filter((item) => item.simulationRunning && item.status === "Out for Delivery");
    }
    if (selectedScenario?.requiresOrder === "any") {
      return targets.filter((item) => item.status !== "Delivered");
    }
    if (selectedScenario?.requiresOrder === "optional") {
      return targets.filter((item) => item.status !== "Delivered");
    }
    return [];
  }, [targets, selectedScenario]);

  useEffect(() => {
    if (selectedScenario?.requiresOrder === "optional") return;
    if (eligibleTargets.length && !eligibleTargets.some((item) => item.id === orderId)) {
      setOrderId(eligibleTargets[0].id);
    }
    if (!eligibleTargets.length && orderId) setOrderId("");
  }, [eligibleTargets, orderId]);

  async function injectFailure() {
    if (!selectedScenario) return;
    const orderRequired = needsOrder(selectedScenario);
    if (orderRequired && !orderId) {
      setError("Select an eligible test order before injecting this failure.");
      return;
    }

    const highRisk = scenarioId === "process_crash";
    const confirmed = window.confirm(
      highRisk
        ? "HIGH RISK: This will terminate the local API process. Continue only if PM2 is supervising the server and you are prepared for a brief API outage."
        : `Inject ${SCENARIO_LABELS[scenarioId] || selectedScenario.name}? This affects ${orderId ? "the selected test order" : "the selected test service"} only within the scenario's documented safety boundary.`
    );
    if (!confirmed) return;

    setInjecting(true);
    setError("");
    setNotice("");
    try {
      const params = {};
      if (scenarioId === "rider_tracking") {
        params.mode = mode;
        params.durationMs = Number(durationMs);
      }
      if (scenarioId === "osrm_outage") params.durationMs = Number(durationMs);
      if (scenarioId === "db_failure") params.failCount = Number(failCount);

      const attachOrder =
        selectedScenario.requiresOrder !== "none" &&
        (selectedScenario.requiresOrder !== "optional" || Boolean(orderId));
      const result = await request("/api/chaos/runs", {
        method: "POST",
        body: {
          scenario: scenarioId,
          orderId: attachOrder ? orderId || null : null,
          params,
        },
      });
      setNotice(`${result.message || "Failure injection started."}${result.run?.runId ? ` Run ID: ${result.run.runId}` : ""}`);
      await load();
    } catch (err) {
      setError(err.message || "Failure injection request failed.");
    } finally {
      setInjecting(false);
    }
  }

  const activeRun = status?.activeRun;
  const enabled = status?.enabled === true;
  const canInject =
    enabled &&
    selectedScenario?.available !== false &&
    !activeRun &&
    !injecting &&
    (!needsOrder(selectedScenario) || Boolean(orderId));

  return (
    <div className="heal-shell">
      <aside className="heal-sidebar">
        <Link to="/" className="sidebar-brand"><span className="sidebar-brand__mark">H</span><span><b>HealTrack</b><small>CHAOS LAB</small></span></Link>
        <div className="heal-side-label">TESTING</div>
        <nav className="heal-nav">
          <Link className="heal-nav-link" to="/healing"><span>◫</span>Reliability overview</Link>
          <Link className="heal-nav-link" to="/healing/incidents"><span>⚑</span>Incidents</Link>
          <Link className="heal-nav-link" to="/healing/diagnosis"><span>⌕</span>Diagnosis</Link>
          <Link className="heal-nav-link" to="/healing/recovery"><span>✓</span>Recovery</Link>
          <Link className="heal-nav-link active" to="/chaos"><span>⌁</span>Chaos Lab</Link>
        </nav>
        <div className="heal-side-bottom">
          <Link to="/console" className="heal-back-link">← Delivery console</Link>
          <Link to="/healing" className="heal-back-link">Reliability dashboard →</Link>
        </div>
      </aside>

      <main className="heal-main">
        <header className="heal-header">
          <div>
            <span className="eyebrow">ADMINISTRATOR / CONTROLLED TESTING</span>
            <h1>Chaos Lab</h1>
            <p>Inject a controlled fault, observe the linked incident and customer tracking notice, then use the separate admin recovery workflow.</p>
          </div>
          <button className="btn btn--ghost btn--sm" onClick={load}>↻ Refresh</button>
        </header>

        <div className="chaos-warning">
          <b>Safety boundary</b>
          <p>Chaos Lab requires an authenticated admin, local development mode and the server-side Chaos Lab guard. Never run process-crash tests or controlled faults against production or real customer deliveries.</p>
          <p><b>Database scenario:</b> uses an isolated reliability probe; it does not disable MongoDB or interrupt real customer order writes. <b>Invalid GPS:</b> rejects bad coordinates and preserves the last valid location.</p>
        </div>

        {error && <div className="heal-alert"><b>Backend request failed</b><span>{error}</span></div>}
        {notice && <div className="heal-note" role="status"><b>Injection response</b><p>{notice}</p></div>}

        <section className="heal-metrics">
          <article className="heal-metric"><small>CHAOS LAB</small><strong>{loading ? "…" : enabled ? "ENABLED" : "DISABLED"}</strong><span>{status?.reason || "Server safety guard"}</span></article>
          <article className="heal-metric"><small>ACTIVE RUN</small><strong>{activeRun ? "RUNNING" : "NONE"}</strong><span>{activeRun?.scenario || "No active experiment"}</span></article>
          <article className="heal-metric"><small>OPEN FAULTS</small><strong>{(status?.faults?.tracking?.length || 0) + (status?.faults?.db ? 1 : 0) + (status?.routing?.failureMode && status.routing.failureMode !== "off" ? 1 : 0)}</strong><span>Server-reported injected faults</span></article>
          <article className="heal-metric"><small>RECENT RUNS</small><strong>{runs.length}</strong><span>Latest backend run records</span></article>
        </section>

        {!enabled && !loading && (
          <div className="heal-alert"><b>Chaos Lab is disabled</b><span>{status?.reason || "Enable the development-only Chaos Lab in the server environment, then restart the API."}</span></div>
        )}

        <section className="heal-table-wrap">
          <div className="heal-table-head"><div><h2>Inject a failure</h2><p>Select one backend-defined scenario. The server validates all parameters before injection.</p></div></div>
          <div className="heal-records" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 12 }}>
            {scenarios.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setScenarioId(item.id)}
                className="heal-record"
                style={{
                  display: "block",
                  textAlign: "left",
                  padding: 16,
                  cursor: "pointer",
                  border: scenarioId === item.id ? "2px solid var(--accent, #5b8def)" : undefined,
                  background: scenarioId === item.id ? "var(--surface-2, rgba(100,120,160,.08))" : undefined,
                }}
              >
                <b>{SCENARIO_LABELS[item.id] || item.name}</b>
                <p>{item.description}</p>
                <small>{item.risk}</small>
                {item.available === false && <p className="heal-status bad">{item.unavailableReason || "Unavailable"}</p>}
                <span className={`heal-status ${item.available === false ? "bad" : "info"}`}>{item.available === false ? "Unavailable" : item.requiresOrder === "running" ? "Running rider required" : item.requiresOrder === "any" ? "Order required" : item.requiresOrder === "optional" ? "Order optional" : "System test"}</span>
              </button>
            ))}
          </div>

          {selectedScenario && (
            <div style={{ padding: 18 }}>
              <h3>{SCENARIO_LABELS[selectedScenario.id] || selectedScenario.name}</h3>
              <p>{selectedScenario.expected}</p>

              {selectedScenario.requiresOrder !== "none" && (
                <label style={{ display: "block", margin: "14px 0" }}>
                  <b>Test order {selectedScenario.requiresOrder === "optional" ? "(optional)" : ""}</b>
                  <select value={orderId} onChange={(event) => setOrderId(event.target.value)} style={{ display: "block", width: "100%", marginTop: 8, padding: 10 }}>
                    {selectedScenario.requiresOrder === "optional" && <option value="">Run as global routing test</option>}
                    {eligibleTargets.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.orderNumber || String(item.id).slice(-8)} · {item.status} · {item.simulationRunning ? "Rider running" : "Rider stopped"}
                      </option>
                    ))}
                  </select>
                  {needsOrder(selectedScenario) && eligibleTargets.length === 0 && <small>No eligible test order. Create an order; for rider failure, start its rider simulation and move it to Out for Delivery.</small>}
                </label>
              )}

              {selectedScenario.id === "rider_tracking" && (
                <div style={{ display: "grid", gap: 10, maxWidth: 420 }}>
                  <label>Failure mode
                    <select value={mode} onChange={(event) => setMode(event.target.value)}>
                      <option value="stuck_worker">Stuck tracking worker</option>
                      <option value="device_offline">Rider device offline</option>
                    </select>
                  </label>
                  {mode === "device_offline" && <label>Offline duration (milliseconds)
                    <input type="number" min="5000" max="30000" step="1000" value={durationMs} onChange={(event) => setDurationMs(event.target.value)} />
                  </label>}
                </div>
              )}

              {selectedScenario.id === "osrm_outage" && (
                <label style={{ display: "block", maxWidth: 420 }}>Outage duration (milliseconds)
                  <input type="number" min="3000" max="20000" step="1000" value={durationMs} onChange={(event) => setDurationMs(event.target.value)} />
                </label>
              )}

              {selectedScenario.id === "db_failure" && (
                <label style={{ display: "block", maxWidth: 420 }}>Number of probe write failures
                  <input type="number" min="1" max="5" step="1" value={failCount} onChange={(event) => setFailCount(event.target.value)} />
                </label>
              )}

              <div className="heal-header-actions" style={{ justifyContent: "flex-start", marginTop: 18 }}>
                <button className="btn btn--primary" disabled={!canInject} onClick={injectFailure}>
                  {injecting ? "Injecting…" : "Inject selected failure"}
                </button>
                {activeRun && <span className="heal-status warn">Another run is active: {activeRun.scenario}</span>}
              </div>
              {selectedScenario.id === "process_crash" && <p className="heal-status bad">High risk: this deliberately exits the API process. Use only with local PM2 supervision.</p>}
            </div>
          )}
        </section>

        <section className="heal-table-wrap">
          <div className="heal-table-head"><div><h2>Recent injection runs</h2><p>Run status reports test execution, not incident recovery. Recovery still requires admin approval and verification.</p></div></div>
          {runs.length ? (
            <div className="heal-records">
              {runs.map((run) => (
                <article className="heal-record" key={run.runId}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                    <b>{SCENARIO_LABELS[run.scenario] || run.scenario}</b>
                    <span className={`heal-status ${statusTone(run.status)}`}>{run.status}</span>
                  </div>
                  <small>{run.runId} · {run.orderId ? `Order ${String(run.orderId).slice(-8)}` : "Global/system test"} · {timeAgo(run.startedAt)}</small>
                  {run.incidentId && <small>Incident: {run.incidentId}</small>}
                  {run.observed && <p>{run.observed}</p>}
                </article>
              ))}
            </div>
          ) : <div className="heal-empty"><h2>No injection runs yet</h2><p>Controlled test runs will appear here after an admin starts a scenario.</p></div>}
        </section>
      </main>
    </div>
  );
}
