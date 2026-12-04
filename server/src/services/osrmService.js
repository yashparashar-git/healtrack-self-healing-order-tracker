const Incident = require("../models/Incident");
const {
  openIncident,
  transition,
  OPEN_STATUSES,
} = require("./incidentLifecycle");

const OSRM_BASE_URL = (
  process.env.OSRM_BASE_URL || "https://router.project-osrm.org"
).replace(/\/+$/, "");

const MAX_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 8000;
const COOLDOWN_MS = 10000;
const MAX_CACHED_ROUTES = 200;
const MAX_CHAOS_DURATION_MS = 60000;

const routingState = {
  circuitState: "CLOSED",
  consecutiveFailures: 0,
  circuitOpenedAt: null,
  probeInProgress: false,

  failureMode: "off",
  failOnceConsumed: false,
  chaosRunId: null,
  chaosExpiresAt: null,
  chaosTimer: null,

  lastProbe: null,
  lastKnownRoutes: new Map(),
  activeRoutingIncidents: new Map(),
  routingRecoveriesInProgress: new Set(),
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isValidPoint(point) {
  return Boolean(
    point &&
      Number.isFinite(Number(point.latitude)) &&
      Number.isFinite(Number(point.longitude)) &&
      Number(point.latitude) >= -90 &&
      Number(point.latitude) <= 90 &&
      Number(point.longitude) >= -180 &&
      Number(point.longitude) <= 180
  );
}

function makeCacheKey(origin, destination) {
  if (!isValidPoint(origin) || !isValidPoint(destination)) {
    throw new Error("Invalid route coordinates");
  }

  return [
    Number(origin.longitude).toFixed(6),
    Number(origin.latitude).toFixed(6),
    ">",
    Number(destination.longitude).toFixed(6),
    Number(destination.latitude).toFixed(6),
  ].join(",").replace(",>,", ">");
}

function parseCacheKey(key) {
  if (typeof key !== "string") return null;

  const parts = key.split(">");
  if (parts.length !== 2) return null;

  const origin = parts[0].replace(/,$/, "").split(",").map(Number);
  const destination = parts[1].replace(/^,/, "").split(",").map(Number);

  if (
    origin.length !== 2 ||
    destination.length !== 2 ||
    !origin.every(Number.isFinite) ||
    !destination.every(Number.isFinite)
  ) {
    return null;
  }

  const result = {
    origin: {
      longitude: origin[0],
      latitude: origin[1],
    },
    destination: {
      longitude: destination[0],
      latitude: destination[1],
    },
  };

  if (!isValidPoint(result.origin) || !isValidPoint(result.destination)) {
    return null;
  }

  return result;
}

function getCircuitStatus() {
  return {
    circuitState: routingState.circuitState,
    consecutiveFailures: routingState.consecutiveFailures,
    circuitOpenedAt: routingState.circuitOpenedAt,
    probeInProgress: routingState.probeInProgress,
    failureMode: routingState.failureMode,
    chaosRunId: routingState.chaosRunId,
    chaosExpiresAt: routingState.chaosExpiresAt,
    lastProbe: routingState.lastProbe,
    cachedRoutes: routingState.lastKnownRoutes.size,
  };
}

function openCircuit() {
  routingState.circuitState = "OPEN";
  routingState.circuitOpenedAt = new Date();
  routingState.probeInProgress = false;
}

function closeCircuit() {
  routingState.circuitState = "CLOSED";
  routingState.consecutiveFailures = 0;
  routingState.circuitOpenedAt = null;
  routingState.probeInProgress = false;
}

function configureRoutingChaos(failureMode, options = {}) {
  const allowedModes = ["off", "once", "always"];

  if (!allowedModes.includes(failureMode)) {
    throw new Error("Invalid routing failure mode");
  }

  if (routingState.chaosTimer) {
    clearTimeout(routingState.chaosTimer);
    routingState.chaosTimer = null;
  }

  if (failureMode === "off") {
    routingState.failureMode = "off";
    routingState.failOnceConsumed = false;
    routingState.chaosRunId = null;
    routingState.chaosExpiresAt = null;

    return getCircuitStatus();
  }

  const durationMs = Math.min(
    Math.max(Number(options.durationMs) || 5000, 1000),
    MAX_CHAOS_DURATION_MS
  );

  routingState.failureMode = failureMode;
  routingState.failOnceConsumed = false;
  routingState.chaosRunId = options.runId || null;
  routingState.chaosExpiresAt = new Date(Date.now() + durationMs);

  const expectedRunId = routingState.chaosRunId;

  routingState.chaosTimer = setTimeout(() => {
    // An old timer must never disable a newer Chaos Lab run.
    if (routingState.chaosRunId !== expectedRunId) return;

    routingState.failureMode = "off";
    routingState.failOnceConsumed = false;
    routingState.chaosRunId = null;
    routingState.chaosExpiresAt = null;
    routingState.chaosTimer = null;
  }, durationMs);

  routingState.chaosTimer.unref?.();

  return getCircuitStatus();
}

function clearRoutingChaosForRun(runId) {
  if (!runId || routingState.chaosRunId !== runId) {
    return false;
  }

  if (routingState.chaosTimer) {
    clearTimeout(routingState.chaosTimer);
    routingState.chaosTimer = null;
  }

  routingState.failureMode = "off";
  routingState.failOnceConsumed = false;
  routingState.chaosRunId = null;
  routingState.chaosExpiresAt = null;

  return true;
}

function shouldInjectChaos() {
  if (routingState.failureMode === "off") return false;

  if (
    routingState.chaosExpiresAt &&
    Date.now() >= routingState.chaosExpiresAt.getTime()
  ) {
    if (routingState.chaosTimer) {
      clearTimeout(routingState.chaosTimer);
      routingState.chaosTimer = null;
    }

    routingState.failureMode = "off";
    routingState.failOnceConsumed = false;
    routingState.chaosRunId = null;
    routingState.chaosExpiresAt = null;

    return false;
  }

  if (routingState.failureMode === "once") {
    if (routingState.failOnceConsumed) return false;
    routingState.failOnceConsumed = true;
  }

  return true;
}
function cacheRoute(route) {
  if (!route?.routeKey || !Array.isArray(route.coordinates)) return;

  routingState.lastKnownRoutes.delete(route.routeKey);
  routingState.lastKnownRoutes.set(route.routeKey, {
    ...route,
    cachedAt: new Date(),
  });

  while (routingState.lastKnownRoutes.size > MAX_CACHED_ROUTES) {
    const oldestKey = routingState.lastKnownRoutes.keys().next().value;
    routingState.lastKnownRoutes.delete(oldestKey);
  }
}

function getCachedRoute(routeKey) {
  const cached = routingState.lastKnownRoutes.get(routeKey);
  if (!cached) return null;

  // Refresh LRU position.
  routingState.lastKnownRoutes.delete(routeKey);
  routingState.lastKnownRoutes.set(routeKey, cached);

  return {
    ...cached,
    source: "cache",
    degraded: true,
  };
}

function makeFallback(routeKey) {
  const cached = getCachedRoute(routeKey);

  if (!cached) return null;

  return {
    ...cached,
    degraded: true,
    fallback: true,
  };
}

function classifyRoutingError(error) {
  if (error?.code === "CHAOS_INJECTED") {
    return "Chaos Lab injected an OSRM routing failure";
  }

  if (error?.name === "AbortError" || error?.name === "TimeoutError") {
    return "OSRM request timed out";
  }

  return error?.message || "Unknown routing service failure";
}

async function requestOsrmRoute(origin, destination) {
  if (!isValidPoint(origin) || !isValidPoint(destination)) {
    throw new Error("Invalid origin or destination coordinates");
  }

  if (shouldInjectChaos()) {
    const error = new Error("OSRM failure injected by Chaos Lab");
    error.code = "CHAOS_INJECTED";
    error.runId = routingState.chaosRunId;
    throw error;
  }

  const routeKey = makeCacheKey(origin, destination);

  const coordinates = [
    `${Number(origin.longitude)},${Number(origin.latitude)}`,
    `${Number(destination.longitude)},${Number(destination.latitude)}`,
  ].join(";");

  const url =
    `${OSRM_BASE_URL}/route/v1/driving/${coordinates}` +
    "?overview=full&geometries=geojson&steps=true";

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(`OSRM returned HTTP ${response.status}`);
    }

    const data = await response.json();

    if (
      data.code !== "Ok" ||
      !Array.isArray(data.routes) ||
      !data.routes[0]
    ) {
      throw new Error(data.message || "OSRM returned no route");
    }

    const selected = data.routes[0];
    const routeCoordinates = selected.geometry?.coordinates;

    if (
      !Array.isArray(routeCoordinates) ||
      routeCoordinates.length < 2
    ) {
      throw new Error("OSRM returned invalid route geometry");
    }

     const route = {
      routeKey,
      coordinates: routeCoordinates,
      distanceMeters: selected.distance,
      durationSeconds: selected.duration,
      distance: selected.distance,
      duration: selected.duration,
      steps: selected.legs?.flatMap((leg) => leg.steps || []) || [],
      source: "osrm",
      degraded: false,
      fetchedAt: new Date(),
    };

    const validation = validateRouteForRecovery(route);

    if (!validation.passed) {
      throw new Error(validation.detail);
    }

    return route;
  } finally {
    clearTimeout(timeout);
  }
}
async function findActiveIncident(routeKey) {
  const cachedId = routingState.activeRoutingIncidents.get(routeKey);

  if (cachedId) {
    const cachedIncident = await Incident.findById(cachedId);
    if (cachedIncident && OPEN_STATUSES.includes(cachedIncident.status)) {
      return cachedIncident;
    }

    routingState.activeRoutingIncidents.delete(routeKey);
  }

  const incident = await Incident.findOne({
    incidentType: "external_route_service_failure",
    routeKey: { $in: [routeKey, routeKey.replace(">", ",>,")] },
    status: { $in: OPEN_STATUSES },
  }).sort({ detectedAt: -1 });

  if (incident) {
    routingState.activeRoutingIncidents.set(routeKey, incident._id);
  }

  return incident;
}
async function appendIncidentEvidence(incident, name, detail) {
  if (!incident?._id) return;

  const result = await Incident.updateOne(
    { _id: incident._id },
    {
      $push: {
        "evidence.events": {
          name,
          detail,
          at: new Date(),
        },
      },
    }
  );

  if (result.matchedCount === 0) {
    const error = new Error("Incident not found while saving evidence.");
    error.statusCode = 404;
    throw error;
  }
}

