
const Order = require("../models/Order");
const Incident = require("../models/Incident");

const {
  openIncident,
  transition,
  OPEN_STATUSES,
  IN_PROGRESS_STATUSES,
} = require("./incidentLifecycle");

const {
  findTrackingFault,
  clearTrackingFault,
} = require("./faultInjector");

const sim = require("./riderSimulation");

const MONITOR_INTERVAL_MS = 2000;
const MAX_RECOVERY_ATTEMPTS = 3;
const VERIFY_WINDOW_MS = sim.UPDATE_INTERVAL_MS * 2 + 1500;
const INVALID_DATA_DEDUP_MS = 60000;
const RECENTLY_RECOVERED_MS = 15000;

const STALE_TYPE = "rider_tracking_stale";
const INVALID_TYPE = "invalid_tracking_data";

const recoveriesInProgress = new Set();

const monitorState = {
  timer: null,
  lastRunAt: null,
  lastError: null,
  checksRun: 0,
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

// --------------------------------------------------
// TRACKING HELPERS
// --------------------------------------------------

function lastConfirmedAt(order) {
  return (
    order.tracking?.lastSuccessfulLocationAt ||
    order.location?.updatedAt ||
    null
  );
}

function hasValidLocation(order) {
  return sim.validCoordinates(
    order.location?.latitude,
    order.location?.longitude
  );
}

function chaosLabel(orderId) {
  const fault = findTrackingFault(orderId);

  return fault
    ? {
        source: "chaos_lab",
        runId: fault.runId,
        scenario: "rider_tracking",
      }
    : { source: "monitor" };
}

async function findOpenIncident(orderId, incidentType) {
  return Incident.findOne({
    orderId,
    incidentType,
    status: { $in: OPEN_STATUSES },
  }).sort({ detectedAt: -1 });
}

function collectEvidence(order) {
  const worker = sim.getWorker(order._id);
  const confirmedAt = lastConfirmedAt(order);
  const now = Date.now();

  return {
    locationAgeMs: confirmedAt
      ? now - new Date(confirmedAt).getTime()
      : null,

    lastSuccessfulLocationAt: confirmedAt,

    lastValidLocation: hasValidLocation(order)
      ? {
          latitude: order.location.latitude,
          longitude: order.location.longitude,
        }
      : null,

    routeProgress: order.routeProgress || 0,
    routePoints: order.routeCoordinates?.length || 0,
    orderStatus: order.status,

    workerRunning: Boolean(worker),
    workerGeneration: worker?.generation ?? null,

    workerLastTickAgeMs: worker?.lastTickAt
      ? now - worker.lastTickAt
      : null,

    workerLastWriteAgeMs: worker?.lastWriteAt
      ? now - worker.lastWriteAt
      : null,

    lastError: order.tracking?.lastError || null,
    lastErrorAt: order.tracking?.lastErrorAt || null,
    consecutiveFailures: order.tracking?.consecutiveFailures || 0,
  };
}

function diagnose(evidence) {
  if (!evidence.workerRunning) {
    return {
      rootCause:
        "Tracking worker is not running although the order expects live tracking.",
      action: "resume_worker",
    };
  }

  const errorIsRecent =
    evidence.lastErrorAt &&
    Date.now() - new Date(evidence.lastErrorAt).getTime() <
      sim.STALE_AFTER_MS * 2;

  if (evidence.consecutiveFailures > 0 && errorIsRecent) {
    return {
      rootCause: `Location writes are failing: ${evidence.lastError}`,
      action: "restart_worker_with_backoff",
    };
  }

  if (
    evidence.workerLastTickAgeMs !== null &&
    evidence.workerLastTickAgeMs < sim.UPDATE_INTERVAL_MS * 2
  ) {
    return {
      rootCause:
        "Tracking worker is ticking but has stopped producing location updates.",
      action: "restart_worker",
    };
  }

  return {
    rootCause:
      "Tracking worker is unresponsive; no ticks or location updates observed.",
    action: "restart_worker",
  };
}

async function waitForFreshLocation(orderId, sinceMs, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await sleep(500);

    const order = await Order.findById(orderId).lean();
    const confirmed = order?.tracking?.lastSuccessfulLocationAt;

    if (
      order &&
      confirmed &&
      new Date(confirmed).getTime() > sinceMs
    ) {
      return order;
    }
  }

  return null;
}

// --------------------------------------------------
// APPROVED MANUAL TRACKING RECOVERY ENGINE
// --------------------------------------------------

