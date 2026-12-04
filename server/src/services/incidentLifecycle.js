

const Incident = require("../models/Incident");
const { diagnoseIncident } = require("./diagnosisClient");

const OPEN_STATUSES = [
  "detected",
  "diagnosing",
  "awaiting_approval",
  "approved",
  "recovering",
  "verifying",
  "degraded",
];

const IN_PROGRESS_STATUSES = [
  "detected",
  "diagnosing",
  "awaiting_approval",
  "approved",
  "recovering",
  "verifying",
];

const ALLOWED_TRANSITIONS = {
  detected: ["diagnosing", "awaiting_approval", "degraded", "failed"],
  diagnosing: ["awaiting_approval", "recovering", "degraded", "failed"],
  awaiting_approval: [],
  // approved: ["diagnosing", "recovering", "degraded", "failed"],
  approved: ["recovering", "degraded", "failed"],
  recovering: ["verifying", "degraded", "failed"],
  verifying: ["recovered", "recovering", "degraded", "failed"],
  degraded: ["diagnosing", "awaiting_approval", "failed"],
  failed: ["awaiting_approval"],
  rejected: [],
  recovered: [],
};

function createError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function addTimeline(incident, status, note, at = new Date()) {
  incident.timeline.push({
    status,
    at,
    note: note || "",
  });
}

function validateAdmin(admin) {
  if (!admin || !admin.adminId) {
    throw createError("Authenticated admin identity is required.", 401);
  }

  if (admin.adminRole !== "admin") {
    throw createError("Only an admin can make this decision.", 403);
  }

  return {
    adminId: String(admin.adminId),
    adminRole: "admin",
    adminLabel: admin.adminLabel || "",
  };
}

// --------------------------------------------------
// PYTHON + AI DIAGNOSIS
// --------------------------------------------------

async function runIncidentDiagnosis(incident) {
  try {
    const result = await diagnoseIncident(incident);

    if (!result || String(result.incident_id) !== String(incident._id)) {
      throw new Error("Diagnosis service returned an invalid incident ID.");
    }

    const allowedSeverity = ["low", "medium", "high", "critical"];

    incident.rootCause = result.root_cause || incident.rootCause;
    incident.diagnosis =
      result.explanation || result.root_cause || incident.diagnosis;

    incident.recoveryAction =
      result.recommended_action || incident.recoveryAction;

    if (allowedSeverity.includes(result.severity)) {
      incident.severity = result.severity;
    }

    // incident.diagnosisDetails = {
    //   status: "completed",
    //   confidence:
    //     typeof result.confidence === "number"
    //       ? Math.max(0, Math.min(1, result.confidence))
    //       : null,
    //   recommendedAction: result.recommended_action || "",
    //   explanation: result.explanation || "",
    //   evidenceSummary: Array.isArray(result.evidence_summary)
    //     ? result.evidence_summary
    //     : [],
    //   aiRecommendation: result.ai_recommendation || null,
    //   diagnosedAt: new Date(),
    // };
       incident.diagnosisDetails = {
      status: "completed",
      confidence:
        typeof result.confidence === "number"
          ? Math.max(0, Math.min(1, result.confidence))
          : null,
      recommendedAction: result.recommended_action || "",
      explanation: result.explanation || "",
      evidenceSummary: Array.isArray(result.evidence_summary)
        ? result.evidence_summary
        : [],
      diagnosisSource: result.diagnosis_source || "python_rules",
      aiStatus: result.ai_status || "not_configured",
      aiModel: result.ai_model || "",
      aiRecommendation: result.ai_recommendation || "",
      aiError: result.ai_error || "",
      diagnosedAt: new Date(),
    };
    incident.actions.push({
      name: "python_ai_diagnosis",
      at: new Date(),
      ok: true,
      detail: "Python diagnosis completed successfully.",
    });

    await incident.save();

    return incident;
  } catch (error) {
    console.error(
      `Diagnosis failed for incident ${incident._id}:`,
      error.message
    );

    // incident.diagnosisDetails = {
    //   status: "unavailable",
    //   confidence: null,
    //   recommendedAction: "",
    //   explanation: "",
    //   evidenceSummary: [],
    //   aiRecommendation: null,
    //   diagnosedAt: new Date(),
    // };
        incident.diagnosisDetails = {
      status: "unavailable",
      confidence: null,
      recommendedAction: "",
      explanation: "",
      evidenceSummary: [],
      diagnosisSource: "unavailable",
      aiStatus: "error",
      aiModel: "",
      aiRecommendation: "",
      aiError: error.message || "Diagnosis service unavailable.",
      diagnosedAt: new Date(),
    };


    incident.actions.push({
      name: "python_ai_diagnosis",
      at: new Date(),
      ok: false,
      detail: error.message || "Diagnosis service unavailable.",
    });

    try {
      await incident.save();
    } catch (saveError) {
      console.error(
        "Could not save diagnosis failure:",
        saveError.message
      );
    }

    // Diagnosis failure must not block the admin approval workflow.
    return incident;
  }
}