async function recordRoutingEvent(event, routeKey, details = {}) {
  let incident = await findActiveIncident(routeKey);

  if (event !== "failure") {
    if (incident) {
      await appendIncidentEvidence(incident, event, details);
    }
    return incident;
  }

  if (!incident) {
    incident = await openIncident({
      incidentType: "external_route_service_failure",
      service: "osrm-routing-service",
      severity: "high",
      source: details.runId ? "chaos_lab" : "monitor",
      scenario: details.runId ? "osrm_outage" : "routing_service_failure",
      runId: details.runId || undefined,
      customerScope: "global",
      customerVisible: true,
      routeKey,
      faultStartedAt: details.faultStartedAt || new Date(),
      diagnosis: classifyRoutingError(details.error),
      evidence: {
        routeKey,
        events: [
          {
            name: "routing_failure",
            detail: classifyRoutingError(details.error),
            at: new Date(),
          },
        ],
        attempts: details.attempts || 0,
        circuitState: details.circuitState || "CLOSED",
      },
    });

    await transition(incident._id, "diagnosing", {
      note: "Routing service failure detected; collecting diagnostic evidence",
      evidence: {
        routeKey,
        failure: classifyRoutingError(details.error),
      },
    });

    await transition(incident._id, "awaiting_approval", {
      note: "Routing diagnosis recorded; awaiting authorized admin approval",
      evidence: {
        manualRecoveryRequired: true,
        runId: details.runId || null,
      },
    });
  } else {
    await appendIncidentEvidence(incident, "additional_routing_failure", {
      message: classifyRoutingError(details.error),
      attempts: details.attempts || 0,
      circuitState: details.circuitState || "CLOSED",
    });
  }

  routingState.activeRoutingIncidents.set(routeKey, incident._id);
  return incident;
}