async function recoverTracking(incidentId, orderId) {
  orderId = String(orderId);

  try {
    const order = await Order.findById(orderId);

    if (!order) {
      await transition(incidentId, "failed", {
        note: "Linked order was not found.",
        action: {
          name: "validate_order",
          ok: false,
          detail: "The linked order no longer exists.",
        },
        verification: {
          passed: false,
          detail: "Order not found.",
        },
      });
      return;
    }

    const evidence = collectEvidence(order);
    const plan = diagnose(evidence);
    const progressBefore = Number(order.routeProgress) || 0;

    for (
      let attempt = 1;
      attempt <= MAX_RECOVERY_ATTEMPTS;
      attempt++
    ) {
      const current = await Order.findById(orderId).lean();

      if (!current) {
        await transition(incidentId, "failed", {
          note: "Order disappeared during recovery.",
          action: {
            name: "validate_order",
            ok: false,
            detail: "Order not found during recovery.",
          },
          verification: {
            passed: false,
            detail: "Order disappeared during recovery.",
          },
        });
        return;
      }

      if (
        current.status === "Delivered" ||
        !current.tracking?.simulationActive
      ) {
        await transition(incidentId, "degraded", {
          note: "Tracking stopped or delivery completed during recovery.",
          action: {
            name: "abort_recovery",
            ok: false,
            detail: "Last confirmed rider location preserved.",
          },
          verification: {
            passed: false,
            detail:
              "Tracking is inactive or the order has already been delivered.",
          },
        });
        return;
      }

      await transition(incidentId, "recovering", {
        note: `Executing approved tracking recovery attempt ${attempt}.`,
        retry: attempt > 1,
        evidence: attempt === 1 ? evidence : undefined,
        rootCause: attempt === 1 ? plan.rootCause : undefined,
      });

      const attemptStartedAt = Date.now();

      let actionOk = false;
      let actionDetail = "";

      try {
        const result = await sim.restartWorker(orderId);

        actionOk = Boolean(result.started || result.alreadyRunning);

        actionDetail = actionOk
          ? `Attempt ${attempt}: worker restarted/resumed from saved route progress ${current.routeProgress || 0}; generation ${result.generation}.`
          : `Attempt ${attempt}: worker did not start.`;
      } catch (error) {
        actionDetail =
          `Attempt ${attempt}: worker restart failed: ${error.message}`;
      }

      const fresh = actionOk
        ? await waitForFreshLocation(
            orderId,
            attemptStartedAt,
            VERIFY_WINDOW_MS
          )
        : null;

      const verified = await Order.findById(orderId).lean();

      if (!verified) {
        await transition(incidentId, "failed", {
          note: "Order disappeared during verification.",
          action: {
            name: plan.action,
            ok: false,
            detail: actionDetail,
          },
          verification: {
            passed: false,
            detail: "Could not re-read the order.",
          },
        });
        return;
      }

      const lastWrite = verified.tracking?.lastSuccessfulLocationAt;

      const checks = {
        freshWrite: Boolean(
          fresh &&
          lastWrite &&
          new Date(lastWrite).getTime() > attemptStartedAt
        ),

        validCoordinates: hasValidLocation(verified),

        progressNotReset:
          (Number(verified.routeProgress) || 0) >= progressBefore,

        workerRunning: sim.isRunning(orderId),

        simulationActive:
          verified.tracking?.simulationActive === true,

        notDelivered: verified.status !== "Delivered",
      };

      const passed = Object.values(checks).every(Boolean);

      await transition(incidentId, "verifying", {
        note: passed
          ? "Fresh rider location received. Verifying recovery."
          : `Attempt ${attempt} verification failed.`,
        action: {
          name: plan.action,
          ok: actionOk,
          detail: actionDetail,
        },
        verification: {
          passed,
          detail: passed
            ? "Fresh location, valid coordinates, preserved route progress and active worker verified."
            : `Verification checks: ${JSON.stringify(checks)}`,
        },
        evidence: {
          verificationChecks: checks,
          attempt,
        },
      });

      if (passed) {
        const latitude = Number(verified.location.latitude);
        const longitude = Number(verified.location.longitude);

        await transition(incidentId, "recovered", {
          note: "Live rider tracking resumed and successfully verified.",
          verification: {
            passed: true,
            detail:
              `Fresh location written at ${new Date(lastWrite).toISOString()}; ` +
              `coordinates ${latitude.toFixed(5)}, ${longitude.toFixed(5)}; ` +
              `route progress ${progressBefore} -> ${verified.routeProgress}; ` +
              "worker and simulation are active.",
          },
          evidence: {
            verificationChecks: checks,
            finalRouteProgress: verified.routeProgress,
          },
        });

        return;
      }

      if (attempt < MAX_RECOVERY_ATTEMPTS) {
        await sleep(1000 * attempt);
      }
    }

    const latest = await Order.findById(orderId).lean();

    await transition(incidentId, "degraded", {
      note: "All approved tracking recovery attempts were exhausted.",
      action: {
        name: "preserve_last_known_location",
        ok: true,
        detail:
          "Last confirmed location and route progress remain preserved. Customer tracking should display stale status.",
      },
      verification: {
        passed: false,
        detail:
          `No successful verification after ${MAX_RECOVERY_ATTEMPTS} attempts.`,
      },
      evidence: {
        finalState: latest ? collectEvidence(latest) : null,
      },
    });
  } catch (error) {
    console.error("Tracking recovery error:", error.message);

    try {
      const currentIncident = await Incident.findById(incidentId).lean();

      if (
        currentIncident &&
        !["recovered", "failed", "rejected"].includes(
          currentIncident.status
        )
      ) {
        await transition(incidentId, "failed", {
          note: "Tracking recovery engine encountered an error.",
          action: {
            name: "recovery_engine_error",
            ok: false,
            detail: error.message,
          },
          verification: {
            passed: false,
            detail: "Recovery did not complete successfully.",
          },
        });
      }
    } catch (transitionError) {
      console.error(
        "Unable to update failed recovery incident:",
        transitionError.message
      );
    }
  }
}

// --------------------------------------------------
// MANUAL RECOVERY ENTRY POINT
// --------------------------------------------------

