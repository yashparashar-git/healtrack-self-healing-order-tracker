const express = require("express");
const mongoose = require("mongoose");
const Incident = require("../models/Incident");
const authMiddleware = require("../middleware/authMiddleware");
const adminMiddleware = require("../middleware/adminMiddleware");
const { diagnoseIncident } = require("../services/diagnosisClient");  

const {
  configureRoutingChaos,
  getCircuitStatus: getOsrmCircuitStatus,
  getRoadRouteWithHealing,
  recoverRoutingManually,
} = require("../services/osrmService");

const {
  transition,
  approveIncident,
  rejectIncident,
} = require("../services/incidentLifecycle");

const Order = require("../models/Order");
const ChaosRun = require("../models/ChaosRun");
const sim = require("../services/riderSimulation");
const trackingHealer = require("../services/trackingHealer");

const {
  recoverDatabaseManually,
} = require("../services/databaseRecover");

const { isSupervised } = require("../services/chaosRunner");
const {
  chaosEnabled,
  requireChaosAccess,
} = require("../middleware/chaosGuard");

const router = express.Router();

router.use(authMiddleware, adminMiddleware);

const VALID_FAILURE_MODES = ["off", "once", "always"];

function isValidCoordinates(point) {
  return Boolean(
    point &&
    typeof point.latitude === "number" &&
    typeof point.longitude === "number" &&
    Number.isFinite(point.latitude) &&
    Number.isFinite(point.longitude) &&
    point.latitude >= -90 &&
    point.latitude <= 90 &&
    point.longitude >= -180 &&
    point.longitude <= 180
  );
}

function getRouteReliability(route) {
  return {
    source: route.source || "unknown",
    degraded: Boolean(route.degraded),
    attempts: route.attempts || 0,
    recoveryTimeMs: route.recoveryTimeMs || 0,
    message: route.message || "",
    circuit: route.circuit || getOsrmCircuitStatus(),
  };
}

async function checkDatabase() {
  if (mongoose.connection.readyState !== 1) {
    return {
      status: "unavailable",
      latencyMs: null,
    };
  }

  const startedAt = Date.now();

  try {
    const result = await Promise.race([
      mongoose.connection.db.admin().ping(),
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error("Database ping timeout")),
          3000
        )
      ),
    ]);

    return {
      status: result?.ok === 1 ? "healthy" : "degraded",
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    return {
      status: "unavailable",
      latencyMs: null,
      error: error.message,
    };
  }
}

function average(values) {
  const numbers = values.filter(Number.isFinite);

  if (!numbers.length) {
    return null;
  }

  return Math.round(
    numbers.reduce((sum, value) => sum + value, 0) /
    numbers.length
  );
}

async function computeMetrics() {
  const [byStatus, timings] = await Promise.all([
    Incident.aggregate([
      {
        $group: {
          _id: "$status",
          count: { $sum: 1 },
        },
      },
    ]),
    Incident.find(
      {},
      {
        detectionTimeMs: 1,
        recoveryTimeMs: 1,
        retryCount: 1,
        status: 1,
      }
    ).lean(),
  ]);

  const counts = {
    detected: 0,
    diagnosing: 0,
    awaiting_approval: 0,
    approved: 0,
    rejected: 0,
    recovering: 0,
    verifying: 0,
    recovered: 0,
    degraded: 0,
    failed: 0,
  };

  byStatus.forEach((row) => {
    if (Object.prototype.hasOwnProperty.call(counts, row._id)) {
      counts[row._id] = row.count;
    }
  });

  const total = Object.values(counts).reduce(
    (sum, value) => sum + value,
    0
  );

  const active =
    counts.detected +
    counts.diagnosing +
    counts.awaiting_approval +
    counts.approved +
    counts.recovering +
    counts.verifying;

  const resolved =
    counts.recovered +
    counts.degraded +
    counts.failed;

  return {
    totalIncidents: total,
    activeIncidents: active,
    recovering: counts.recovering,
    successfulRecoveries: counts.recovered,
    degradedIncidents: counts.degraded,
    failedIncidents: counts.failed,
    byStatus: counts,

    successRate:
      resolved === 0
        ? null
        : Number(
            ((counts.recovered / resolved) * 100).toFixed(1)
          ),

    recoveryRate:
      total === 0
        ? 0
        : Number(
            ((counts.recovered / total) * 100).toFixed(2)
          ),

    avgTtdMs: average(
      timings.map((item) => item.detectionTimeMs)
    ),

    avgTtrMs: average(
      timings
        .filter((item) => item.status === "recovered")
        .map((item) => item.recoveryTimeMs)
    ),

    totalRetries: timings.reduce(
      (sum, item) => sum + (item.retryCount || 0),
      0
    ),

    definitions: {
      ttd: "Time to detect = detectedAt - faultStartedAt.",
      ttr: "Time to recover = recoveredAt - detectedAt, only for verified recoveries.",
      successRate:
        "recovered / (recovered + degraded + failed). In-progress incidents are excluded.",
    },
  };
}

