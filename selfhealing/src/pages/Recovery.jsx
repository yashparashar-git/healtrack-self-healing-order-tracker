
import { useCallback, useState } from "react";
import {
  Wrench,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Database,
  Truck,
  Route,
  CheckCircle2,
  Server,
  MapPin,
  Info,
} from "lucide-react";

import Badge from "../components/Badge";
import { api, formatDate, humanStatus } from "../lib/api";
import useLiveData from "../hooks/useLiveData";

const TYPES = [
  "rider_tracking_stale",
  "external_route_service_failure",
  "database_operation_failure",
  "api_process_crash",
  "invalid_tracking_data",
];

// These types have actual backend recovery executors.
const RECOVERY_TYPES = TYPES;

// Invalid GPS data is reviewed, not repaired.
// The backend rejects the bad update and preserves the last valid location.
const REVIEW_ONLY_TYPES = ["invalid_tracking_data"];

const labels = {
  rider_tracking_stale: "Rider Tracking",
  external_route_service_failure: "Routing / OSRM",
  database_operation_failure: "Database",
  api_process_crash: "API Process Crash",
  invalid_tracking_data: "Invalid Tracking Data",
};

const icons = {
  rider_tracking_stale: Truck,
  external_route_service_failure: Route,
  database_operation_failure: Database,
  api_process_crash: Server,
  invalid_tracking_data: MapPin,
};

const APPROVAL_STATUSES = [
  "detected",
  "diagnosing",
  "degraded",
  "failed",
];