async function recoverTrackingManually(incidentId, admin) {
  if (Incident.db?.readyState !== 1) {
    throw createError("Database connection is unavailable.", 503);
  }

  const incident = await Incident.findById(incidentId);

  if (!incident) {
    throw createError("Incident not found.", 404);
  }

  if (incident.incidentType !== STALE_TYPE) {
    throw createError(
      "Manual recovery is supported only for rider tracking incidents.",
      409
    );
  }

  if (
    incident.status !== "approved" ||
    incident.approval?.decision !== "approved" ||
    incident.approval?.adminRole !== "admin" ||
    !incident.approval?.adminId
  ) {
    throw createError("Explicit admin approval is required.", 403);
  }

  if (
    !admin ||
    admin.adminRole !== "admin" ||
    String(admin.adminId) !== String(incident.approval.adminId)
  ) {
    throw createError(
      "Only the approving admin can execute this recovery.",
      403
    );
  }

  if (!incident.orderId) {
    throw createError("This incident is not linked to an order.", 400);
  }

  const orderId = String(incident.orderId);

  if (recoveriesInProgress.has(orderId)) {
    throw createError(
      "Another recovery is already running for this order.",
      409
    );
  }

  const order = await Order.findById(orderId);

  if (!order) {
    throw createError("The linked order no longer exists.", 404);
  }

  if (
    order.status === "Delivered" ||
    !order.tracking?.simulationActive
  ) {
    throw createError(
      "Tracking is stopped or the order is delivered. Recovery cannot continue.",
      409
    );
  }

  recoveriesInProgress.add(orderId);

  try {
    // Clear only the fault belonging to this approved Chaos Lab run.
    if (incident.source === "chaos_lab") {
      if (!incident.runId) {
        throw createError(
          "Cannot clear tracking fault: incident run ID is missing.",
          409
        );
      }

      const activeFault = findTrackingFault(orderId);

      // No active fault means there is nothing left to clear.
      // A different run's fault must never be cleared.
      if (activeFault && activeFault.runId !== incident.runId) {
        throw createError(
          "Tracking fault belongs to a different Chaos Lab run. Recovery stopped.",
          409
        );
      }

      if (activeFault) {
        const cleared = clearTrackingFault(orderId, incident.runId);

        if (!cleared) {
          throw createError(
            "Tracking fault could not be cleared because its run ID did not match.",
            409
          );
        }
      }
    }

    await recoverTracking(incident._id, orderId);
  } finally {
    recoveriesInProgress.delete(orderId);
  }

  const updatedIncident = await Incident.findById(incident._id).lean();

  if (updatedIncident?.status !== "recovered") {
    throw Object.assign(
      createError(
        updatedIncident?.timeline?.slice(-1)[0]?.note ||
          "Tracking recovery could not be verified.",
        422
      ),
      { incident: updatedIncident }
    );
  }

  return updatedIncident;
}

// --------------------------------------------------
// AUTOMATIC MONITOR
// Detection only. Never executes recovery.
// --------------------------------------------------

async function monitorOnce() {
  const orders = await Order.find({
    "tracking.simulationActive": true,
    status: { $ne: "Delivered" },
  });

  for (const order of orders) {
    const orderId = String(order._id);

    if (
      recoveriesInProgress.has(orderId) ||
      sim.wasRecentlyStopped(orderId)
    ) {
      continue;
    }

    const open = await findOpenIncident(order._id, STALE_TYPE);

    if (open) continue;

    const worker = sim.getWorker(orderId);

    if (
      worker &&
      Date.now() - worker.startedAt < sim.STALE_AFTER_MS
    ) {
      continue;
    }

    const confirmedAt = lastConfirmedAt(order);

    const ageMs = confirmedAt
      ? Date.now() - new Date(confirmedAt).getTime()
      : Infinity;

    const workerMissing = !worker;

    if (ageMs <= sim.STALE_AFTER_MS && !workerMissing) {
      continue;
    }

    const evidence = collectEvidence(order);

    const faultStartedAt = confirmedAt
      ? new Date(
          new Date(confirmedAt).getTime() + sim.UPDATE_INTERVAL_MS
        )
      : new Date();

    const label = chaosLabel(orderId);

    const incident = await openIncident({
      incidentType: STALE_TYPE,
      service: "rider-tracking",
      severity: "high",
      orderId: order._id,

      faultStartedAt:
        faultStartedAt > new Date() ? new Date() : faultStartedAt,

      diagnosis: workerMissing
        ? "Tracking worker missing for an active delivery"
        : `Rider location stale for ${Math.round(ageMs / 1000)}s ` +
          `(threshold ${sim.STALE_AFTER_MS / 1000}s)`,

      evidence,
      ...label,
    });

    await transition(incident._id, "diagnosing", {
      note: "Tracking monitor detected a stale rider location.",
      rootCause: workerMissing
        ? "Tracking worker is missing for an active delivery."
        : "Rider location updates have stopped or become stale.",
      evidence,
    });

    await transition(incident._id, "awaiting_approval", {
      note: "Diagnosis recorded. Waiting for authorized admin approval.",
    });
  }
}

function startMonitor() {
  if (monitorState.timer) return;

  let running = false;

  monitorState.timer = setInterval(async () => {
    if (running) return;

    running = true;

    try {
      await monitorOnce();
      monitorState.lastError = null;
    } catch (error) {
      monitorState.lastError = error.message;
      console.error("Tracking monitor error:", error.message);
    } finally {
      monitorState.lastRunAt = Date.now();
      monitorState.checksRun += 1;
      running = false;
    }
  }, MONITOR_INTERVAL_MS);
}

function isRecoveryInProgress(orderId) {
  return recoveriesInProgress.has(String(orderId));
}

function getMonitorStatus() {
  const lastRunAgeMs = monitorState.lastRunAt
    ? Date.now() - monitorState.lastRunAt
    : null;

  return {
    running:
      Boolean(monitorState.timer) &&
      lastRunAgeMs !== null &&
      lastRunAgeMs < MONITOR_INTERVAL_MS * 5,

    intervalMs: MONITOR_INTERVAL_MS,

    lastRunAt: monitorState.lastRunAt
      ? new Date(monitorState.lastRunAt).toISOString()
      : null,

    lastError: monitorState.lastError,
    checksRun: monitorState.checksRun,
    recoveriesInProgress: [...recoveriesInProgress],
    staleAfterMs: sim.STALE_AFTER_MS,
  };
}

// --------------------------------------------------
// RIDER LOCATION VALIDATION
// --------------------------------------------------

function describeInvalid(body) {
  const lat = body?.latitude;
  const lng = body?.longitude;

  if (
    lat === undefined ||
    lng === undefined ||
    lat === null ||
    lng === null ||
    lat === "" ||
    lng === ""
  ) {
    return "latitude and longitude are required";
  }

  const latitude = Number(lat);
  const longitude = Number(lng);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return "coordinates must be numeric";
  }

  if (latitude < -90 || latitude > 90) {
    return `latitude ${latitude} is outside -90..90`;
  }

  if (longitude < -180 || longitude > 180) {
    return `longitude ${longitude} is outside -180..180`;
  }

  return null;
}

// --------------------------------------------------
// INVALID LOCATION INCIDENT
// --------------------------------------------------

