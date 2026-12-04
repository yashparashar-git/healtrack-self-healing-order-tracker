const crypto = require("crypto");
const mongoose = require("mongoose");
const ChaosRun = require("../models/ChaosRun");
const Incident = require("../models/Incident");
const Order = require("../models/Order");
const ReliabilityProbe = require("../models/ReliabilityProbe");
const faults = require("./faultInjector");
const sim = require("./riderSimulation");
const tracking = require("./trackingHealer");
const { openIncident, transition } = require("./incidentLifecycle");
const {
  configureRoutingChaos,
  getCircuitStatus,
  getRoadRouteWithHealing,
  getCachedRouteForTest,
  makeCacheKey,
} = require("./osrmService");

const PICKUP = { latitude: 26.4499, longitude: 74.6399 };
// Default routing test destination (Ajmer Junction railway station).
const DEFAULT_DESTINATION = { latitude: 26.4563, longitude: 74.6290 };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
};

const SCENARIOS = {
  rider_tracking: {
    id: "rider_tracking",
    name: "Rider tracking failure",
    description:
      "Stops location updates for one order. The injected fault remains until authorized manual recovery clears it.",
    risk: "Low — affects only the selected order's simulated rider until authorized manual recovery.",
    requiresOrder: "running",
    params: {
      mode: { type: "enum", values: ["stuck_worker", "device_offline"], default: "stuck_worker" },
      durationMs: { type: "number", min: 5000, max: 30000, default: 12000, appliesTo: "device_offline" },
    },
    expected:
      "Monitor flags the location as stale, preserves the last valid location, restarts the worker and marks RECOVERED only after a fresh location is persisted.",
  },
  osrm_outage: {
    id: "osrm_outage",
    name: "OSRM routing outage",
    description:
      "Makes the routing wrapper fail every OSRM request for a bounded window, without contacting OSRM. Exercises retries, circuit breaker, cached fallback and the half-open probe.",
    risk: "Medium — all route calculations (including new orders) fail over to cache for the window.",
    requiresOrder: "optional",
    params: {
      durationMs: { type: "number", min: 3000, max: 20000, default: 5000 },
    },
    expected:
      "OSRM failure is detected and cached fallback is exercised; the incident waits for authorized admin approval and manual recovery.",
  },
  db_failure: {
    id: "db_failure",
    name: "Database write failure",
    description:
      "Arms N simulated transient errors on a test-only probe write. Errors are thrown before MongoDB is contacted, so no data is changed.",
    risk: "None for real data — only a test probe collection (auto-expires after 24h) is written.",
    requiresOrder: "none",
    params: {
      failCount: { type: "number", min: 1, max: 5, default: 2 },
    },
    expected:
      "A test-only write failure is detected before MongoDB is contacted; incident waits for authorized admin approval and manual recovery.",
  },
  invalid_tracking_data: {
    id: "invalid_tracking_data",
    name: "Invalid tracking data",
    description:
      "Submits malformed and out-of-range coordinates through the real location-update path for the selected order.",
    risk: "Low — the updates are expected to be rejected; nothing is written if validation works.",
    requiresOrder: "any",
    params: {},
    expected:
      "Invalid payloads are rejected, last valid location and progress are preserved, and the incident waits for admin review.",
  },
  process_crash: {
    id: "process_crash",
    name: "API process crash",
    description:
      "Exits the Node.js process with code 1. Only available when the API runs under PM2 locally with ENABLE_CRASH_DEMO=true.",
    risk: "High — the API is unavailable until the supervisor restarts it (a few seconds).",
    requiresOrder: "none",
    params: {},
    expected:
      "PM2 restarts the process and startup health is checked; incident remains pending authorized admin approval.",
  },
};

let activeRun = null; // { runId, scenario }