// --------------------------------------------------
// RELIABILITY OVERVIEW
// --------------------------------------------------

router.get("/overview", async (req, res) => {
  try {
    const [database, metrics, trackedOrders] =
      await Promise.all([
        checkDatabase(),
        computeMetrics(),
        Order.countDocuments({
          "tracking.simulationActive": true,
          status: { $ne: "Delivered" },
        }),
      ]);

    const routingCircuit = getOsrmCircuitStatus();
    const monitor = trackingHealer.getMonitorStatus();
    const workerCount = sim.listWorkerIds().length;

    return res.json({
      success: true,

      services: {
        api: "healthy",
        database: database.status,
        databaseLatencyMs: database.latencyMs,

        routingCircuit: routingCircuit.circuitState,

        routing: {
          circuitState: routingCircuit.circuitState,
          failureMode: routingCircuit.failureMode,
          status:
            routingCircuit.circuitState === "CLOSED"
              ? "healthy"
              : routingCircuit.circuitState === "HALF_OPEN"
                ? "probing"
                : "degraded",
        },

        selfHealingCircuit: routingCircuit.circuitState,

        tracking: {
          activeDeliveries: trackedOrders,
          workersRunning: workerCount,
          status:
            trackedOrders === workerCount
              ? "healthy"
              : "degraded",
        },

        healingEngine: {
          status: monitor.running ? "running" : "stopped",
          ...monitor,
        },

        supervisor: {
          status: isSupervised() ? "pm2" : "not_supervised",
          pmId: process.env.pm_id ?? null,
          pid: process.pid,
          uptimeSeconds: Math.floor(process.uptime()),
        },

        chaosLab: chaosEnabled(),
      },

      circuit: routingCircuit,
      metrics,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Reliability overview error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load reliability overview",
    });
  }
});

// --------------------------------------------------
// RIDER TRACKING PANEL
// --------------------------------------------------

router.get("/tracking", async (req, res) => {
  try {
    const orders = await Order.find({
      $or: [
        { "tracking.simulationActive": true },
        {
          updatedAt: {
            $gte: new Date(Date.now() - 10 * 60 * 1000),
          },
        },
      ],
    })
      .sort({ updatedAt: -1 })
      .limit(10);

    const riders = await Promise.all(
      orders.map(async (order) => ({
        orderId: order._id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        status: order.status,

        location: {
          latitude: order.location?.latitude,
          longitude: order.location?.longitude,
        },

        routeProgress: order.routeProgress || 0,
        routePoints: order.routeCoordinates?.length || 0,
        worker: sim.getWorker(order._id),

        tracking: await trackingHealer.getTrackingState(order),
      }))
    );

    return res.json({
      success: true,
      riders,
    });
  } catch (error) {
    console.error("Tracking panel error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load rider tracking",
    });
  }
});

// --------------------------------------------------
// GET INCIDENTS
// --------------------------------------------------

router.get("/incidents", async (req, res) => {
  try {
    const limit = Math.min(
      Math.max(Number(req.query.limit) || 100, 1),
      200
    );

    const incidents = await Incident.find()
      .sort({ detectedAt: -1 })
      .limit(limit)
      .lean();

    return res.json({
      success: true,
      count: incidents.length,
      incidents,
    });
  } catch (error) {
    console.error("Load incidents error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load incidents",
    });
  }
});