async function recordInvalidData(
  order,
  payload,
  reason,
  { runId = null } = {}
) {
  const before = {
    latitude: order.location?.latitude,
    longitude: order.location?.longitude,
    routeProgress: order.routeProgress || 0,
  };

  const rejected = {
    payload,
    reason,
    at: new Date().toISOString(),
  };

  const recent = await Incident.findOne({
    orderId: order._id,
    incidentType: INVALID_TYPE,
    status: { $in: OPEN_STATUSES },
    detectedAt: {
      $gte: new Date(Date.now() - INVALID_DATA_DEDUP_MS),
    },
  }).sort({ detectedAt: -1 });

  if (recent) {
    const list = Array.isArray(recent.evidence?.rejectedUpdates)
      ? recent.evidence.rejectedUpdates
      : [];

    recent.evidence = {
      ...(recent.evidence || {}),
      rejectedUpdates: [...list, rejected].slice(-20),
    };

    recent.markModified("evidence");
    await recent.save();

    return {
      incidentId: recent._id,
      deduplicated: true,
    };
  }

  const incident = await openIncident({
    incidentType: INVALID_TYPE,
    service: "rider-tracking",
    severity: "medium",
    orderId: order._id,

    source: runId ? "chaos_lab" : "monitor",
    scenario: runId ? "invalid_tracking_data" : null,
    runId,

    diagnosis: `Invalid location update rejected: ${reason}`,

    evidence: {
      rejectedUpdates: [rejected],
      locationBefore: before,
    },
  });

  await transition(incident._id, "diagnosing", {
    note: "Classifying rejected rider location payload",
    rootCause:
      `Malformed or out-of-range coordinates from the rider device (${reason}). ` +
      "The invalid update is rejected; no location recovery is executed.",
  });

  await transition(incident._id, "awaiting_approval", {
    note:
      "Invalid GPS update rejected. Last valid location preserved. " +
      "Waiting for admin review.",
    evidence: {
      protectiveAction: "reject_invalid_location_update",
      lastValidLocationPreserved: true,
    },
  });

  return {
    incidentId: incident._id,
    deduplicated: false,
  };
}

// --------------------------------------------------
// APPLY RIDER LOCATION UPDATE
// --------------------------------------------------

async function applyLocationUpdate(orderId, body, { runId = null } = {}) {
  const order = await Order.findById(orderId);

  if (!order) {
    throw createError("Order not found.", 404);
  }

  const reason = describeInvalid(body);

  if (reason) {
    const result = await recordInvalidData(
      order,
      {
        latitude: body?.latitude,
        longitude: body?.longitude,
      },
      reason,
      { runId }
    );

    const error = createError(
      `Location update rejected: ${reason}. Last valid location kept.`,
      400
    );

    error.incidentId = result.incidentId;
    throw error;
  }

  await sim.writeConfirmedLocation(order, {
    latitude: Number(body.latitude),
    longitude: Number(body.longitude),
  });

  return order;
}

// --------------------------------------------------
// CUSTOMER TRACKING STATE
// --------------------------------------------------

async function getTrackingState(order) {
  const worker = sim.getWorker(order._id);
  const confirmedAt = lastConfirmedAt(order);

  const ageMs = confirmedAt
    ? Date.now() - new Date(confirmedAt).getTime()
    : null;

  const incident = await Incident.findOne({
    orderId: order._id,
    incidentType: STALE_TYPE,
  })
    .sort({ detectedAt: -1 })
    .select("status detectedAt")
    .lean();

  const activeIncident =
    incident &&
    OPEN_STATUSES.includes(incident.status)
      ? incident
      : null;

  let state;

  if (order.status === "Delivered") {
    state = "DELIVERED";
  } else if (!hasValidLocation(order)) {
    state = "UNAVAILABLE";
  } else if (
    activeIncident &&
    IN_PROGRESS_STATUSES.includes(activeIncident.status)
  ) {
    state = "RECONNECTING";
  } else if (
    !worker &&
    !order.tracking?.simulationActive
  ) {
    state = "PAUSED";
  } else if (
    activeIncident?.status === "degraded" ||
    ageMs === null ||
    ageMs > sim.STALE_AFTER_MS
  ) {
    state = "STALE";
  } else {
    state = "LIVE";
  }

  return {
    state,
    lastSuccessfulLocationAt: confirmedAt,
    locationAgeMs: ageMs,
    staleAfterMs: sim.STALE_AFTER_MS,
    workerRunning: Boolean(worker),
    lastError: order.tracking?.lastError || null,
    lastErrorAt: order.tracking?.lastErrorAt || null,
    consecutiveFailures:
      order.tracking?.consecutiveFailures || 0,

    incident: activeIncident
      ? {
          id: activeIncident._id,
          status: activeIncident.status,
          detectedAt: activeIncident.detectedAt,
        }
      : null,
  };
}

// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

module.exports = {
  STALE_TYPE,
  INVALID_TYPE,
  startMonitor,
  getMonitorStatus,
  isRecoveryInProgress,
  applyLocationUpdate,
  getTrackingState,
  collectEvidence,
  recoverTrackingManually,
};

// const Order = require("../models/Order");
// const Incident = require("../models/Incident");

// const {
//   openIncident,
//   transition,
//   OPEN_STATUSES,
//   IN_PROGRESS_STATUSES,
// } = require("./incidentLifecycle");

// const {
//   findTrackingFault,
//   clearTrackingFault,
// } = require("./faultInjector");

// const sim = require("./riderSimulation");

// const MONITOR_INTERVAL_MS = 2000;
// const MAX_RECOVERY_ATTEMPTS = 3;
// const VERIFY_WINDOW_MS = sim.UPDATE_INTERVAL_MS * 2 + 1500;
// const INVALID_DATA_DEDUP_MS = 60000;
// const RECENTLY_RECOVERED_MS = 15000;

// const STALE_TYPE = "rider_tracking_stale";
// const INVALID_TYPE = "invalid_tracking_data";

// const recoveriesInProgress = new Set();