function newRunId() {
  return `CR-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
}

function isSupervised() {
  return process.env.pm_id !== undefined || process.env.HEALTRACK_SUPERVISED === "true";
}

function crashDemoStatus() {
  if (process.env.NODE_ENV === "production") return { available: false, reason: "Disabled in production." };
  if (process.env.ENABLE_CRASH_DEMO !== "true") return { available: false, reason: "ENABLE_CRASH_DEMO is not true." };
  if (!isSupervised()) {
    return {
      available: false,
      reason: "API is not running under PM2. Start it with `npm run pm2:start` so a crash can be restarted.",
    };
  }
  return { available: true, reason: null };
}

async function step(runId, message) {
  await ChaosRun.updateOne({ runId }, { $push: { steps: { at: new Date(), message } } });
}

async function finish(runId, status, { observed, evidence = {}, incidentId } = {}) {
  // Release the lock before the final status becomes visible, so a client
  // that sees the result can start the next run immediately.
  if (activeRun?.runId === runId) activeRun = null;
  const run = await ChaosRun.findOne({ runId });
  if (!run) return;
  const finishedAt = new Date();
  run.status = status;
  run.observed = observed || run.observed;
  run.evidence = { ...(run.evidence || {}), ...evidence };
  run.markModified("evidence");
  if (incidentId) run.incidentId = incidentId;
  run.finishedAt = finishedAt;
  run.durationMs = finishedAt - run.startedAt;
  run.steps.push({ at: finishedAt, message: `Run finished: ${status}` });
  await run.save();
}

async function linkIncident(runId, incidentId) {
  await ChaosRun.updateOne({ runId }, { $set: { incidentId } });
}

async function waitForIncident(query, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const incident = await Incident.findOne(query).sort({ detectedAt: -1 });
    if (incident) return incident;
    await sleep(500);
  }
  return null;
}

async function waitForStatus(incidentId, statuses, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let incident = null;
  while (Date.now() < deadline) {
    incident = await Incident.findById(incidentId).lean();
    if (incident && statuses.includes(incident.status)) return incident;
    await sleep(500);
  }
  return incident;
}

// ---------------------------------------------------------------------------
// Scenario A — rider tracking failure
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Scenario A — rider tracking failure
// ---------------------------------------------------------------------------
async function runRiderTracking(run, params) {
  const { runId } = run;
  const orderId = String(run.orderId);
  const worker = sim.getWorker(orderId);
  const order = await Order.findById(orderId).lean();

  if (!order || !worker || order.status === "Delivered") {
    return finish(runId, "BLOCKED", {
      observed:
        "The selected order has no running rider simulation. Start the rider in the Delivery console first.",
    });
  }

  const before = {
    latitude: order.location.latitude,
    longitude: order.location.longitude,
    routeProgress: order.routeProgress || 0,
    lastSuccessfulLocationAt: order.tracking?.lastSuccessfulLocationAt,
  };

  const injectedAt = new Date();

  // Keep the injected tracking fault active until authorized manual recovery.
  faults.injectTrackingFault({
    orderId,
    mode: params.mode,
    generation: worker.generation,
    durationMs:
      params.mode === "device_offline" ? params.durationMs : 30000,
    runId,
    manualHold: true,
  });

  await step(
    runId,
    params.mode === "stuck_worker"
      ? `Stalled tracking worker generation ${worker.generation}; fault remains active until authorized manual recovery`
      : `Rider device marked offline; every location write will fail until authorized manual recovery`
  );

  // Wait for the tracking monitor to detect the injected failure.
  // const incident = await waitForIncident(
  //   {
  //     orderId: order._id,
  //     incidentType: tracking.STALE_TYPE,
  //     detectedAt: { $gte: injectedAt },
  //   },
  //   sim.STALE_AFTER_MS + 10000
  // );
const incident = await waitForIncident(
  {
    orderId: order._id,
    incidentType: tracking.STALE_TYPE,
    runId,
    detectedAt: { $gte: injectedAt },
  },
  sim.STALE_AFTER_MS + 10000
);
  if (!incident) {
    return finish(runId, "DEGRADED", {
      observed:
        "Tracking failure was injected, but no incident was detected within the expected window. The fault remains active; admin intervention is required.",
    });
  }

  await linkIncident(runId, incident._id);

  await step(
    runId,
    `Incident ${incident._id} detected by the tracking monitor (TTD ${incident.detectionTimeMs} ms)`
  );

  // Confirm that the last valid location was preserved.
  const during = await Order.findById(orderId).lean();

  if (!during?.location) {
    return finish(runId, "FAILED", {
      incidentId: incident._id,
      observed:
        "Order location could not be read after fault injection. The tracking fault remains active.",
    });
  }

  const preserved =
    sim.validCoordinates(
      during.location.latitude,
      during.location.longitude
    ) &&
    (during.routeProgress || 0) >= before.routeProgress;

  await step(
    runId,
    preserved
      ? `Last valid location preserved during the fault (${during.location.latitude.toFixed(5)}, ${during.location.longitude.toFixed(5)}, progress ${during.routeProgress})`
      : "Stored location was NOT preserved during the fault"
  );

  // Stop the Chaos Run when the incident reaches an approval or recovery state.
  // Do not automatically repair or clear the injected fault.
  const final = await waitForStatus(
    incident._id,
    [
      "awaiting_approval",
      "approved",
      "recovering",
      "verifying",
      "recovered",
      "degraded",
      "failed",
    ],
    60000
  );

  const after = await Order.findById(orderId).lean();

  const freshAfterDetection =
    after?.tracking?.lastSuccessfulLocationAt &&
    new Date(after.tracking.lastSuccessfulLocationAt) >
      new Date(incident.detectedAt);

  const evidence = {
    before,
    during: {
      latitude: during.location.latitude,
      longitude: during.location.longitude,
      routeProgress: during.routeProgress,
    },
    after: after
      ? {
          latitude: after.location.latitude,
          longitude: after.location.longitude,
          routeProgress: after.routeProgress,
          lastSuccessfulLocationAt:
            after.tracking?.lastSuccessfulLocationAt,
        }
      : null,
    preservedDuringFault: preserved,
    freshLocationAfterDetection: Boolean(freshAfterDetection),
    incidentStatus: final?.status,
    retryCount: final?.retryCount,
    ttdMs: final?.detectionTimeMs,
    ttrMs: final?.recoveryTimeMs,
  };

  // Admin approval or manual recovery is pending/in progress.
  if (
    [
      "awaiting_approval",
      "approved",
      "recovering",
      "verifying",
    ].includes(final?.status)
  ) {
    return finish(runId, "DEGRADED", {
      incidentId: incident._id,
      evidence,
      observed: `Failure detected successfully. Incident status: ${final.status}. Authorized admin approval and manual recovery are required. Tracking fault remains active.`,
    });
  }

  // PASSED is allowed only after successful, verified manual recovery.
  if (
    final?.status === "recovered" &&
    preserved &&
    freshAfterDetection
  ) {
    return finish(runId, "PASSED", {
      incidentId: incident._id,
      evidence,
      observed: `Stale tracking detected in ${final.detectionTimeMs} ms, worker restarted (${(final.retryCount || 0) + 1} attempt(s)), fresh location verified; TTR ${final.recoveryTimeMs} ms.`,
    });
  }

  if (final?.status === "degraded") {
    return finish(runId, "DEGRADED", {
      incidentId: incident._id,
      evidence,
      observed:
        "Recovery could not produce a fresh location. Last confirmed location is preserved and shown as stale.",
    });
  }

  if (final?.status === "failed") {
    return finish(runId, "FAILED", {
      incidentId: incident._id,
      evidence,
      observed:
        "Incident recovery failed. Admin intervention is required.",
    });
  }

  // Timeout or an unexpected status: do not clear the injected fault.
  return finish(runId, "DEGRADED", {
    incidentId: incident._id,
    evidence,
    observed: `Incident status is ${final?.status || "unknown"}. Tracking fault remains active pending admin intervention.`,
  });
}

// ---------------------------------------------------------------------------
// Scenario B — OSRM outage
// ---------------------------------------------------------------------------
async function runOsrmOutage(run, params) {
  const { runId } = run;
  let destination = DEFAULT_DESTINATION;

  if (run.orderId) {
    const order = await Order.findById(run.orderId).lean();
    if (sim.validCoordinates(order?.destinationLocation?.latitude, order?.destinationLocation?.longitude)) {
      destination = {
        latitude: order.destinationLocation.latitude,
        longitude: order.destinationLocation.longitude,
      };
    }
  }

  const origin = PICKUP;
  const routeKey = makeCacheKey(origin, destination);
  const circuitBefore = getCircuitStatus();
  if (circuitBefore.circuitState !== "CLOSED") {
    return finish(runId, "BLOCKED", {
      observed: `Routing circuit is ${circuitBefore.circuitState}. Wait for it to close before running this test.`,
    });
  }

  // Prefer an already cached, previously verified route. This makes repeat
  // Chaos Lab runs independent of an unnecessary extra baseline request.
  // If no cache exists, obtain a real OSRM route first; never invent geometry.
  let baseline = getCachedRouteForTest(routeKey);
  if (baseline) {
    await step(
      runId,
      `Reusing previously verified cached baseline route (${baseline.coordinates.length} points)`
    );
  } else {
    try {
      baseline = await getRoadRouteWithHealing(origin, destination);
      if (!Array.isArray(baseline.coordinates) || baseline.coordinates.length < 2) {
        throw new Error("Baseline route geometry is missing or invalid");
      }
      await step(
        runId,
        `Baseline route obtained from ${baseline.source} (${baseline.coordinates.length} points)`
      );
    } catch (error) {
      return finish(runId, "BLOCKED", {
        observed:
          `No verified cached route is available and the real OSRM baseline request failed (${error.message}). ` +
          "The outage was not injected. Restore OSRM connectivity or create a normal order route, then retry.",
        evidence: { routeKey, baselineAvailable: false, baselineError: error.message },
      });
    }
  }

  const injectedAt = new Date();
  configureRoutingChaos("always", { durationMs: params.durationMs, runId });
  await step(runId, `Injected bounded OSRM outage for ${params.durationMs} ms; automatic recovery is disabled`);

  let first;
  try {
    first = await getRoadRouteWithHealing(origin, destination);
  } catch (error) {
    first = {
      source: "error",
      degraded: true,
      attempts: null,
      message: error.message,
      circuit: getCircuitStatus(),
    };
  }

  await step(
    runId,
    `Request during outage: source=${first.source}, degraded=${first.degraded}, attempts=${first.attempts}, circuit=${first.circuit?.circuitState}`
  );

  // The routing service records the incident. Wait briefly because incident creation
  // happens inside the route wrapper and may complete just after the request returns.
  // const incident = await waitForIncident(
  //   { routeKey, detectedAt: { $gte: injectedAt } },
  //   5000
  // );
  const incident = await waitForIncident(
  {
    incidentType: "external_route_service_failure",
    runId,
    routeKey,
    detectedAt: { $gte: injectedAt },
  },
  10000
);

  if (incident) {
    await linkIncident(runId, incident._id);
    await step(runId, `Routing incident ${incident._id} recorded with status ${incident.status}`);
  }

  const evidence = {
    routeKey,
    baseline: {
      source: baseline?.source || "cache",
      points: baseline?.coordinates?.length || 0,
    },
    duringOutage: {
      source: first.source,
      degraded: first.degraded,
      attempts: first.attempts,
      circuit: first.circuit?.circuitState,
      message: first.message,
    },
    incidentStatus: incident?.status || null,
    manualApprovalRequired: Boolean(incident),
  };

  const fallbackWorked = first.source === "cache" && first.degraded;
  if (incident && fallbackWorked) {
    return finish(runId, "PASSED", {
      incidentId: incident._id,
      evidence,
      observed: "OSRM failure was detected and cached fallback served the request. Incident remains pending authorized admin approval and manual recovery; no automatic probe or repair was run.",
    });
  }

  return finish(runId, "DEGRADED", {
    incidentId: incident?._id,
    evidence,
    observed: `Outage injected; fallbackWorked=${fallbackWorked}; incident=${incident?.status || "not detected"}. The bounded fault will expire, but incident recovery requires an authorized admin.`,
  });
}

// ---------------------------------------------------------------------------
// Scenario C — database write failure
// // ---------------------------------------------------------------------------

// async function runDbFailure(run, params) {
//   const { runId } = run;
//   const op = "reliability-probe-write";
//   const expectedFailures = params.failCount;

//   if (mongoose.connection.readyState !== 1) {
//     return finish(runId, "BLOCKED", {
//       observed: "MongoDB is not connected; cannot run a controlled DB test.",
//     });
//   }

//   faults.injectDbFault({
//     op,
//     failCount: expectedFailures,
//     runId,
//   });

//   await step(
//     runId,
//     `Armed ${expectedFailures} simulated transient errors on '${op}'`
//   );

//   const failures = [];
//   const successfulWrites = [];

//   let incident = null;

//   try {
//     // Execute exactly the configured number of probe writes.
//     // Each injected failure should happen before MongoDB is contacted.
//     for (let attempt = 1; attempt <= expectedFailures; attempt += 1) {
//       const token = crypto.randomBytes(8).toString("hex");

//       try {
//         await faults.guardedDbOp(op, () =>
//           ReliabilityProbe.create({ runId, token })
//         );

//         successfulWrites.push(attempt);

//         await step(
//           runId,
//           `Probe attempt ${attempt}/${expectedFailures} unexpectedly succeeded`
//         );
//       } catch (error) {
//         failures.push({
//           attempt,
//           message: error.message,
//           retryable: Boolean(error.retryable),
//         });

//         await step(
//           runId,
//           `Probe attempt ${attempt}/${expectedFailures} failed as expected: ${error.message}`
//         );
//       }
//     }
//   } finally {
//     // Never leave the test fault armed for unrelated database operations.
//     faults.clearDbFault();

//     // Remove any probe records if an unexpected write succeeded.
//     await ReliabilityProbe.deleteMany({ runId }).catch((error) => {
//       console.error("Probe cleanup error:", error.message);
//     });
//   }

//   if (failures.length === 0) {
//     return finish(runId, "FAILED", {
//       observed:
//         "None of the injected database failures triggered. No incident was created.",
//       evidence: {
//         operation: op,
//         expectedFailures,
//         actualFailures: 0,
//         successfulWrites,
//       },
//     });
//   }

//   incident = await openIncident({
//     incidentType: "database_operation_failure",
//     service: "mongodb",
//     severity: "high",
//     source: "chaos_lab",
//     scenario: "db_failure",
//     runId,
//     customerScope: "global",
//     customerVisible: true,
//     diagnosis: failures[0].message,
//     evidence: {
//       operation: op,
//       expectedFailures,
//       actualFailures: failures.length,
//       successfulWrites: successfulWrites.length,
//       failures,
//       readyState: mongoose.connection.readyState,
//     },
//   });

//   await linkIncident(runId, incident._id);

//   await transition(incident._id, "diagnosing", {
//     note: "Classifying simulated database write failures",
//     rootCause:
//       "Simulated transient database write errors were raised by the test fault injector before MongoDB was contacted.",
//     evidence: {
//       operation: op,
//       expectedFailures,
//       actualFailures: failures.length,
//     },
//   });

//   await transition(incident._id, "awaiting_approval", {
//     note: "Diagnosis complete; awaiting authorized admin approval for manual recovery",
//     evidence: {
//       manualRecoveryRequired: true,
//     },
//   });

//   const final = await Incident.findById(incident._id).lean();

//   const testPassed =
//     failures.length === expectedFailures &&
//     successfulWrites.length === 0 &&
//     final?.status === "awaiting_approval";

//   return finish(runId, testPassed ? "PASSED" : "FAILED", {
//     incidentId: incident._id,
//     evidence: {
//       operation: op,
//       expectedFailures,
//       actualFailures: failures.length,
//       successfulWrites: successfulWrites.length,
//       failures,
//       incidentStatus: final?.status,
//       manualApprovalRequired: true,
//     },
//     observed: testPassed
//       ? `All ${expectedFailures} simulated database write attempts failed as expected before MongoDB was contacted. Incident is awaiting admin approval; no automatic recovery was executed.`
//       : `Database test did not fully match expectations: expected ${expectedFailures} failures, observed ${failures.length}, unexpected successful writes ${successfulWrites.length}, incident status ${final?.status || "unknown"}.`,
//   });
// }

async function runDbFailure(run, params) {
  const { runId } = run;
  const op = "reliability-probe-write";
  const expectedFailures = params.failCount;

  if (mongoose.connection.readyState !== 1) {
    return finish(runId, "BLOCKED", {
      observed: "MongoDB is not connected; cannot run a controlled DB test.",
    });
  }

  faults.injectDbFault({
    op,
    failCount: expectedFailures,
    runId,
  });

  await step(
    runId,
    `Armed ${expectedFailures} simulated transient errors on '${op}'`
  );

  const failures = [];
  const successfulWrites = [];

  let cleanup = {
    attempted: false,
    deletedCount: null,
    remainingRecords: null,
    passed: false,
    error: null,
  };

  try {
    for (let attempt = 1; attempt <= expectedFailures; attempt += 1) {
      const token = crypto.randomBytes(8).toString("hex");

      try {
        await faults.guardedDbOp(op, () =>
          ReliabilityProbe.create({ runId, token })
        );

        successfulWrites.push(attempt);

        await step(
          runId,
          `Probe attempt ${attempt}/${expectedFailures} unexpectedly succeeded`
        );
      } catch (error) {
        failures.push({
          attempt,
          message: error.message,
          retryable: Boolean(error.retryable),
        });

        await step(
          runId,
          `Probe attempt ${attempt}/${expectedFailures} failed: ${error.message}`
        );
      }
    }
  } finally {
    // Always disable the injected fault before further database operations.
    faults.clearDbFault();

    // Remove unexpected successful probe writes and verify cleanup.
    cleanup.attempted = true;

    try {
      const deletion = await ReliabilityProbe.deleteMany({ runId });
      cleanup.deletedCount = deletion.deletedCount;

      cleanup.remainingRecords = await ReliabilityProbe.countDocuments({
        runId,
      });

      cleanup.passed =
        cleanup.remainingRecords === 0;

      if (!cleanup.passed) {
        cleanup.error = "Probe records remain after cleanup.";
      }
    } catch (error) {
      cleanup.error = error.message;
      cleanup.passed = false;

      console.error("Database probe cleanup error:", error.message);
    }

    await step(
      runId,
      cleanup.passed
        ? "Probe cleanup verified: no temporary records remain"
        : `Probe cleanup verification failed: ${cleanup.error || "Unknown error"}`
    ).catch((error) => {
      console.error("Could not record cleanup step:", error.message);
    });
  }

  const evidence = {
    operation: op,
    expectedFailures,
    actualFailures: failures.length,
    successfulWrites: successfulWrites.length,
    failures,
    cleanup,
  };

  if (failures.length === 0) {
    return finish(runId, "FAILED", {
      evidence,
      observed:
        "No injected database failures were triggered. No incident was created.",
    });
  }

  const incident = await openIncident({
    incidentType: "database_operation_failure",
    service: "mongodb",
    severity: "high",
    source: "chaos_lab",
    scenario: "db_failure",
    runId,
    customerScope: "global",
    customerVisible: true,
    diagnosis: failures[0].message,
    evidence: {
      ...evidence,
      readyState: mongoose.connection.readyState,
    },
  });

  await linkIncident(runId, incident._id);

  await transition(incident._id, "diagnosing", {
    note: "Classifying simulated database write failures",
    rootCause:
      "Simulated transient database write errors were raised by the test fault injector before MongoDB was contacted.",
    evidence: {
      operation: op,
      expectedFailures,
      actualFailures: failures.length,
    },
  });

  await transition(incident._id, "awaiting_approval", {
    note: "Diagnosis complete; awaiting authorized admin approval for manual recovery",
    evidence: {
      manualRecoveryRequired: true,
    },
  });

  const final = await Incident.findById(incident._id).lean();

  const testPassed =
    failures.length === expectedFailures &&
    successfulWrites.length === 0 &&
    cleanup.passed &&
    final?.status === "awaiting_approval";

  return finish(runId, testPassed ? "PASSED" : "FAILED", {
    incidentId: incident._id,
    evidence: {
      ...evidence,
      incidentStatus: final?.status,
      manualApprovalRequired: true,
    },
    observed: testPassed
      ? `All ${expectedFailures} simulated database writes failed as expected. Probe cleanup passed. Incident is awaiting admin approval; no automatic recovery was executed.`
      : `Database test verification failed: expected ${expectedFailures} failures, observed ${failures.length}, successful writes ${successfulWrites.length}, cleanup passed=${cleanup.passed}, incident status=${final?.status || "unknown"}.`,
  });
}



// ---------------------------------------------------------------------------
// Scenario E — invalid tracking data
// ---------------------------------------------------------------------------
async function runInvalidData(run) {
  const { runId } = run;
  const order = await Order.findById(run.orderId).lean();
  if (!order || !sim.validCoordinates(order.location?.latitude, order.location?.longitude)) {
    return finish(runId, "BLOCKED", {
      observed: "Selected order not found or has no valid stored location.",
    });
  }

  const before = {
    latitude: order.location.latitude,
    longitude: order.location.longitude,
    routeProgress: order.routeProgress || 0,
  };
  const payloads = [
    { latitude: 999, longitude: 74.64 },
    { latitude: "abc", longitude: 74.64 },
    { latitude: 26.45, longitude: -500 },
    { latitude: null, longitude: null },
  ];

  const results = [];
  let incidentId = null;
  for (const payload of payloads) {
    try {
      await tracking.applyLocationUpdate(order._id, payload, { runId });
      results.push({ payload, rejected: false, statusCode: null });
      await step(runId, `Payload ${JSON.stringify(payload)} was ACCEPTED (unexpected)`);
    } catch (error) {
      results.push({
        payload,
        rejected: error.statusCode === 400,
        statusCode: error.statusCode || null,
        message: error.message,
      });
      incidentId = incidentId || error.incidentId || null;
      await step(runId, `Payload ${JSON.stringify(payload)} rejected: ${error.message}`);
    }
  }

  if (incidentId) await linkIncident(runId, incidentId);

  const after = await Order.findById(order._id).lean();
  const incident = incidentId ? await Incident.findById(incidentId).lean() : null;
  const allRejected = results.length === payloads.length && results.every((item) => item.rejected);
  const preserved = Boolean(
    after?.location &&
    sim.validCoordinates(after.location.latitude, after.location.longitude) &&
    (after.routeProgress || 0) >= before.routeProgress
  );

  const evidence = {
    results,
    before,
    after: after?.location
      ? {
          latitude: after.location.latitude,
          longitude: after.location.longitude,
          routeProgress: after.routeProgress,
        }
      : null,
    incidentStatus: incident?.status || null,
    manualApprovalRequired: Boolean(incident),
  };

  if (
  allRejected &&
  preserved &&
  incident &&
  incident.status === "awaiting_approval"
) {
    return finish(runId, "PASSED", {
      incidentId,
      evidence,
      observed: `All ${payloads.length} invalid payloads were rejected and the last valid location/progress was preserved. Incident remains ${incident.status}; admin approval is required for any incident closure.`,
    });
  }

  return finish(runId, "FAILED", {
    incidentId,
    evidence,
    observed: `Validation test failed: allRejected=${allRejected}, preserved=${preserved}, incident=${incident?.status || "none"}.`,
  });
}

// ---------------------------------------------------------------------------
// Scenario D — process crash (completed on the next startup)
// ---------------------------------------------------------------------------
async function runProcessCrash(run) {
  const { runId } = run;
  const status = crashDemoStatus();
  if (!status.available) {
    return finish(runId, "BLOCKED", { observed: status.reason });
  }

  const incident = await openIncident({
    incidentType: "api_process_crash",
    service: "healtrack-api",
    severity: "high",
    source: "chaos_lab",
    scenario: "process_crash",
    runId,
    customerScope: "global",
    customerVisible: true,
    diagnosis: "Controlled API process exit (code 1) triggered from the Chaos Lab.",
    evidence: { pid: process.pid, pmId: process.env.pm_id ?? null, uptimeSeconds: Math.floor(process.uptime()) },
  });
  await linkIncident(runId, incident._id);
  await transition(incident._id, "diagnosing", {
    note: "Process exit is intentional",
    rootCause: "Node.js process terminated; requests cannot be served until the supervisor restarts it.",
  });
  await transition(incident._id, "awaiting_approval", {
    note: "Crash detected; supervisor restart and health verification will be observed, but incident closure requires authorized admin approval",
    evidence: { manualRecoveryRequired: true },
  });
  await step(runId, `Incident ${incident._id} persisted; exiting process ${process.pid} in 500 ms`);

  setTimeout(() => process.exit(1), 500);
}

// Runs once after the server is listening again.
async function finalizeAfterStartup({ port }) {
  // A process restart is observable automatically, but it must not silently
  // approve or close the incident. The incident stays awaiting_approval.
  const crashIncidents = await Incident.find({
    incidentType: "api_process_crash",
    status: "awaiting_approval",
  });

  for (const incident of crashIncidents) {
    try {
      const dbOk =
        mongoose.connection.readyState === 1 &&
        (await mongoose.connection.db.admin().ping()).ok === 1;
      let healthOk = false;
      let healthStatus = null;

      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
          signal: AbortSignal.timeout(5000),
        });
        healthStatus = response.status;
        healthOk = response.ok;
      } catch {
        healthOk = false;
      }

      const oldPid = incident.evidence?.pid;
      const newProcess = oldPid !== process.pid;
      const checksPassed = dbOk && healthOk && newProcess;
      const detail = `MongoDB ping ${dbOk ? "ok" : "failed"}; GET /api/health -> ${healthStatus ?? "unreachable"}; new pid ${process.pid} (was ${oldPid}).`;

      await Incident.updateOne(
        { _id: incident._id, status: "awaiting_approval" },
        {
          $set: {
            "evidence.restartVerification": {
              checkedAt: new Date(),
              oldPid,
              newPid: process.pid,
              dbOk,
              healthStatus,
              healthOk,
              newProcess,
              passed: checksPassed,
              detail,
            },
          },
        }
      );

      await step(
        incident.runId,
        checksPassed
          ? "PM2 restart and startup health checks passed; incident remains awaiting admin approval"
          : `Startup verification did not fully pass: ${detail}`
      );

      if (incident.runId) {
        await finish(incident.runId, checksPassed ? "PASSED" : "DEGRADED", {
          incidentId: incident._id,
          evidence: { oldPid, newPid: process.pid, dbOk, healthStatus, healthOk, checksPassed },
          observed: checksPassed
            ? `PM2 restarted the API and startup health checks passed. Incident remains awaiting authorized admin approval; it has not been auto-recovered.`
            : `API restarted, but startup verification needs attention: ${detail}`,
        });
      }
    } catch (error) {
      console.error("Crash verification error:", error.message);
    }
  }

  // Any other run left RUNNING was interrupted by the restart.
  await ChaosRun.updateMany(
    { status: "RUNNING", scenario: { $ne: "process_crash" } },
    {
      $set: {
        status: "FAILED",
        observed: "Run interrupted by a server restart.",
        finishedAt: new Date(),
      },
      $push: {
        steps: { at: new Date(), message: "Run interrupted by a server restart" },
      },
    }
  );

  return crashIncidents.length;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
function validateRequest({ scenario, orderId, params = {} }) {
  const definition = SCENARIOS[scenario];
  if (!definition) {
    const error = new Error(`Unknown scenario. Use one of: ${Object.keys(SCENARIOS).join(", ")}`);
    error.statusCode = 400;
    throw error;
  }

  const clean = {};
  if (scenario === "rider_tracking") {
    clean.mode = ["stuck_worker", "device_offline"].includes(params.mode) ? params.mode : "stuck_worker";
    clean.durationMs = clamp(params.durationMs, 5000, 30000, 12000);
  }
  if (scenario === "osrm_outage") clean.durationMs = clamp(params.durationMs, 3000, 20000, 5000);
  if (scenario === "db_failure") clean.failCount = Math.round(clamp(params.failCount, 1, 5, 2));

  if (["running", "any"].includes(definition.requiresOrder) && !mongoose.isValidObjectId(orderId)) {
    const error = new Error("This scenario needs a valid orderId");
    error.statusCode = 400;
    throw error;
  }
  if (orderId && !mongoose.isValidObjectId(orderId)) {
    const error = new Error("Invalid orderId");
    error.statusCode = 400;
    throw error;
  }

  return { definition, params: clean };
}

async function startRun({ scenario, orderId, params, triggeredBy }) {
  const { definition, params: clean } = validateRequest({ scenario, orderId, params });

  // Validate scenario-specific prerequisites before persisting a ChaosRun.
  // This returns a clear 4xx response instead of creating a run that can only BLOCK.
  if (["rider_tracking", "invalid_tracking_data"].includes(scenario)) {
    const target = await Order.findById(orderId).lean();
    if (!target || target.status === "Delivered") {
      const error = new Error("Select an existing, non-delivered test order.");
      error.statusCode = 400;
      throw error;
    }
    const validLocation = sim.validCoordinates(
      target.location?.latitude,
      target.location?.longitude
    );
    if (!validLocation) {
      const error = new Error("The selected order has no valid last-known location.");
      error.statusCode = 400;
      throw error;
    }
    if (scenario === "rider_tracking" &&
        (target.status !== "Out for Delivery" || !sim.isRunning(orderId))) {
      const error = new Error("Rider tracking failure requires an Out for Delivery order with an active rider simulation.");
      error.statusCode = 409;
      throw error;
    }
  }

  if (activeRun) {
    const error = new Error(`Another Chaos Lab run is in progress (${activeRun.runId}). Wait for it to finish.`);
    error.statusCode = 409;
    throw error;
  }

  const runId = newRunId();
  activeRun = { runId, scenario };

  const injectedFault = {
    rider_tracking: `Tracking fault '${clean.mode}' on order ${orderId}`,
    osrm_outage: `OSRM wrapper fails all requests for ${clean.durationMs} ms`,
    db_failure: `${clean.failCount} simulated transient error(s) on a probe write`,
    invalid_tracking_data: `4 invalid coordinate payloads for order ${orderId}`,
    process_crash: "process.exit(1) under PM2",
  }[scenario];

  let run;
  try {
    run = await ChaosRun.create({
      runId,
      scenario,
      params: clean,
      orderId: orderId || null,
      injectedFault,
      expected: definition.expected,
      triggeredBy,
      steps: [{ at: new Date(), message: "Run created" }],
    });
  } catch (error) {
    activeRun = null;
    throw error;
  }

  const executors = {
    rider_tracking: runRiderTracking,
    osrm_outage: runOsrmOutage,
    db_failure: runDbFailure,
    invalid_tracking_data: runInvalidData,
    process_crash: runProcessCrash,
  };

  executors[scenario](run, clean)
    .catch(async (error) => {
      console.error(`Chaos run ${runId} error:`, error);
      await finish(runId, "FAILED", { observed: `Runner error: ${error.message}` }).catch(() => {});
    })
    // .finally(() => {
    //   activeRun = null;
    // });
    .finally(() => {
  if (activeRun?.runId === runId) {
    activeRun = null;
  }
});

  return run.toObject();
}

function resetFaults() {
  faults.clearAll();
  configureRoutingChaos("off");
  return { faults: faults.snapshot(), routing: getCircuitStatus() };
}

function getStatus() {
  return {
    activeRun,
    faults: faults.snapshot(),
    routing: getCircuitStatus(),
    crashDemo: crashDemoStatus(),
    supervised: isSupervised(),
  };
}

module.exports = {
  SCENARIOS,
  startRun,
  resetFaults,
  getStatus,
  crashDemoStatus,
  isSupervised,
  finalizeAfterStartup,
};