// --------------------------------------------------
// GET ONE INCIDENT
// --------------------------------------------------

router.get("/incidents/:id", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid incident ID",
      });
    }

    const incident = await Incident.findById(req.params.id).lean();

    if (!incident) {
      return res.status(404).json({
        success: false,
        message: "Incident not found",
      });
    }

    return res.json({
      success: true,
      incident,
    });
  } catch (error) {
    console.error("Get incident error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load incident",
    });
  }
});

// --------------------------------------------------
// RUN PYTHON + AI INCIDENT DIAGNOSIS
// --------------------------------------------------

router.post("/incidents/:id/diagnose", async (req, res) => {
  let incident = null;

  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid incident ID",
      });
    }

    incident = await Incident.findById(id);

    if (!incident) {
      return res.status(404).json({
        success: false,
        message: "Incident not found",
      });
    }

    // const blockedStatuses = [
    //   "recovering",
    //   "verifying",
    //   "recovered",
    //   "rejected",
    // ];

    // if (blockedStatuses.includes(incident.status)) {
    //   return res.status(409).json({
    //     success: false,
    //     message: `Diagnosis cannot run while incident status is '${incident.status}'.`,
    //   });
    // }

const allowedDiagnosisStatuses = [
  "detected",
  "diagnosing",
  "degraded",
  "failed",
];

if (!allowedDiagnosisStatuses.includes(incident.status)) {
  return res.status(409).json({
    success: false,
    message: `Diagnosis cannot run while incident status is '${incident.status}'.`,
  });
}

if (incident.diagnosisDetails?.status === "completed") {
  return res.status(409).json({
    success: false,
    message: "Diagnosis has already been completed for this incident.",
    incident,
  });
}

    // Call the Python diagnosis service.
    const result = await diagnoseIncident(incident);

    const validSeverities = [
      "low",
      "medium",
      "high",
      "critical",
    ];

    const confidence = Number(result.confidence);

    const evidenceSummary = Array.isArray(result.evidence_summary)
      ? result.evidence_summary.map(String)
      : Array.isArray(result.evidenceSummary)
        ? result.evidenceSummary.map(String)
        : [];

    // Save the diagnosis without changing the incident lifecycle.
    incident.rootCause = String(result.root_cause || "");

    incident.diagnosis = String(
      result.explanation ||
      result.root_cause ||
      "Diagnosis completed"
    );

    if (validSeverities.includes(result.severity)) {
      incident.severity = result.severity;
    }

    incident.diagnosisDetails = {
      status: "completed",

      confidence:
        Number.isFinite(confidence)
          ? Math.min(1, Math.max(0, confidence))
          : null,

      recommendedAction: String(
        result.recommended_action || ""
      ),

      explanation: String(
        result.explanation || ""
      ),

      evidenceSummary,

      diagnosisSource: String(
        result.diagnosis_source || "python_rules"
      ),

      aiStatus: String(
        result.ai_status || "not_configured"
      ),

      aiModel: String(
        result.ai_model || ""
      ),

      aiRecommendation: String(
        result.ai_recommendation || ""
      ),

      aiError: String(
        result.ai_error || ""
      ),

      diagnosedAt: new Date(),
    };

    incident.actions.push({
      name: "python_ai_diagnosis_completed",
      ok: true,
      detail: `Source: ${incident.diagnosisDetails.diagnosisSource}; AI status: ${incident.diagnosisDetails.aiStatus}`,
    });

    await incident.save();

    return res.json({
      success: true,
      message: "Incident diagnosis completed and saved.",
      incident,
      diagnosis: result,
    });
  } catch (error) {
    console.error("Incident diagnosis error:", error);

    // Record service failure without pretending diagnosis succeeded.
    if (incident) {
      try {
        incident.diagnosisDetails = {
          ...(incident.diagnosisDetails?.toObject?.() || {}),
          status: "unavailable",
          aiStatus: "error",
          aiError: error.message || "Diagnosis service unavailable",
          diagnosedAt: new Date(),
        };

        incident.actions.push({
          name: "python_ai_diagnosis_failed",
          ok: false,
          detail: error.message || "Diagnosis service unavailable",
        });

        await incident.save();
      } catch (saveError) {
        console.error(
          "Unable to save diagnosis failure:",
          saveError
        );
      }
    }

    return res.status(502).json({
      success: false,
      message: error.message || "Diagnosis service unavailable",
    });
  }
});
// --------------------------------------------------
// ROUTING CHAOS CONFIGURATION
// --------------------------------------------------