export default function Recovery() {
  const load = useCallback(
    () => api("/reliability/incidents?limit=200"),
    []
  );

  const { data, error, loading, refresh } = useLiveData(
    load,
    7000
  );

  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState(null);

  const incidents = Array.isArray(data?.incidents)
    ? data.incidents
    : Array.isArray(data?.data?.incidents)
      ? data.data.incidents
      : [];

  const supported = incidents.filter(
    (incident) =>
      incident &&
      incident._id &&
      TYPES.includes(incident.incidentType)
  );

  const recoveryIncidents = supported.filter((incident) =>
    RECOVERY_TYPES.includes(incident.incidentType)
  );

  const validationIncidents = supported.filter((incident) =>
    REVIEW_ONLY_TYPES.includes(incident.incidentType)
  );

  const awaitingApproval = recoveryIncidents.filter(
    (incident) => incident.status === "awaiting_approval"
  ).length;

  const approved = recoveryIncidents.filter(
    (incident) => incident.status === "approved"
  ).length;

  const recovering = recoveryIncidents.filter((incident) =>
    ["recovering", "verifying"].includes(incident.status)
  ).length;

  const recovered = recoveryIncidents.filter(
    (incident) => incident.status === "recovered" && incident.verification?.passed === true
  ).length;

  async function act(incident, action) {
    if (!incident?._id || busy) return;

    const id = incident._id;

    const prompts = {
      queue:
        "Submit this incident for admin recovery approval? No repair will run.",
      approve:
        "Approve this recovery? Recovery will NOT start until you separately execute it.",
      reject:
        "Reject this recovery request? No repair will run.",
      repair:
        `Execute the approved ${
          labels[incident.incidentType] || "incident"
        } recovery now? This is a real backend action.`,
    };

    if (!window.confirm(prompts[action])) return;

    setBusy(`${id}:${action}`);
    setNotice(null);

    try {
      const endpoints = {
        queue: `/reliability/incidents/${id}/request-approval`,
        approve: `/reliability/incidents/${id}/approve`,
        reject: `/reliability/incidents/${id}/reject`,
        repair: `/reliability/incidents/${id}/execute-recovery`,
      };

      const reasons = {
        queue: "Admin requested manual recovery review",
        approve:
          "Admin reviewed diagnosis and approved manual recovery",
        reject: "Admin rejected the proposed recovery",
      };

      const result = await api(endpoints[action], {
        method: "POST",
        body:
          action === "repair"
            ? {}
            : { reason: reasons[action] },
      });

      setNotice({
        ok: true,
        text:
          result?.message ||
          "Action completed successfully.",
      });

      await refresh();
    } catch (err) {
      setNotice({
        ok: false,
        text: err?.message || "Recovery action failed.",
      });
    } finally {
      setBusy("");
    }
  }

  function actionButton(
    incident,
    action,
    label,
    primary = false
  ) {
    const isBusy = busy === `${incident._id}:${action}`;

    return (
      <button
        key={action}
        type="button"
        className={`button ${
          primary ? "button-primary" : "button-secondary"
        }`}
        disabled={Boolean(busy)}
        onClick={() => act(incident, action)}
      >
        {isBusy ? "Working..." : label}
      </button>
    );
  }

  function renderIncident(incident) {
    const Icon = icons[incident.incidentType] || Wrench;
    const diagnosis = incident.diagnosisDetails || {};
    const isReviewOnly = REVIEW_ONLY_TYPES.includes(
      incident.incidentType
    );
    const isProcessCrash =
      incident.incidentType === "api_process_crash";

    const restartVerification =
      incident.evidence?.restartVerification || {};

    const restartPassed =
      restartVerification.passed === true;

    const label =
      labels[incident.incidentType] ||
      humanStatus(incident.incidentType);

    return (
      <article
        className="panel recovery-item"
        key={incident._id}
      >
        <div className="panel-head">
          <div className="recovery-title">
            <span className="scenario-icon">
              <Icon size={18} />
            </span>

            <div>
              <h3>{label}</h3>

              <p>
                {incident._id}
                {" · "}
                {incident.service || "Unknown service"}
                {" · "}
                {incident.orderId
                  ? `Order ${String(incident.orderId).slice(-8)}`
                  : "No linked order"}
              </p>

              <p>
                Detected: {formatDate(incident.detectedAt)}
              </p>
            </div>
          </div>

          <Badge
            tone={
              incident.status === "recovered"
                ? "green"
                : ["failed", "rejected"].includes(
                    incident.status
                  )
                  ? "red"
                  : "amber"
            }
          >
            {humanStatus(incident.status || "unknown")}
          </Badge>
        </div>

        <div className="recovery-detail">
          <span>Diagnosis</span>
          <strong>
            {incident.rootCause ||
              incident.diagnosis ||
              "Diagnosis pending"}
          </strong>

          <span>Diagnosis confidence</span>
          <strong>
            {typeof diagnosis.confidence === "number"
              ? `${Math.round(diagnosis.confidence * 100)}%`
              : "Not available"}
          </strong>

          <span>Recommended action</span>
          <strong>
            {diagnosis.recommendedAction ||
              incident.recoveryAction ||
              "No recommendation stored"}
          </strong>

          <span>Approval</span>
          <strong>
            {incident.approval?.decision
              ? `${humanStatus(
                  incident.approval.decision
                )} by ${
                  incident.approval.adminLabel || "admin"
                }`
              : "Not approved"}
          </strong>

          <span>Verification</span>
          <strong>
            {incident.verification?.passed === true
              ? "Passed"
              : "Not passed"}
          </strong>

          {isProcessCrash && (
            <>
              <span>PM2 restart verification</span>
              <strong>
                {restartPassed
                  ? "Passed"
                  : "Waiting for verified PM2 restart"}
              </strong>
            </>
          )}
        </div>

        {isReviewOnly && (
          <div className="safety-note">
            <Info size={17} />
            <span>
              Validation review only: the invalid GPS update
              was rejected and the last confirmed location
              was preserved. Admin approval and explicit validation
              recovery are required; no worker restart is needed.
            </span>
          </div>
        )}

        {isProcessCrash && !restartPassed && (
          <div className="safety-note">
            <AlertTriangle size={17} />
            <span>
              PM2 restart verification must pass before the
              backend allows this incident to be approved.
            </span>
          </div>
        )}

        <div className="heading-actions">
          {APPROVAL_STATUSES.includes(incident.status) &&
            (!isProcessCrash || restartPassed) &&
            actionButton(
              incident,
              "queue",
              "Request approval"
            )}

          {incident.status === "awaiting_approval" && (
              <>
                {(!isProcessCrash || restartPassed) && actionButton(
                  incident,
                  "approve",
                  isReviewOnly ? "Approve validation" : "Approve recovery",
                  true
                )}

                {actionButton(
                  incident,
                  "reject",
                  "Reject"
                )}
              </>
            )}

          {incident.status === "approved" &&
            (!isProcessCrash || restartPassed) &&
            actionButton(
              incident,
              "repair",
              isReviewOnly ? "Execute Validation Recovery" : "Execute repair",
              true
            )}

          {["recovering", "verifying"].includes(
            incident.status
          ) && (
            <Badge tone="amber">
              Recovery in progress
            </Badge>
          )}

          {incident.status === "recovered" && incident.verification?.passed === true && (
            <Badge tone="green">
              Verification passed
            </Badge>
          )}

          {incident.status === "rejected" && (
            <Badge tone="red">Rejected</Badge>
          )}

          {isReviewOnly && (
            <Badge tone="blue">
              Validation review
            </Badge>
          )}
        </div>
      </article>
    );
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">
            ADMIN-CONTROLLED ACTIONS
          </div>

          <h1>Manual Recovery</h1>

          <p>
            Review incidents, request approval, approve or
            reject recovery, and explicitly execute supported
            repairs.
          </p>
        </div>

        <button
          type="button"
          className="button button-secondary"
          onClick={refresh}
          disabled={Boolean(busy) || loading}
        >
          <RefreshCw size={15} />
          Refresh
        </button>
      </div>

      <div className="safety-banner">
        <ShieldCheck size={20} />

        <div>
          <strong>
            Approval and repair are separate actions
          </strong>

          <span>
            Diagnosis is advisory. Only an authorized admin
            may approve recovery. The approving admin must
            separately execute the repair. The backend
            verifies the result before marking an incident
            recovered.
          </span>
        </div>
      </div>

      {notice && (
        <div
          className={`notice ${
            notice.ok ? "" : "notice-error"
          }`}
        >
          {notice.ok ? (
            <CheckCircle2 size={18} />
          ) : (
            <AlertTriangle size={18} />
          )}

          <div>
            <strong>
              {notice.ok
                ? "Recovery action successful"
                : "Action failed"}
            </strong>

            <span>{notice.text}</span>
          </div>
        </div>
      )}

      {error && (
        <div className="notice notice-error">
          <AlertTriangle size={18} />

          <div>
            <strong>Recovery API unavailable</strong>
            <span>{String(error)}</span>
          </div>
        </div>
      )}

      <div className="metric-grid">
        <div className="metric-card">
          <div className="metric-label">
            Awaiting approval
          </div>
          <div className="metric-value">
            {awaitingApproval}
          </div>
          <div className="metric-note">
            Recovery decisions required
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-label">Approved</div>
          <div className="metric-value">{approved}</div>
          <div className="metric-note">
            Ready for manual execution
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-label">
            Recovering / verifying
          </div>
          <div className="metric-value">
            {recovering}
          </div>
          <div className="metric-note">
            Backend recovery lifecycle
          </div>
        </div>

        <div className="metric-card">
          <div className="metric-label">
            Verified recovered
          </div>
          <div className="metric-value">
            {recovered}
          </div>
          <div className="metric-note">
            Verification passed
          </div>
        </div>
      </div>

      <div className="section-title">
        <div>
          <h2>Incidents requiring recovery or review</h2>
          <p>
            {supported.length} incidents ·{" "}
            {recoveryIncidents.length} execution-capable ·{" "}
            {validationIncidents.length} validation-only
          </p>
        </div>
      </div>

      <div className="service-list">
        {loading && !data && (
          <div className="panel">
            <p className="muted-small">
              Loading recovery incidents...
            </p>
          </div>
        )}

        {!loading &&
          !error &&
          supported.map(renderIncident)}

        {!loading && !error && supported.length === 0 && (
          <div className="panel">
            <p className="muted-small">
              No supported incidents found. Inject a controlled
              scenario in Chaos Lab to create a test incident.
            </p>
          </div>
        )}
      </div>

      <div className="safety-note">
        Invalid tracking data requires approved validation recovery,
        without a worker restart. Process crashes require
        verified PM2 restart evidence. All supported recovery
        actions remain admin-approved and backend-verified.
      </div>
    </>
  );
}