// --------------------------------------------------
// OPEN INCIDENT
// --------------------------------------------------

async function openIncident({
  incidentType,
  service,
  severity = "medium",
  source = "monitor",
  scenario = null,
  runId = null,
  orderId = null,
  routeKey = null,
  customerScope = null,
  customerVisible = false,
  faultStartedAt = null,
  diagnosis = "Diagnosis pending",
  evidence = {},
}) {
  if (!incidentType || !service) {
    throw createError("incidentType and service are required.");
  }

  const now = new Date();

  const faultAt = faultStartedAt
    ? new Date(faultStartedAt)
    : now;

  if (Number.isNaN(faultAt.getTime())) {
    throw createError("Invalid faultStartedAt date.");
  }

  return Incident.create({
    incidentType,
    service,
    severity,
    source,
    scenario,
    runId,
    orderId,
    routeKey,
    customerScope: customerScope || (orderId ? "order" : "internal"),
    customerVisible: Boolean(customerVisible),
    status: "detected",
    diagnosis,
    detectedAt: now,
    faultStartedAt: faultAt,
    detectionTimeMs: Math.max(0, now - faultAt),
    evidence,
    timeline: [
      {
        status: "detected",
        at: now,
        note: diagnosis,
      },
    ],
  });
}

// --------------------------------------------------
// GENERAL INCIDENT TRANSITION
// --------------------------------------------------

async function transition(incidentId, status, opts = {}) {
  const incident = await Incident.findById(incidentId);

  if (!incident) {
    throw createError("Incident not found.", 404);
  }

  const validStatuses =
    Incident.schema.path("status").enumValues;

  if (!validStatuses.includes(status)) {
    throw createError(`Invalid incident status: ${status}`);
  }

  if (["approved", "rejected"].includes(status)) {
    throw createError(
      "Use approveIncident() or rejectIncident() for admin decisions.",
      403
    );
  }

  const changed = incident.status !== status;

  if (
    changed &&
    !ALLOWED_TRANSITIONS[incident.status]?.includes(status)
  ) {
    throw createError(
      `Transition from '${incident.status}' to '${status}' is not allowed.`,
      409
    );
  }

  if (["recovering", "verifying", "recovered"].includes(status)) {
    if (
      incident.approval?.decision !== "approved" ||
      !incident.approval?.adminId ||
      incident.approval?.adminRole !== "admin"
    ) {
      throw createError(
        "Explicit admin approval is required before recovery can execute.",
        403
      );
    }
  }

  if (
    status === "recovered" &&
    (
      incident.status !== "verifying" ||
      opts.verification?.passed !== true
    )
  ) {
    throw createError(
      "An incident can only be marked recovered after successful verification."
    );
  }

  const now = new Date();

  incident.status = status;

  if (status === "awaiting_approval" && changed) {
    incident.approval = null;
    incident.resolvedAt = null;
    incident.recoveredAt = null;
    incident.recoveryTimeMs = null;

    incident.verification = {
      passed: null,
      at: null,
      detail: "",
    };
  }

  if (opts.rootCause) {
    incident.rootCause = opts.rootCause;
    incident.diagnosis = opts.rootCause;
  }

  if (opts.diagnosis) {
    incident.diagnosis = opts.diagnosis;
  }

  if (opts.evidence) {
    incident.evidence = {
      ...(incident.evidence || {}),
      ...opts.evidence,
    };

    incident.markModified("evidence");
  }

  if (opts.action) {
    incident.actions.push({
      ...opts.action,
      at: now,
    });

    incident.recoveryAction =
      opts.action.detail || opts.action.name;
  }

  if (opts.retry) {
    incident.retryCount += 1;
  }

  if (opts.verification) {
    incident.verification = {
      ...opts.verification,
      at: now,
    };
  }

  if (status === "recovered") {
    incident.recoveredAt = now;
    incident.recoveryTimeMs = Math.max(
      0,
      now - incident.detectedAt
    );
  }

  if (["recovered", "failed"].includes(status)) {
    incident.resolvedAt = now;
  }

  if (status === "degraded") {
    incident.resolvedAt = null;
  }

  if (changed) {
    addTimeline(incident, status, opts.note, now);
  }

  await incident.save();

  // Run diagnosis whenever an incident enters diagnosing.
  // Retry if a previous diagnosis was unavailable or pending.
  if (
    status === "diagnosing" &&
    incident.diagnosisDetails?.status !== "completed"
  ) {
    await runIncidentDiagnosis(incident);
  }

  return incident;
}