function configureChaos(req, res) {
  try {
    const { failureMode, durationMs } = req.body || {};

    if (!VALID_FAILURE_MODES.includes(failureMode)) {
      return res.status(400).json({
        success: false,
        message: "failureMode must be off, once, or always",
      });
    }

    const state = configureRoutingChaos(failureMode, {
      durationMs,
    });

    return res.json({
      success: true,
      message: `Routing Chaos Lab mode set to: ${failureMode}`,
      state: state || getOsrmCircuitStatus(),
    });
  } catch (error) {
    console.error("Routing chaos config error:", error);

    return res.status(500).json({
      success: false,
      message:
        error.message || "Unable to configure routing Chaos Lab",
    });
  }
}

router.post(
  "/routing/chaos/config",
  requireChaosAccess,
  configureChaos
);

router.post(
  "/chaos/config",
  requireChaosAccess,
  configureChaos
);

// --------------------------------------------------
// TEST OSRM ROUTING
// --------------------------------------------------

async function testRoute(req, res) {
  try {
    const { origin, destination } = req.body || {};

    if (
      !isValidCoordinates(origin) ||
      !isValidCoordinates(destination)
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Valid origin and destination are required. Each must contain numeric latitude and longitude.",
      });
    }

    const route = await getRoadRouteWithHealing(
      origin,
      destination
    );

    return res.json({
      success: true,
      test: "osrm-self-healing-routing",

      result: {
        distanceMeters: route.distanceMeters,
        durationSeconds: route.durationSeconds,
        coordinates: route.coordinates,
        steps: route.steps,
        source: route.source,
        degraded: route.degraded,
        attempts: route.attempts,
        recoveryTimeMs: route.recoveryTimeMs,
        message: route.message,
      },

      reliability: getRouteReliability(route),
      circuit: getOsrmCircuitStatus(),
    });
  } catch (error) {
    console.error("Routing test error:", error);

    return res.status(error.statusCode || 502).json({
      success: false,
      test: "osrm-self-healing-routing",
      message: error.message || "Routing test failed",
      attempts: error.attempts || 0,
      reliability: error.reliability || null,
      circuit: getOsrmCircuitStatus(),
    });
  }
}

router.post(
  "/routing/test-route",
  requireChaosAccess,
  testRoute
);

router.post(
  "/chaos/test-route",
  requireChaosAccess,
  testRoute
);

// --------------------------------------------------
// GET ROUTING CIRCUIT STATE
// --------------------------------------------------

function getRoutingState(req, res) {
  try {
    return res.json({
      success: true,
      service: "osrm-routing-service",
      ...getOsrmCircuitStatus(),
    });
  } catch (error) {
    console.error("Routing state error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to get routing service state",
    });
  }
}

router.get("/routing/state", getRoutingState);
router.get("/chaos/state", getRoutingState);

// --------------------------------------------------
// CHAOS HISTORY
// --------------------------------------------------

router.get("/chaos-history", async (req, res) => {
  try {
    const runs = await ChaosRun.find()
      .sort({ startedAt: -1 })
      .limit(20)
      .lean();

    return res.json({
      success: true,
      runs,
    });
  } catch (error) {
    console.error("Chaos history error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to load Chaos Lab history",
    });
  }
});

// --------------------------------------------------
// MANUAL RECOVERY LOCK
// --------------------------------------------------

const manualRecoveriesInProgress = new Set();

function parseRouteKey(routeKey) {
  if (typeof routeKey !== "string") {
    return null;
  }

  const values = routeKey.split(",").map(Number);

  if (
    values.length !== 4 ||
    !values.every(Number.isFinite)
  ) {
    return null;
  }

  const [
    originLongitude,
    originLatitude,
    destinationLongitude,
    destinationLatitude,
  ] = values;

  const origin = {
    longitude: originLongitude,
    latitude: originLatitude,
  };

  const destination = {
    longitude: destinationLongitude,
    latitude: destinationLatitude,
  };

  if (
    !isValidCoordinates(origin) ||
    !isValidCoordinates(destination)
  ) {
    return null;
  }

  return {
    origin,
    destination,
  };
}