// const monitorState = {
//   timer: null,
//   lastRunAt: null,
//   lastError: null,
//   checksRun: 0,
// };

// const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// function createError(message, statusCode = 400) {
//   const error = new Error(message);
//   error.statusCode = statusCode;
//   return error;
// }

// // --------------------------------------------------
// // TRACKING HELPERS
// // --------------------------------------------------

// function lastConfirmedAt(order) {
//   return (
//     order.tracking?.lastSuccessfulLocationAt ||
//     order.location?.updatedAt ||
//     null
//   );
// }

// function hasValidLocation(order) {
//   return sim.validCoordinates(
//     order.location?.latitude,
//     order.location?.longitude
//   );
// }

// function chaosLabel(orderId) {
//   const fault = findTrackingFault(orderId);

//   return fault
//     ? {
//         source: "chaos_lab",
//         runId: fault.runId,
//         scenario: "rider_tracking",
//       }
//     : { source: "monitor" };
// }

// async function findOpenIncident(orderId, incidentType) {
//   return Incident.findOne({
//     orderId,
//     incidentType,
//     status: { $in: OPEN_STATUSES },
//   }).sort({ detectedAt: -1 });
// }

// function collectEvidence(order) {
//   const worker = sim.getWorker(order._id);
//   const confirmedAt = lastConfirmedAt(order);
//   const now = Date.now();

//   return {
//     locationAgeMs: confirmedAt
//       ? now - new Date(confirmedAt).getTime()
//       : null,

//     lastSuccessfulLocationAt: confirmedAt,

//     lastValidLocation: hasValidLocation(order)
//       ? {
//           latitude: order.location.latitude,
//           longitude: order.location.longitude,
//         }
//       : null,

//     routeProgress: order.routeProgress || 0,
//     routePoints: order.routeCoordinates?.length || 0,
//     orderStatus: order.status,

//     workerRunning: Boolean(worker),
//     workerGeneration: worker?.generation ?? null,

//     workerLastTickAgeMs: worker?.lastTickAt
//       ? now - worker.lastTickAt
//       : null,

//     workerLastWriteAgeMs: worker?.lastWriteAt
//       ? now - worker.lastWriteAt
//       : null,

//     lastError: order.tracking?.lastError || null,
//     lastErrorAt: order.tracking?.lastErrorAt || null,
//     consecutiveFailures: order.tracking?.consecutiveFailures || 0,
//   };
// }

// function diagnose(evidence) {
//   if (!evidence.workerRunning) {
//     return {
//       rootCause:
//         "Tracking worker is not running although the order expects live tracking.",
//       action: "resume_worker",
//     };
//   }

//   const errorIsRecent =
//     evidence.lastErrorAt &&
//     Date.now() - new Date(evidence.lastErrorAt).getTime() <
//       sim.STALE_AFTER_MS * 2;

//   if (evidence.consecutiveFailures > 0 && errorIsRecent) {
//     return {
//       rootCause: `Location writes are failing: ${evidence.lastError}`,
//       action: "restart_worker_with_backoff",
//     };
//   }

//   if (
//     evidence.workerLastTickAgeMs !== null &&
//     evidence.workerLastTickAgeMs < sim.UPDATE_INTERVAL_MS * 2
//   ) {
//     return {
//       rootCause:
//         "Tracking worker is ticking but has stopped producing location updates.",
//       action: "restart_worker",
//     };
//   }

//   return {
//     rootCause:
//       "Tracking worker is unresponsive; no ticks or location updates observed.",
//     action: "restart_worker",
//   };
// }

// async function waitForFreshLocation(orderId, sinceMs, timeoutMs) {
//   const deadline = Date.now() + timeoutMs;

//   while (Date.now() < deadline) {
//     await sleep(500);

//     const order = await Order.findById(orderId).lean();
//     const confirmed = order?.tracking?.lastSuccessfulLocationAt;

//     if (
//       order &&
//       confirmed &&
//       new Date(confirmed).getTime() > sinceMs
//     ) {
//       return order;
//     }
//   }

//   return null;
// }

// // --------------------------------------------------
// // APPROVED MANUAL TRACKING RECOVERY ENGINE
// // --------------------------------------------------

// async function recoverTracking(incidentId, orderId) {
//   orderId = String(orderId);

//   try {
//     const order = await Order.findById(orderId);

//     if (!order) {
//       await transition(incidentId, "failed", {
//         note: "Linked order was not found.",
//         action: {
//           name: "validate_order",
//           ok: false,
//           detail: "The linked order no longer exists.",
//         },
//         verification: {
//           passed: false,
//           detail: "Order not found.",
//         },
//       });
//       return;
//     }

//     const evidence = collectEvidence(order);
//     const plan = diagnose(evidence);
//     const progressBefore = Number(order.routeProgress) || 0;

   

//     for (
//       let attempt = 1;
//       attempt <= MAX_RECOVERY_ATTEMPTS;
//       attempt++
//     ) {
//       const current = await Order.findById(orderId).lean();

//       if (!current) {
//         await transition(incidentId, "failed", {
//           note: "Order disappeared during recovery.",
//           action: {
//             name: "validate_order",
//             ok: false,
//             detail: "Order not found during recovery.",
//           },
//           verification: {
//             passed: false,
//             detail: "Order disappeared during recovery.",
//           },
//         });
//         return;
//       }

//       if (
//         current.status === "Delivered" ||
//         !current.tracking?.simulationActive
//       ) {
//         await transition(incidentId, "degraded", {
//           note: "Tracking stopped or delivery completed during recovery.",
//           action: {
//             name: "abort_recovery",
//             ok: false,
//             detail: "Last confirmed rider location preserved.",
//           },
//           verification: {
//             passed: false,
//             detail:
//               "Tracking is inactive or the order has already been delivered.",
//           },
//         });
//         return;
//       }