// --------------------------------------------------
// ADMIN APPROVAL — ATOMIC UPDATE
// --------------------------------------------------

async function approveIncident(incidentId, admin, reason = "") {
  const identity = validateAdmin(admin);
  const now = new Date();

  const decision = {
    decision: "approved",
    ...identity,
    reason: String(reason).trim(),
    at: now,
  };

  const incident = await Incident.findOneAndUpdate(
    {
      _id: incidentId,
      status: "awaiting_approval",
    },
    {
      $set: {
        approval: decision,
        status: "approved",
      },
      $push: {
        approvalHistory: decision,
        timeline: {
          status: "approved",
          at: now,
          note: `Recovery approved by admin ${identity.adminId}. ${decision.reason}`,
        },
      },
    },
    {
      new: true,
      runValidators: true,
    }
  );

  if (!incident) {
    const existing = await Incident.findById(incidentId);

    if (!existing) {
      throw createError("Incident not found.", 404);
    }

    throw createError(
      `Incident cannot be approved from status '${existing.status}'.`,
      409
    );
  }

  return incident;
}

// --------------------------------------------------
// ADMIN REJECTION — ATOMIC UPDATE
// --------------------------------------------------

async function rejectIncident(incidentId, admin, reason) {
  const identity = validateAdmin(admin);

  if (!reason || !String(reason).trim()) {
    throw createError("A rejection reason is required.");
  }

  const now = new Date();

  const decision = {
    decision: "rejected",
    ...identity,
    reason: String(reason).trim(),
    at: now,
  };

  const incident = await Incident.findOneAndUpdate(
    {
      _id: incidentId,
      status: "awaiting_approval",
    },
    {
      $set: {
        approval: decision,
        status: "rejected",
        resolvedAt: now,
      },
      $push: {
        approvalHistory: decision,
        timeline: {
          status: "rejected",
          at: now,
          note: `Recovery rejected by admin ${identity.adminId}. ${decision.reason}`,
        },
      },
    },
    {
      new: true,
      runValidators: true,
    }
  );

  if (!incident) {
    const existing = await Incident.findById(incidentId);

    if (!existing) {
      throw createError("Incident not found.", 404);
    }

    throw createError(
      `Incident cannot be rejected from status '${existing.status}'.`,
      409
    );
  }

  return incident;
}

module.exports = {
  OPEN_STATUSES,
  IN_PROGRESS_STATUSES,
  openIncident,
  transition,
  approveIncident,
  rejectIncident,
};