// --------------------------------------------------
// REQUEST APPROVAL
// --------------------------------------------------

router.post("/incidents/:id/request-approval", async (req, res) => {
  try {
    const { id } = req.params;

    const {
      reason = "Admin requested manual recovery review",
    } = req.body || {};

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid incident ID",
      });
    }

    const incident = await Incident.findById(id);

    if (!incident) {
      return res.status(404).json({
        success: false,
        message: "Incident not found",
      });
    }

    const supportedTypes = [
      "rider_tracking_stale",
      "external_route_service_failure",
      "database_operation_failure",
      "invalid_tracking_data",
      "api_process_crash",
    ];

    if (!supportedTypes.includes(incident.incidentType)) {
      return res.status(409).json({
        success: false,
        message:
          "Approval workflow is not supported for this incident type.",
      });
    }

    if (incident.status === "awaiting_approval") {
      return res.json({
        success: true,
        alreadyRequested: true,
        message: "Incident is already waiting for admin approval.",
        incident,
      });
    }

    const allowedSourceStatuses = [
      "detected",
      "diagnosing",
      "degraded",
      "failed",
    ];

    if (!allowedSourceStatuses.includes(incident.status)) {
      return res.status(409).json({
        success: false,
        message:
          `Cannot request approval from status '${incident.status}'.`,
      });
    }

    const updatedIncident = await transition(
      id,
      "awaiting_approval",
      {
        action: {
          name: "Manual recovery approval requested",
          ok: true,
          detail: reason,
        },

        evidence: {
          requestedBy: req.user.userId,
          requestedByRole: req.user.role,
          approvalRequestReason: reason,
        },

        note: "Incident submitted for manual recovery approval.",
      }
    );

    return res.json({
      success: true,
      message:
        "Incident submitted for admin approval. Recovery has NOT started.",
      incident: updatedIncident,
    });
  } catch (error) {
    console.error("Request approval error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Unable to request approval",
    });
  }
});
// --------------------------------------------------
// ADMIN APPROVAL
// --------------------------------------------------

router.post("/incidents/:id/approve", async (req, res) => {
  try {
    const { id } = req.params;
    const { reason = "" } = req.body || {};

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid incident ID",
      });
    }

    const incident = await Incident.findById(id);

    if (!incident) {
      return res.status(404).json({
        success: false,
        message: "Incident not found",
      });
    }

    const supportedApprovalTypes = [
      "rider_tracking_stale",
      "external_route_service_failure",
      "database_operation_failure",
      "invalid_tracking_data",
      "api_process_crash",
    ];

    if (!supportedApprovalTypes.includes(incident.incidentType)) {
      return res.status(409).json({
        success: false,
        message: "Approval workflow is not supported for this incident type.",
      });
    }

    if (
      incident.incidentType === "api_process_crash" &&
      incident.evidence?.restartVerification?.passed !== true
    ) {
      return res.status(409).json({
        success: false,
        message:
          "PM2 startup verification must pass before this incident can be approved.",
        verification: incident.evidence?.restartVerification || null,
      });
    }

    const admin = {
      adminId: req.user.userId,
      adminRole: req.user.role,
      adminLabel: req.user.name,
    };

    const updatedIncident = await approveIncident(
      id,
      admin,
      reason
    );

    return res.json({
      success: true,
      message: "Incident approved. Recovery has NOT started yet.",
      incident: updatedIncident,
    });
  } catch (error) {
    console.error("Incident approval error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Unable to approve incident",
    });
  }
});

// --------------------------------------------------
// ADMIN REJECTION
// --------------------------------------------------

router.post("/incidents/:id/reject", async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body || {};

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid incident ID",
      });
    }

    const admin = {
      adminId: req.user.userId,
      adminRole: req.user.role,
      adminLabel: req.user.name,
    };

    const updatedIncident = await rejectIncident(
      id,
      admin,
      reason
    );

    return res.json({
      success: true,
      message: "Incident rejected. No recovery was executed.",
      incident: updatedIncident,
    });
  } catch (error) {
    console.error("Incident rejection error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Unable to reject incident",
    });
  }
});