//       // await transition(incidentId, "recovering", {
//       //   note: `Executing approved tracking recovery attempt ${attempt}.`,
//       //   retry: attempt > 1,
//       // });
//       await transition(incidentId, "recovering", {
//   note: `Executing approved tracking recovery attempt ${attempt}.`,
//   retry: attempt > 1,
//   evidence: attempt === 1 ? evidence : undefined,
//   rootCause: attempt === 1 ? plan.rootCause : undefined,
// });  

//       const attemptStartedAt = Date.now();

//       let actionOk = false;
//       let actionDetail = "";

//       try {
//         const result = await sim.restartWorker(orderId);

//         actionOk = Boolean(result.started || result.alreadyRunning);

//         actionDetail = actionOk
//           ? `Attempt ${attempt}: worker restarted/resumed from saved route progress ${current.routeProgress || 0}; generation ${result.generation}.`
//           : `Attempt ${attempt}: worker did not start.`;
//       } catch (error) {
//         actionDetail =
//           `Attempt ${attempt}: worker restart failed: ${error.message}`;
//       }

//       const fresh = actionOk
//         ? await waitForFreshLocation(
//             orderId,
//             attemptStartedAt,
//             VERIFY_WINDOW_MS
//           )
//         : null;

//       const verified = await Order.findById(orderId).lean();

//       if (!verified) {
//         await transition(incidentId, "failed", {
//           note: "Order disappeared during verification.",
//           action: {
//             name: plan.action,
//             ok: false,
//             detail: actionDetail,
//           },
//           verification: {
//             passed: false,
//             detail: "Could not re-read the order.",
//           },
//         });
//         return;
//       }

//       const lastWrite = verified.tracking?.lastSuccessfulLocationAt;

//       const checks = {
//         freshWrite: Boolean(
//           fresh &&
//           lastWrite &&
//           new Date(lastWrite).getTime() > attemptStartedAt
//         ),

//         validCoordinates: hasValidLocation(verified),

//         progressNotReset:
//           (Number(verified.routeProgress) || 0) >= progressBefore,

//         workerRunning: sim.isRunning(orderId),

//         simulationActive:
//           verified.tracking?.simulationActive === true,

//         notDelivered: verified.status !== "Delivered",
//       };

//       const passed = Object.values(checks).every(Boolean);

//       await transition(incidentId, "verifying", {
//         note: passed
//           ? "Fresh rider location received. Verifying recovery."
//           : `Attempt ${attempt} verification failed.`,
//         action: {
//           name: plan.action,
//           ok: actionOk,
//           detail: actionDetail,
//         },
//         verification: {
//           passed,
//           detail: passed
//             ? "Fresh location, valid coordinates, preserved route progress and active worker verified."
//             : `Verification checks: ${JSON.stringify(checks)}`,
//         },
//         evidence: {
//           verificationChecks: checks,
//           attempt,
//         },
//       });

//       if (passed) {
//         const latitude = Number(verified.location.latitude);
//         const longitude = Number(verified.location.longitude);

//         await transition(incidentId, "recovered", {
//           note: "Live rider tracking resumed and successfully verified.",
//           verification: {
//             passed: true,
//             detail:
//               `Fresh location written at ${new Date(lastWrite).toISOString()}; ` +
//               `coordinates ${latitude.toFixed(5)}, ${longitude.toFixed(5)}; ` +
//               `route progress ${progressBefore} -> ${verified.routeProgress}; ` +
//               "worker and simulation are active.",
//           },
//           evidence: {
//             verificationChecks: checks,
//             finalRouteProgress: verified.routeProgress,
//           },
//         });

//         return;
//       }

//       if (attempt < MAX_RECOVERY_ATTEMPTS) {
//         await sleep(1000 * attempt);
//       }
//     }

//     const latest = await Order.findById(orderId).lean();

//     await transition(incidentId, "degraded", {
//       note: "All approved tracking recovery attempts were exhausted.",
//       action: {
//         name: "preserve_last_known_location",
//         ok: true,
//         detail:
//           "Last confirmed location and route progress remain preserved. Customer tracking should display stale status.",
//       },
//       verification: {
//         passed: false,
//         detail:
//           `No successful verification after ${MAX_RECOVERY_ATTEMPTS} attempts.`,
//       },
//       evidence: {
//         finalState: latest ? collectEvidence(latest) : null,
//       },
//     });
//   } catch (error) {
//     console.error("Tracking recovery error:", error.message);

//     try {
//       const currentIncident = await Incident.findById(incidentId).lean();

//       if (
//         currentIncident &&
//         !["recovered", "failed", "rejected"].includes(
//           currentIncident.status
//         )
//       ) {
//         await transition(incidentId, "failed", {
//           note: "Tracking recovery engine encountered an error.",
//           action: {
//             name: "recovery_engine_error",
//             ok: false,
//             detail: error.message,
//           },
//           verification: {
//             passed: false,
//             detail: "Recovery did not complete successfully.",
//           },
//         });
//       }
//     } catch (transitionError) {
//       console.error(
//         "Unable to update failed recovery incident:",
//         transitionError.message
//       );
//     }
//   }
// }

// // --------------------------------------------------
// // MANUAL RECOVERY ENTRY POINT
// // Called by the admin execute-recovery endpoint only.
// // --------------------------------------------------

// async function recoverTrackingManually(incidentId, admin) {
//   if (Incident.db?.readyState !== 1) {
//     throw createError("Database connection is unavailable.", 503);
//   }

//   const incident = await Incident.findById(incidentId);

//   if (!incident) {
//     throw createError("Incident not found.", 404);
//   }

//   if (incident.incidentType !== STALE_TYPE) {
//     throw createError(
//       "Manual recovery is supported only for rider tracking incidents.",
//       409
//     );
//   }

//   if (
//     incident.status !== "approved" ||
//     incident.approval?.decision !== "approved" ||
//     incident.approval?.adminRole !== "admin" ||
//     !incident.approval?.adminId
//   ) {
//     throw createError("Explicit admin approval is required.", 403);
//   }

//   if (
//     !admin ||
//     admin.adminRole !== "admin" ||
//     String(admin.adminId) !== String(incident.approval.adminId)
//   ) {
//     throw createError(
//       "Only the approving admin can execute this recovery.",
//       403
//     );
//   }