async function getRoadRouteWithHealing(origin, destination) {
  if (!isValidPoint(origin) || !isValidPoint(destination)) {
    throw new Error("Invalid route coordinates");
  }

  const routeKey = makeCacheKey(origin, destination);

  if (routingState.circuitState === "OPEN") {
    const openedAt = routingState.circuitOpenedAt
      ? routingState.circuitOpenedAt.getTime()
      : Date.now();

    if (Date.now() - openedAt < COOLDOWN_MS) {
      const fallback = makeFallback(routeKey);

      if (fallback) {
        return {
          ...fallback,
          attempts: 0,
          circuit: getCircuitStatus(),
        };
      }

      const error = new Error(
        "Routing circuit is open and no cached route is available"
      );
      error.statusCode = 503;
      error.circuit = getCircuitStatus();
      throw error;
    }

    routingState.circuitState = "HALF_OPEN";
  }

  if (
    routingState.circuitState === "HALF_OPEN" &&
    routingState.probeInProgress
  ) {
    const fallback = makeFallback(routeKey);

    if (fallback) {
      return {
        ...fallback,
        attempts: 0,
        circuit: getCircuitStatus(),
      };
    }

    const error = new Error(
      "Routing half-open probe is already in progress"
    );
    error.statusCode = 503;
    throw error;
  }

  if (routingState.circuitState === "HALF_OPEN") {
    routingState.probeInProgress = true;
  }

  let lastError = null;
  let injectedError = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    attempts = attempt;

    try {
      // Only OSRM request and route validation determine routing success.
      const route = await requestOsrmRoute(origin, destination);
      const validation = validateRouteForRecovery(route);

      if (!validation.passed) {
        throw new Error(validation.detail);
      }

      // Valid route received: update cache and circuit state.
      cacheRoute(route);
      closeCircuit();

      routingState.lastProbe = {
        at: new Date(),
        ok: true,
        attempts,
      };

      // Evidence logging must not turn a successful route into a failure.
      try {
        await recordRoutingEvent("service_restored", routeKey, {
          attempts,
          circuitState: routingState.circuitState,
        });
      } catch (evidenceError) {
        console.error(
          "Could not record routing restoration evidence:",
          evidenceError.message
        );
      }

      return {
        ...route,
        attempts,
        circuit: getCircuitStatus(),
      };
    } catch (error) {
      lastError = error;
      if (error.code === "CHAOS_INJECTED") injectedError = error;
      routingState.consecutiveFailures += 1;

      if (attempt < MAX_ATTEMPTS) {
        await sleep(300 * attempt);
      }
    }
  }

  openCircuit();

  routingState.lastProbe = {
    at: new Date(),
    ok: false,
    attempts,
    error: classifyRoutingError(lastError),
  };

  const incident = await recordRoutingEvent("failure", routeKey, {
    error: injectedError || lastError,
    attempts,
    circuitState: routingState.circuitState,
    faultStartedAt: new Date(),
    runId: injectedError?.runId || null,
  });

  const fallback = makeFallback(routeKey);

  if (fallback) {
    return {
      ...fallback,
      attempts,
      incidentId: incident?._id || null,
      circuit: getCircuitStatus(),
    };
  }

  const error = new Error(
    `Routing service unavailable: ${classifyRoutingError(lastError)}`
  );

  error.statusCode = 502;
  error.attempts = attempts;
  error.incidentId = incident?._id || null;
  error.circuit = getCircuitStatus();

  throw error;
}
function validateRouteForRecovery(route) {
  if (!route) {
    return { passed: false, detail: "No route was returned." };
  }

  if (
    typeof route.distance !== "number" ||
    !Number.isFinite(route.distance) ||
    route.distance <= 0
  ) {
    return { passed: false, detail: "Route distance is invalid." };
  }

  if (
    typeof route.duration !== "number" ||
    !Number.isFinite(route.duration) ||
    route.duration <= 0
  ) {
    return { passed: false, detail: "Route duration is invalid." };
  }

  if (
    !Array.isArray(route.coordinates) ||
    route.coordinates.length < 2
  ) {
    return {
      passed: false,
      detail: "Route must contain at least two coordinates.",
    };
  }

  for (const coordinate of route.coordinates) {
    if (
      !Array.isArray(coordinate) ||
      coordinate.length < 2 ||
      typeof coordinate[0] !== "number" ||
      typeof coordinate[1] !== "number" ||
      !Number.isFinite(coordinate[0]) ||
      !Number.isFinite(coordinate[1]) ||
      coordinate[0] < -180 ||
      coordinate[0] > 180 ||
      coordinate[1] < -90 ||
      coordinate[1] > 90
    ) {
      return {
        passed: false,
        detail: "Route contains invalid longitude/latitude coordinates.",
      };
    }
  }

  return {
    passed: true,
    detail:
      `Verified ${route.coordinates.length} route points, ` +
      `distance ${route.distance} metres and duration ${route.duration} seconds.`,
  };
}

