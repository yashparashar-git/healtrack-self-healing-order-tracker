
import { useCallback, useState } from "react";
import {
  BrainCircuit,
  Sparkles,
  AlertTriangle,
  RefreshCw,
  CheckCircle2,
  ShieldCheck,
  Play,
  Bot,
} from "lucide-react";

import { api, formatDate, humanStatus } from "../lib/api";
import useLiveData from "../hooks/useLiveData";

export default function Diagnosis() {
  const load = useCallback(
    () => api("/reliability/incidents?limit=100"),
    []
  );

  const { data, error, refresh } = useLiveData(load, 10000);

  const [selected, setSelected] = useState("");
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagnosisError, setDiagnosisError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const incidents = data?.incidents || [];

  const active =
    incidents.find((incident) => incident._id === selected) ||
    incidents[0];

  const details = active?.diagnosisDetails || {};

  const confidence =
    typeof details.confidence === "number"
      ? `${Math.round(details.confidence * 100)}%`
      : "Not available";

  const diagnosisLocked = [
    "awaiting_approval",
    "approved",
    "rejected",
    "recovering",
    "verifying",
    "recovered",
  ].includes(active?.status);

  const diagnosisCompleted = details.status === "completed";

  const aiStatus = String(
    details.aiStatus || details.ai_status || "not_configured"
  ).toLowerCase();

  const aiUnavailable = [
    "error",
    "unavailable",
    "configured_unverified",
    "not_configured",
    "disabled",
  ].includes(aiStatus);

  const pythonSource =
    details.diagnosisSource ||
    details.diagnosis_source ||
    "";

  const pythonDiagnosisSuccessful =
    diagnosisCompleted &&
    (!pythonSource ||
      pythonSource.toLowerCase().includes("python") ||
      pythonSource.toLowerCase().includes("rules"));

  const runDiagnosis = async () => {
    if (
      !active?._id ||
      diagnosing ||
      diagnosisLocked ||
      diagnosisCompleted
    ) {
      return;
    }

    setDiagnosing(true);
    setDiagnosisError("");
    setSuccessMessage("");

    try {
      const result = await api(
        `/reliability/incidents/${active._id}/diagnose`,
        { method: "POST" }
      );

      setSuccessMessage(
        result.message || "Diagnosis request completed."
      );

      await refresh();
    } catch (err) {
      setDiagnosisError(
        err.message || "Unable to run incident diagnosis."
      );

      await refresh();
    } finally {
      setDiagnosing(false);
    }
  };

  const diagnosisButtonDisabled =
    diagnosing ||
    diagnosisLocked ||
    diagnosisCompleted;

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">INTELLIGENT INVESTIGATION</div>
          <h1>AI-Assisted Diagnosis</h1>
          <p>
            Investigate incidents using Python rules and optional
            AI recommendations.
          </p>
        </div>

        <button
          className="button button-secondary"
          onClick={refresh}
          disabled={diagnosing}
        >
          <RefreshCw size={15} />
          Refresh
        </button>
      </div>

      <div className="notice">
        <BrainCircuit size={18} />
        <div>
          <strong>Python Diagnosis Service</strong>
          <span>
            Python rules identify likely causes and recommend actions.
            Diagnosis never approves or executes recovery.
          </span>
        </div>
      </div>

      {error && (
        <div className="notice notice-error">
          <AlertTriangle size={18} />
          <div>
            <strong>Unable to load incidents</strong>
            <span>{error}</span>
          </div>
        </div>
      )}

      {diagnosisError && (
        <div className="notice notice-error">
          <AlertTriangle size={18} />
          <div>
            <strong>Diagnosis request failed</strong>
            <span>{diagnosisError}</span>
          </div>
        </div>
      )}

      {successMessage && (
        <div className="notice">
          <CheckCircle2 size={18} />
          <div>
            <strong>Diagnosis request completed</strong>
            <span>{successMessage}</span>
          </div>
        </div>
      )}

      <div className="content-grid">
        <section className="panel diagnosis-panel">
          <h2>Select incident</h2>

          <select
            className="select-control"
            value={active?._id || ""}
            onChange={(event) => {
              setSelected(event.target.value);
              setDiagnosisError("");
              setSuccessMessage("");
            }}
          >
            <option value="">Select an incident</option>

            {incidents.map((incident) => (
              <option key={incident._id} value={incident._id}>
                {incident._id} · {humanStatus(incident.incidentType)}
              </option>
            ))}
          </select>

          {active ? (
            <>
              <div className="diagnosis-callout">
                <Sparkles size={18} />
                <div>
                  <strong>
                    {active.rootCause ||
                      active.diagnosis ||
                      "Diagnosis pending"}
                  </strong>

                  <span>
                    {humanStatus(details.status || "pending")} · Detected{" "}
                    {formatDate(active.detectedAt)}
                  </span>
                </div>
              </div>

              {diagnosisCompleted && (
                <div className="notice">
                  <CheckCircle2 size={18} />
                  <div>
                    <strong>Python diagnosis completed successfully</strong>
                    <span>
                      The rule engine has generated the incident diagnosis.
                      Optional AI availability does not affect this result.
                    </span>
                  </div>
                </div>
              )}

              <button
                className="button button-primary"
                onClick={runDiagnosis}
                disabled={diagnosisButtonDisabled}
              >
                {diagnosing ? (
                  <>
                    <RefreshCw size={16} className="spin" />
                    Running diagnosis...
                  </>
                ) : diagnosisLocked ? (
                  <>
                    <ShieldCheck size={16} />
                    Diagnosis Locked
                  </>
                ) : diagnosisCompleted ? (
                  <>
                    <CheckCircle2 size={16} />
                    Diagnosis Completed
                  </>
                ) : (
                  <>
                    <Play size={16} />
                    Run Diagnosis
                  </>
                )}
              </button>

              <div className="metric-grid">
                <div className="metric-card">
                  <div className="metric-label">
                    Diagnosis confidence
                  </div>
                  <div className="metric-value">{confidence}</div>
                  <div className="metric-note">Python result</div>
                </div>

                <div className="metric-card">
                  <div className="metric-label">Severity</div>
                  <div className="metric-value">
                    {humanStatus(active.severity || "unknown")}
                  </div>
                  <div className="metric-note">Incident severity</div>
                </div>
              </div>

              <h3>Diagnosis explanation</h3>
              <p>
                {details.explanation ||
                  active.diagnosis ||
                  "No explanation has been saved."}
              </p>

              <h3>Recommended recovery action</h3>
              <p>
                {details.recommendedAction ||
                  active.recoveryAction ||
                  "No recommendation stored."}
              </p>

              <h3>Evidence summary</h3>

              {details.evidenceSummary?.length ? (
                <ul className="evidence-list">
                  {details.evidenceSummary.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p>No diagnosis evidence summary available.</p>
              )}

              <h3>Python diagnosis source</h3>
              <p>{pythonSource || "Not available"}</p>

              <h3>Optional AI assistance</h3>

              <div className="diagnosis-callout">
                {aiUnavailable ? (
                  <AlertTriangle size={18} />
                ) : (
                  <Bot size={18} />
                )}

                <div>
                  <strong>
                    {humanStatus(aiStatus)}
                  </strong>
                  <span>
                    Model: {details.aiModel || "Not available"}
                  </span>
                </div>
              </div>

              {aiUnavailable && (
                <div className="notice notice-error">
                  <AlertTriangle size={18} />
                  <div>
                    <strong>
                      Optional AI recommendation unavailable
                    </strong>
                    <span>
                      {details.aiError ||
                        "AI assistance is currently unavailable. Python rule-based diagnosis can continue working independently."}
                    </span>
                  </div>
                </div>
              )}

              <h3>AI recommendation</h3>
              <p>
                {details.aiRecommendation ||
                  "No AI-generated recommendation is available. The Python rule engine remains the primary diagnosis system."}
              </p>

              <h3>Raw incident evidence</h3>
              <pre className="evidence-json">
                {JSON.stringify(active.evidence || {}, null, 2)}
              </pre>

              <p className="muted-small">
                Diagnosis timestamp: {formatDate(details.diagnosedAt)}
              </p>
            </>
          ) : (
            <p className="muted-small">
              No incidents available yet. Inject a failure in Chaos Lab
              to create a test incident.
            </p>
          )}
        </section>

        <section className="panel">
          <h2>Diagnosis and recovery boundary</h2>

          <div className="pipeline">
            <div>
              <CheckCircle2 />
              <span>
                <strong>Incident record</strong>
                <small>Persisted in MongoDB</small>
              </span>
            </div>

            <div className="pipeline-line" />

            <div>
              <BrainCircuit />
              <span>
                <strong>Python diagnosis</strong>
                <small>
                  Rules identify likely causes and recommended actions
                </small>
              </span>
            </div>

            <div className="pipeline-line" />

            <div>
              <Sparkles />
              <span>
                <strong>Optional AI recommendation</strong>
                <small>
                  Additional assistance when OpenAI access is available
                </small>
              </span>
            </div>

            <div className="pipeline-line" />

            <div>
              <ShieldCheck />
              <span>
                <strong>Authorized admin decision</strong>
                <small>Approval or rejection is a separate action</small>
              </span>
            </div>
          </div>

          <div className="safety-note">
            Diagnosis is advisory only. AI cannot approve or execute
            recovery. An authorized admin must approve and manually
            execute supported repairs.
          </div>
        </section>
      </div>
    </>
  );
}