//   if (!incident.orderId) {
//     throw createError("This incident is not linked to an order.", 400);
//   }

//   const orderId = String(incident.orderId);

//   if (recoveriesInProgress.has(orderId)) {
//     throw createError(
//       "Another recovery is already running for this order.",
//       409
//     );
//   }

//   const order = await Order.findById(orderId);

//   if (!order) {
//     throw createError("The linked order no longer exists.", 404);
//   }

//   if (
//     order.status === "Delivered" ||
//     !order.tracking?.simulationActive
//   ) {
//     throw createError(
//       "Tracking is stopped or the order is delivered. Recovery cannot continue.",
//       409
//     );
//   }

//   recoveriesInProgress.add(orderId);

//   try {
//     // Clear only this order's injected tracking fault,
//     // and only after explicit approval and admin identity checks.
//     if (incident.source === "chaos_lab") {
//       clearTrackingFault(orderId);
//     }

//     await recoverTracking(incident._id, orderId);
//   } finally {
//     recoveriesInProgress.delete(orderId);
//   }

//   const updatedIncident = await Incident.findById(incident._id).lean();

//   if (updatedIncident?.status !== "recovered") {
//     throw Object.assign(
//       createError(
//         updatedIncident?.timeline?.slice(-1)[0]?.note ||
//           "Tracking recovery could not be verified.",
//         422
//       ),
//       { incident: updatedIncident }
//     );
//   }

//   return updatedIncident;
// }

// // --------------------------------------------------
// // AUTOMATIC MONITOR
// // Detection only. Never executes recovery.
// // --------------------------------------------------

// async function monitorOnce() {
//   const orders = await Order.find({
//     "tracking.simulationActive": true,
//     status: { $ne: "Delivered" },
//   });

//   for (const order of orders) {
//     const orderId = String(order._id);

//     if (
//       recoveriesInProgress.has(orderId) ||
//       sim.wasRecentlyStopped(orderId)
//     ) {
//       continue;
//     }

//     const open = await findOpenIncident(order._id, STALE_TYPE);

//     if (open) continue;

//     const worker = sim.getWorker(orderId);

//     if (
//       worker &&
//       Date.now() - worker.startedAt < sim.STALE_AFTER_MS
//     ) {
//       continue;
//     }

//     const confirmedAt = lastConfirmedAt(order);

//     const ageMs = confirmedAt
//       ? Date.now() - new Date(confirmedAt).getTime()
//       : Infinity;

//     const workerMissing = !worker;

//     if (ageMs <= sim.STALE_AFTER_MS && !workerMissing) {
//       continue;
//     }

//     const evidence = collectEvidence(order);

//     const faultStartedAt = confirmedAt
//       ? new Date(
//           new Date(confirmedAt).getTime() + sim.UPDATE_INTERVAL_MS
//         )
//       : new Date();

//     const label = chaosLabel(orderId);

//     const incident = await openIncident({
//       incidentType: STALE_TYPE,
//       service: "rider-tracking",
//       severity: "high",
//       orderId: order._id,

//       faultStartedAt:
//         faultStartedAt > new Date() ? new Date() : faultStartedAt,

//       diagnosis: workerMissing
//         ? "Tracking worker missing for an active delivery"
//         : `Rider location stale for ${Math.round(ageMs / 1000)}s ` +
//           `(threshold ${sim.STALE_AFTER_MS / 1000}s)`,

//       evidence,
//       ...label,
//     });

//     await transition(incident._id, "diagnosing", {
//       note: "Tracking monitor detected a stale rider location.",
//       rootCause: workerMissing
//         ? "Tracking worker is missing for an active delivery."
//         : "Rider location updates have stopped or become stale.",
//       evidence,
//     });

//     await transition(incident._id, "awaiting_approval", {
//       note: "Diagnosis recorded. Waiting for authorized admin approval.",
//     });
//   }
// }

// function startMonitor() {
//   if (monitorState.timer) return;

//   let running = false;

//   monitorState.timer = setInterval(async () => {
//     if (running) return;

//     running = true;

//     try {
//       await monitorOnce();
//       monitorState.lastError = null;
//     } catch (error) {
//       monitorState.lastError = error.message;
//       console.error("Tracking monitor error:", error.message);
//     } finally {
//       monitorState.lastRunAt = Date.now();
//       monitorState.checksRun += 1;
//       running = false;
//     }
//   }, MONITOR_INTERVAL_MS);
// }

// function isRecoveryInProgress(orderId) {
//   return recoveriesInProgress.has(String(orderId));
// }

// function getMonitorStatus() {
//   const lastRunAgeMs = monitorState.lastRunAt
//     ? Date.now() - monitorState.lastRunAt
//     : null;

//   return {
//     running:
//       Boolean(monitorState.timer) &&
//       lastRunAgeMs !== null &&
//       lastRunAgeMs < MONITOR_INTERVAL_MS * 5,

//     intervalMs: MONITOR_INTERVAL_MS,

//     lastRunAt: monitorState.lastRunAt
//       ? new Date(monitorState.lastRunAt).toISOString()
//       : null,

//     lastError: monitorState.lastError,
//     checksRun: monitorState.checksRun,
//     recoveriesInProgress: [...recoveriesInProgress],
//     staleAfterMs: sim.STALE_AFTER_MS,
//   };
// }

// // --------------------------------------------------
// // RIDER LOCATION VALIDATION
// // --------------------------------------------------

// function describeInvalid(body) {
//   const lat = body?.latitude;
//   const lng = body?.longitude;

//   if (
//     lat === undefined ||
//     lng === undefined ||
//     lat === null ||
//     lng === null ||
//     lat === "" ||
//     lng === ""
//   ) {
//     return "latitude and longitude are required";
//   }

//   const latitude = Number(lat);
//   const longitude = Number(lng);

//   if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
//     return "coordinates must be numeric";
//   }

//   if (latitude < -90 || latitude > 90) {
//     return `latitude ${latitude} is outside -90..90`;
//   }