async function recoverRoutingManually(incidentId, admin) {
  const incident = await Incident.findById(incidentId);

  if (!incident) {
    const error = new Error("Routing incident not found.");
    error.statusCode = 404;
    throw error;
  }

  if (
    incident.incidentType !== "external_route_service_failure" ||
    incident.service !== "osrm-routing-service"
  ) {
    const error = new Error(
      "This incident is not a supported routing incident."
    );
    error.statusCode = 400;
    throw error;
  }

  // Require the authenticated executing admin.
  if (!admin?.adminId || admin.adminRole !== "admin") {
    const error = new Error(
      "Authenticated admin identity is required for routing recovery."
    );
    error.statusCode = 403;
    throw error;
  }

  // Recovery can only be executed by the admin who approved it.
  if (
    incident.status !== "approved" ||
    incident.approval?.decision !== "approved" ||
    !incident.approval?.adminId ||
    incident.approval?.adminRole !== "admin"
  ) {
    const error = new Error(
      "Routing recovery requires an approved admin decision."
    );
    error.statusCode = 403;
    throw error;
  }

  if (
    String(admin.adminId) !== String(incident.approval.adminId)
  ) {
    const error = new Error(
      "Only the admin who approved this incident can execute routing recovery."
    );
    error.statusCode = 403;
    throw error;
  }

  const recoveryKey = String(incidentId);

  if (routingState.routingRecoveriesInProgress.has(recoveryKey)) {
    const error = new Error(
      "Recovery is already running for this incident."
    );
    error.statusCode = 409;
    throw error;
  }

  if (routingState.failureMode !== "off" &&
      routingState.chaosRunId !== incident.runId) {
    const error = new Error("Another routing fault is active; recovery cannot proceed.");
    error.statusCode = 409;
    throw error;
  }

  const parsed = parseCacheKey(incident.routeKey);

  if (!parsed) {
    const error = new Error("Incident route coordinates are invalid.");
    error.statusCode = 422;
    throw error;
  }

  routingState.routingRecoveriesInProgress.add(recoveryKey);

  try {
    await transition(incident._id, "recovering", {
      note: "The approving admin started manual OSRM routing recovery.",
      evidence: {
        recoveryStartedAt: new Date(),
        approvedBy: String(incident.approval.adminId),
        executedBy: String(admin.adminId),
      },
    });

    // Clear only the Chaos Lab fault belonging to this incident.
    // Never disable an unrelated or newer Chaos Lab run.
    let matchingChaosFaultCleared = false;

    if (incident.source === "chaos_lab" && incident.runId) {
      matchingChaosFaultCleared = clearRoutingChaosForRun(
        incident.runId
      );
    }

    await appendIncidentEvidence(
      incident,
      "manual_recovery_started",
      {
        approvedBy: String(incident.approval.adminId),
        executedBy: String(admin.adminId),
        matchingChaosFaultCleared,
        runId: incident.runId || null,
      }
    );

    let verifiedRoute = null;
    let verification = null;
    let lastError = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const route = await requestOsrmRoute(
          parsed.origin,
          parsed.destination
        );

        const result = validateRouteForRecovery(route);

        if (!result.passed) {
          throw new Error(result.detail);
        }

        verifiedRoute = route;
        verification = result;

        await appendIncidentEvidence(
          incident,
          "recovery_attempt_succeeded",
          {
            attempt,
            detail: result.detail,
          }
        );

        break;
      } catch (error) {
        lastError = error;

        await appendIncidentEvidence(
          incident,
          "recovery_attempt_failed",
          {
            attempt,
            message: error.message,
          }
        );

        if (attempt < MAX_ATTEMPTS) {
          await sleep(500 * attempt);
        }
      }
    }

    if (!verifiedRoute || verification?.passed !== true) {
      const detail =
        lastError?.message || "Routing verification failed.";

      await transition(incident._id, "degraded", {
        note: "Manual routing recovery could not be verified.",
        evidence: {
          verification: {
            passed: false,
            detail,
            checkedAt: new Date(),
          },
          matchingChaosFaultCleared,
        },
      });

      return {
        status: "degraded",
        verification: {
          passed: false,
          detail,
        },
      };
    }

    await transition(incident._id, "verifying", {
      note: "Fresh OSRM route obtained; performing final route verification.",
      evidence: {
        routeDistance: verifiedRoute.distance,
        routeDuration: verifiedRoute.duration,
        routePoints: verifiedRoute.coordinates.length,
      },
    });

    // Validate again immediately before closing the incident.
    const finalVerification = validateRouteForRecovery(verifiedRoute);

    if (!finalVerification.passed) {
      await transition(incident._id, "degraded", {
        note: "Final OSRM route verification failed.",
        evidence: {
          verification: {
            passed: false,
            detail: finalVerification.detail,
            checkedAt: new Date(),
          },
        },
      });

      return {
        status: "degraded",
        verification: {
          passed: false,
          detail: finalVerification.detail,
        },
      };
    }

    // Reset the circuit only after a fresh route passes verification.
    closeCircuit();

    const circuit = getCircuitStatus();

    if (
      circuit.circuitState !== "CLOSED" ||
      circuit.consecutiveFailures !== 0 ||
      circuit.probeInProgress
    ) {
      throw new Error(
        "Routing circuit did not return to a healthy CLOSED state."
      );
    }

    // The lifecycle transition saves verification and recovered status
    // together. Do not separately save the older incident document here.
    const recoveredIncident = await transition(
      incident._id,
      "recovered",
      {
        note: "Manual OSRM recovery completed and final route verification passed.",
        verification: {
          passed: true,
          detail: finalVerification.detail,
        },
        action: {
          name: "osrm_manual_recovery_verified",
          ok: true,
          detail: finalVerification.detail,
        },
        evidence: {
          recoveredAt: new Date(),
          routeDistance: verifiedRoute.distance,
          routeDuration: verifiedRoute.duration,
          routePoints: verifiedRoute.coordinates.length,
          matchingChaosFaultCleared,
          circuitState: circuit.circuitState,
          consecutiveFailures: circuit.consecutiveFailures,
          executedBy: String(admin.adminId),
        },
      }
    );

    if (
      recoveredIncident.status !== "recovered" ||
      recoveredIncident.verification?.passed !== true
    ) {
      throw new Error(
        "Incident recovery status could not be confirmed after verification."
      );
    }

    // Cache only after the incident has been successfully verified.
    cacheRoute(verifiedRoute);

    routingState.activeRoutingIncidents.delete(incident.routeKey);

    routingState.lastProbe = {
      at: new Date(),
      ok: true,
      attempts: MAX_ATTEMPTS,
      recovery: true,
    };

    return {
      status: recoveredIncident.status,
      route: verifiedRoute,
      verification: recoveredIncident.verification,
      circuit: getCircuitStatus(),
    };
  } catch (error) {
    const current = await Incident.findById(incidentId).catch(
      () => null
    );

    if (
      current &&
      ["recovering", "verifying"].includes(current.status)
    ) {
      await transition(current._id, "degraded", {
        note: "Routing recovery stopped before successful verification.",
        evidence: {
          recoveryError: error.message,
        },
      }).catch((transitionError) => {
        console.error(
          "Could not record degraded routing recovery:",
          transitionError.message
        );
      });
    }

    throw error;
  } finally {
    routingState.routingRecoveriesInProgress.delete(recoveryKey);
  }
}

module.exports = {
  getRoadRouteWithHealing,
  configureRoutingChaos,
  getCircuitStatus,
  makeCacheKey,
  // Read-only cache access is used by the Chaos Lab to reuse a route that was
  // already obtained during normal order creation. It never fabricates a route.
  getCachedRouteForTest: (routeKey) => {
    const cached = getCachedRoute(routeKey);
    return cached ? { ...cached } : null;
  },
  recoverRoutingManually,
  clearRoutingChaosForRun,
};