// --------------------------------------------------
// EXPLICIT ADMIN RECOVERY EXECUTION
// --------------------------------------------------

router.post(
  "/incidents/:id/execute-recovery",
  async (req, res) => {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        recovered: false,
        message: "Invalid incident ID",
      });
    }

    if (manualRecoveriesInProgress.has(id)) {
      return res.status(409).json({
        success: false,
        recovered: false,
        message: "Recovery is already running for this incident.",
      });
    }

    manualRecoveriesInProgress.add(id);

    try {
      const incident = await Incident.findById(id);

      if (!incident) {
        return res.status(404).json({
          success: false,
          recovered: false,
          message: "Incident not found",
        });
      }

      // Only an approved incident can enter recovery execution.
      if (
        incident.status !== "approved" ||
        incident.approval?.decision !== "approved" ||
        !incident.approval?.adminId ||
        incident.approval?.adminRole !== "admin"
      ) {
        return res.status(403).json({
          success: false,
          recovered: false,
          message:
            "Explicit admin approval is required before recovery execution.",
        });
      }

      // Only the admin who approved this incident may execute it.
      if (
        String(incident.approval.adminId) !==
        String(req.user.userId)
      ) {
        return res.status(403).json({
          success: false,
          recovered: false,
          message:
            "Only the approving admin can execute this recovery.",
        });
      }

      const recoveryAdmin = {
        adminId: req.user.userId,
        adminRole: req.user.role,
        adminLabel: req.user.name,
      };

      // --------------------------------------------------
      // DATABASE RECOVERY
      // --------------------------------------------------

      if (incident.incidentType === "database_operation_failure") {
        const result = await recoverDatabaseManually(
          id,
          recoveryAdmin
        );

        const verified =
          result?.status === "recovered" &&
          result?.verification?.passed === true;

        if (!verified) {
          return res.status(422).json({
            success: false,
            recovered: false,
            message: "Database recovery could not be verified.",
            result,
          });
        }

        return res.json({
          success: true,
          recovered: true,
          message: "Database recovery successfully verified.",
          result,
        });
      }

      // --------------------------------------------------
      // RIDER TRACKING RECOVERY
      // --------------------------------------------------

      if (incident.incidentType === "rider_tracking_stale") {
        const result =
          await trackingHealer.recoverTrackingManually(
            id,
            recoveryAdmin
          );

        const verified =
          result?.status === "recovered" &&
          result?.verification?.passed === true;

        if (!verified) {
          return res.status(422).json({
            success: false,
            recovered: false,
            message: "Tracking recovery could not be verified.",
            result,
          });
        }

        return res.json({
          success: true,
          recovered: true,
          message: "Tracking recovery successfully verified.",
          result,
        });
      }

      // --------------------------------------------------
      // INVALID TRACKING DATA: ADMIN REVIEW
      // --------------------------------------------------

      if (incident.incidentType === "invalid_tracking_data") {
        const order = incident.orderId
          ? await Order.findById(incident.orderId)
          : null;

        const preserved =
          incident.evidence?.lastValidLocationPreserved === true &&
          incident.evidence?.protectiveAction ===
            "reject_invalid_location_update";

        const locationValid = Boolean(
          order &&
          sim.validCoordinates(
            order.location?.latitude,
            order.location?.longitude
          )
        );

        if (!preserved || !locationValid) {
          return res.status(422).json({
            success: false,
            recovered: false,
            message:
              "Invalid-data review failed: last valid location preservation could not be verified.",
            verification: {
              preserved,
              locationValid,
            },
          });
        }

        const detail =
          "Admin reviewed the rejected invalid GPS payload. The last valid order location is still present; no worker restart or location rewrite was performed.";

        await transition(id, "recovering", {
          note: "Authorized admin started invalid tracking data review.",
          action: {
            name: "invalid_tracking_admin_review_started",
            detail,
          },
        });

        await transition(id, "verifying", {
          note:
            "Verifying rejected payload evidence and preserved last-known location.",
          verification: {
            passed: true,
            detail,
          },
          evidence: {
            adminReviewPassed: true,
            lastValidLocationPreserved: true,
            currentOrderLocationValid: true,
          },
        });

        const reviewed = await transition(id, "recovered", {
          note:
            "Invalid tracking data incident closed after admin review.",
          verification: {
            passed: true,
            detail,
          },
          action: {
            name: "invalid_tracking_admin_review_verified",
            detail,
          },
          evidence: {
            recoveryMode: "admin_review_only",
          },
        });

        return res.json({
          success: true,
          recovered: true,
          message:
            "Invalid tracking data reviewed; last valid location verified and preserved.",
          result: {
            incidentId: String(reviewed._id),
            status: reviewed.status,
            verification: reviewed.verification,
          },
        });
      }

      // --------------------------------------------------
      // API PROCESS CRASH: PM2 RESTART VERIFICATION
      // --------------------------------------------------

      if (incident.incidentType === "api_process_crash") {
        const restart = incident.evidence?.restartVerification;

        const restartVerified = Boolean(
          restart?.passed === true &&
          restart?.dbOk === true &&
          restart?.healthOk === true &&
          restart?.newProcess === true &&
          restart?.oldPid !== restart?.newPid
        );

        if (!restartVerified) {
          return res.status(422).json({
            success: false,
            recovered: false,
            message:
              "PM2 restart verification has not passed. Check startup health evidence before approving recovery closure.",
            verification: restart || null,
          });
        }

        const detail =
          restart.detail ||
          `PM2 restarted the API with PID ${restart.newPid}; MongoDB and API health checks passed.`;

        await transition(id, "recovering", {
          note:
            "Authorized admin accepted the verified PM2 restart evidence.",
          action: {
            name: "pm2_restart_admin_confirmation",
            detail,
          },
        });

        await transition(id, "verifying", {
          note:
            "Rechecking persisted PM2 startup verification evidence.",
          verification: {
            passed: true,
            detail,
          },
        });

        const recovered = await transition(id, "recovered", {
          note:
            "API process restart verified and incident closed by authorized admin.",
          verification: {
            passed: true,
            detail,
          },
          action: {
            name: "pm2_restart_verified",
            detail,
          },
          evidence: {
            recoveryMode: "pm2_restart_admin_verified",
          },
        });

        return res.json({
          success: true,
          recovered: true,
          message:
            "PM2 restart and startup health successfully verified.",
          result: {
            incidentId: String(recovered._id),
            status: recovered.status,
            verification: recovered.verification,
          },
        });
      }
            // --------------------------------------------------
      // OSRM ROUTING RECOVERY
      // --------------------------------------------------

      if (incident.incidentType === "external_route_service_failure") {
        const result = await recoverRoutingManually(
          id,
          recoveryAdmin
        );

        const verified =
          result?.status === "recovered" &&
          result?.verification?.passed === true;

        if (!verified) {
          return res.status(422).json({
            success: false,
            recovered: false,
            message: "Routing recovery could not be verified.",
            result,
          });
        }

        return res.json({
          success: true,
          recovered: true,
          message: "Routing recovery successfully verified.",
          result,
        });
      }

      // --------------------------------------------------
      // UNSUPPORTED RECOVERY TYPE
      // --------------------------------------------------

      return res.status(409).json({
        success: false,
        recovered: false,
        message:
          `Recovery executor is not implemented for incident type: ${incident.incidentType}`,
      });
    } catch (error) {
      console.error("Recovery execution error:", error);

      return res.status(error.statusCode || 500).json({
        success: false,
        recovered: false,
        message: error.message || "Recovery execution failed",
      });
    } finally {
      manualRecoveriesInProgress.delete(id);
    }
  }
);

// --------------------------------------------------
// LEGACY RECOVERY ENDPOINT - DISABLED
// --------------------------------------------------

router.post("/incidents/:id/recover", (req, res) => {
  return res.status(403).json({
    success: false,
    recovered: false,
    message:
      "This legacy endpoint is disabled. Use the approve endpoint followed by execute-recovery.",
  });
});

module.exports = router;