//   if (longitude < -180 || longitude > 180) {
//     return `longitude ${longitude} is outside -180..180`;
//   }

//   return null;
// }

// // --------------------------------------------------
// // INVALID LOCATION INCIDENT
// // --------------------------------------------------

// async function recordInvalidData(
//   order,
//   payload,
//   reason,
//   { runId = null } = {}
// ) {
//   const before = {
//     latitude: order.location?.latitude,
//     longitude: order.location?.longitude,
//     routeProgress: order.routeProgress || 0,
//   };

//   const rejected = {
//     payload,
//     reason,
//     at: new Date().toISOString(),
//   };

//   const recent = await Incident.findOne({
//     orderId: order._id,
//     incidentType: INVALID_TYPE,
//     status: { $in: OPEN_STATUSES },
//     detectedAt: {
//       $gte: new Date(Date.now() - INVALID_DATA_DEDUP_MS),
//     },
//   }).sort({ detectedAt: -1 });

//   if (recent) {
//     const list = Array.isArray(recent.evidence?.rejectedUpdates)
//       ? recent.evidence.rejectedUpdates
//       : [];

//     recent.evidence = {
//       ...(recent.evidence || {}),
//       rejectedUpdates: [...list, rejected].slice(-20),
//     };

//     recent.markModified("evidence");
//     await recent.save();

//     return {
//       incidentId: recent._id,
//       deduplicated: true,
//     };
//   }

//   const incident = await openIncident({
//     incidentType: INVALID_TYPE,
//     service: "rider-tracking",
//     severity: "medium",
//     orderId: order._id,

//     source: runId ? "chaos_lab" : "monitor",
//     scenario: runId ? "invalid_tracking_data" : null,
//     runId,

//     diagnosis: `Invalid location update rejected: ${reason}`,

//     evidence: {
//       rejectedUpdates: [rejected],
//       locationBefore: before,
//     },
//   });

//   await transition(incident._id, "diagnosing", {
//     note: "Classifying rejected rider location payload",
//     rootCause:
//       `Malformed or out-of-range coordinates from the rider device (${reason}). ` +
//       "The invalid update is rejected; no location recovery is executed.",
//   });

//   await transition(incident._id, "awaiting_approval", {
//     note:
//       "Invalid GPS update rejected. Last valid location preserved. " +
//       "Waiting for admin review.",
//     evidence: {
//       protectiveAction: "reject_invalid_location_update",
//       lastValidLocationPreserved: true,
//     },
//   });

//   return {
//     incidentId: incident._id,
//     deduplicated: false,
//   };
// }

// // --------------------------------------------------
// // APPLY RIDER LOCATION UPDATE
// // --------------------------------------------------

// async function applyLocationUpdate(orderId, body, { runId = null } = {}) {
//   const order = await Order.findById(orderId);

//   if (!order) {
//     throw createError("Order not found.", 404);
//   }

//   const reason = describeInvalid(body);

//   if (reason) {
//     const result = await recordInvalidData(
//       order,
//       {
//         latitude: body?.latitude,
//         longitude: body?.longitude,
//       },
//       reason,
//       { runId }
//     );

//     const error = createError(
//       `Location update rejected: ${reason}. Last valid location kept.`,
//       400
//     );

//     error.incidentId = result.incidentId;
//     throw error;
//   }

//   await sim.writeConfirmedLocation(order, {
//     latitude: Number(body.latitude),
//     longitude: Number(body.longitude),
//   });

//   return order;
// }

// // --------------------------------------------------
// // CUSTOMER TRACKING STATE
// // --------------------------------------------------



// async function getTrackingState(order) {
//   const worker = sim.getWorker(order._id);
//   const confirmedAt = lastConfirmedAt(order);

//   const ageMs = confirmedAt
//     ? Date.now() - new Date(confirmedAt).getTime()
//     : null;

//   const incident = await Incident.findOne({
//     orderId: order._id,
//     incidentType: STALE_TYPE,
//   })
//     .sort({ detectedAt: -1 })
//     .select("status detectedAt")
//     .lean();

//   const activeIncident =
//     incident &&
//     OPEN_STATUSES.includes(incident.status)
//       ? incident
//       : null;

//   let state;

//   if (order.status === "Delivered") {
//     state = "DELIVERED";
//   } else if (!hasValidLocation(order)) {
//     state = "UNAVAILABLE";
//   } else if (
//     activeIncident &&
//     IN_PROGRESS_STATUSES.includes(activeIncident.status)
//   ) {
//     state = "RECONNECTING";
//   } else if (
//     !worker &&
//     !order.tracking?.simulationActive
//   ) {
//     state = "PAUSED";
//   } else if (
//     activeIncident?.status === "degraded" ||
//     ageMs === null ||
//     ageMs > sim.STALE_AFTER_MS
//   ) {
//     state = "STALE";
//   } else {
//     // Verified recovered incidents are no longer active alerts.
//     state = "LIVE";
//   }

//   return {
//     state,
//     lastSuccessfulLocationAt: confirmedAt,
//     locationAgeMs: ageMs,
//     staleAfterMs: sim.STALE_AFTER_MS,
//     workerRunning: Boolean(worker),
//     lastError: order.tracking?.lastError || null,
//     lastErrorAt: order.tracking?.lastErrorAt || null,
//     consecutiveFailures:
//       order.tracking?.consecutiveFailures || 0,

//     incident: activeIncident
//       ? {
//           id: activeIncident._id,
//           status: activeIncident.status,
//           detectedAt: activeIncident.detectedAt,
//         }
//       : null,
//   };
// }
// // --------------------------------------------------
// // EXPORTS
// // --------------------------------------------------

// module.exports = {
//   STALE_TYPE,
//   INVALID_TYPE,
//   startMonitor,
//   getMonitorStatus,
//   isRecoveryInProgress,
//   applyLocationUpdate,
//   getTrackingState,
//   collectEvidence,
//   recoverTrackingManually,
// };

