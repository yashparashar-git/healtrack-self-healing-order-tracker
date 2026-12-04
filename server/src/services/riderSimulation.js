
const Order = require("../models/Order");
const { getTrackingFault, guardedDbOp } = require("./faultInjector");

const STATUSES = [
  "Placed",
  "Confirmed",
  "Preparing",
  "Out for Delivery",
  "Delivered",
];

const UPDATE_INTERVAL_MS = 3000;
const STALE_AFTER_MS = Math.round(UPDATE_INTERVAL_MS * 2.5);

const workers = new Map();
const recentlyStopped = new Map();
const startLocks = new Map();

let nextGeneration = 1;

function markStopped(orderId) {
  recentlyStopped.set(String(orderId), Date.now());
}

function wasRecentlyStopped(orderId) {
  const at = recentlyStopped.get(String(orderId));

  if (!at) return false;

  if (Date.now() - at > STALE_AFTER_MS * 2) {
    recentlyStopped.delete(String(orderId));
    return false;
  }

  return true;
}

function validCoordinates(latitude, longitude) {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function isCurrentWorker(orderId, generation) {
  const worker = workers.get(String(orderId));

  return Boolean(worker && worker.generation === generation);
}

function stopWorker(orderId, generation = null) {
  orderId = String(orderId);

  const worker = workers.get(orderId);

  if (!worker) return false;

  // An old tick must never stop a newer worker.
  if (
    generation !== null &&
    worker.generation !== generation
  ) {
    return false;
  }

  clearInterval(worker.timer);
  workers.delete(orderId);

  return true;
}

async function writeConfirmedLocation(
  order,
  { latitude, longitude, progress, status },
  { requireActive = false } = {}
) {
  if (!validCoordinates(latitude, longitude)) {
    throw new Error("Refusing to persist invalid rider coordinates");
  }

  const filter = { _id: order._id };

  if (requireActive) {
    filter["tracking.simulationActive"] = true;
  }

  const now = new Date();

  const update = {
    $set: {
      "location.latitude": latitude,
      "location.longitude": longitude,
      "location.updatedAt": now,
      // "tracking.lastSuccessfulLocationAt": now,
      // "tracking.consecutiveFailures": 0,
      "tracking.lastSuccessfulLocationAt": now,
"tracking.consecutiveFailures": 0,
"tracking.lastError": null,
"tracking.lastErrorAt": null,
    },
  };

  if (status) {
    update.$set.status = status;
  }

  if (Number.isInteger(progress)) {
    update.$max = { routeProgress: progress };
  }

  let result;

  await guardedDbOp("tracking-location-write", async () => {
    result = await Order.updateOne(filter, update);
  });

  return Boolean(result && result.matchedCount > 0);
}

async function recordTrackingFailure(orderId, message) {
  try {
    await Order.updateOne(
      { _id: orderId },
      {
        $set: {
          "tracking.lastError": message,
          "tracking.lastErrorAt": new Date(),
        },
        $inc: {
          "tracking.consecutiveFailures": 1,
        },
      }
    );
  } catch (error) {
    console.error(
      "Unable to record tracking failure:",
      error.message
    );
  }
}

async function setSimulationActive(orderId, active) {
  return Order.updateOne(
    { _id: orderId },
    {
      $set: {
        "tracking.simulationActive": active,
      },
    }
  );
}

async function stopCurrentWorker(orderId, generation) {
  orderId = String(orderId);

  if (!isCurrentWorker(orderId, generation)) {
    return false;
  }

  markStopped(orderId);
  stopWorker(orderId, generation);

  await setSimulationActive(orderId, false);

  return true;
}

async function tick(orderId, generation) {
  orderId = String(orderId);

  const worker = workers.get(orderId);

  if (
    !worker ||
    worker.generation !== generation ||
    worker.tickInProgress
  ) {
    return;
  }

  worker.tickInProgress = true;
  worker.lastTickAt = Date.now();

  try {
    const fault = getTrackingFault(orderId, generation);

    if (fault?.mode === "stuck_worker") {
      return;
    }

    const order = await Order.findById(orderId);

    if (!isCurrentWorker(orderId, generation)) {
      return;
    }

    if (!order || order.status === "Delivered") {
      await stopCurrentWorker(orderId, generation);
      return;
    }

    if (fault?.mode === "device_offline") {
      throw new Error(
        "Rider device is not reporting a location (network unreachable)"
      );
    }

    const statusIndex = STATUSES.indexOf(order.status);
    const outForDeliveryIndex = STATUSES.indexOf("Out for Delivery");

    if (statusIndex < 0) {
      await stopCurrentWorker(orderId, generation);
      return;
    }

    // Move through normal order statuses before rider movement.
    if (statusIndex < outForDeliveryIndex) {
      const nextStatus = STATUSES[statusIndex + 1];

      if (!isCurrentWorker(orderId, generation)) {
        return;
      }

      const latitude = Number(order.location?.latitude);
      const longitude = Number(order.location?.longitude);

      if (!validCoordinates(latitude, longitude)) {
        throw new Error(
          "Current saved rider location is invalid. Last valid location retained."
        );
      }

      const saved = await writeConfirmedLocation(
        order,
        {
          latitude,
          longitude,
          status: nextStatus,
        },
        { requireActive: true }
      );

      if (!isCurrentWorker(orderId, generation)) {
        return;
      }

      if (!saved) {
        await stopCurrentWorker(orderId, generation);
        return;
      }

      worker.lastWriteAt = Date.now();

      console.log(
        `HealTrack order ${order.orderNumber}: ${nextStatus}`
      );

      return;
    }

    const route = order.routeCoordinates || [];

    if (route.length < 2) {
      throw new Error("Delivery route has insufficient coordinates");
    }

    const rawProgress = Number(order.routeProgress ?? 0);

    if (
      !Number.isInteger(rawProgress) ||
      rawProgress < 0 ||
      rawProgress >= route.length
    ) {
      throw new Error(
        "Saved route progress is invalid. Rider location was not changed."
      );
    }

    const nextIndex = Math.min(
      rawProgress + 1,
      route.length - 1
    );

    const point = route[nextIndex];

    // Stored route points use [longitude, latitude].
    if (
      !Array.isArray(point) ||
      point.length < 2 ||
      !validCoordinates(Number(point[1]), Number(point[0]))
    ) {
      throw new Error(
        `Route point ${nextIndex} is invalid. Last valid location retained.`
      );
    }

    const reachedDestination = nextIndex >= route.length - 1;
    const destination = order.destinationLocation;

    const destinationLatitude = Number(destination?.latitude);
    const destinationLongitude = Number(destination?.longitude);

    const useDestination =
      reachedDestination &&
      validCoordinates(
        destinationLatitude,
        destinationLongitude
      );

    const latitude = useDestination
      ? destinationLatitude
      : Number(point[1]);

    const longitude = useDestination
      ? destinationLongitude
      : Number(point[0]);

    if (!isCurrentWorker(orderId, generation)) {
      return;
    }

    const saved = await writeConfirmedLocation(
      order,
      {
        latitude,
        longitude,
        progress: nextIndex,
        status: reachedDestination ? "Delivered" : undefined,
      },
      { requireActive: true }
    );

    if (!isCurrentWorker(orderId, generation)) {
      return;
    }

    if (!saved) {
      await stopCurrentWorker(orderId, generation);
      return;
    }

    worker.lastWriteAt = Date.now();

    console.log(
      `HealTrack rider moved: ${order.orderNumber}, route point ${nextIndex}/${route.length - 1}`
    );

    if (reachedDestination) {
      await stopCurrentWorker(orderId, generation);

      console.log(
        `HealTrack order ${order.orderNumber} delivered successfully`
      );
    }
  } catch (error) {
    if (isCurrentWorker(orderId, generation)) {
      worker.lastError = error.message;

      console.error(
        `Tracking simulation error for ${orderId}:`,
        error.message
      );

      await recordTrackingFailure(orderId, error.message);
    }
  } finally {
    // This only changes the old worker object, never a newer worker.
    worker.tickInProgress = false;
  }
}

function alreadyRunningResult(orderId) {
  const worker = workers.get(String(orderId));

  if (!worker) return null;

  return {
    started: false,
    alreadyRunning: true,
    generation: worker.generation,
  };
}

async function startSimulationInternal(
  orderId,
  { reset = true } = {}
) {
  orderId = String(orderId);

  const existing = alreadyRunningResult(orderId);

  if (existing) {
    return existing;
  }

  const order = await Order.findById(orderId);

  if (!order) {
    const error = new Error("Order not found");
    error.statusCode = 404;
    throw error;
  }

  if (order.status === "Delivered") {
    const error = new Error("Order is already delivered");
    error.statusCode = 400;
    throw error;
  }

  const isPaid = order.paymentStatus === "Paid";
  const isCashOnDelivery =
    order.paymentMethod === "Cash on Delivery";

  if (!isPaid && !isCashOnDelivery) {
    const error = new Error(
      "Payment must be completed or Cash on Delivery must be selected before starting delivery."
    );
    error.statusCode = 400;
    throw error;
  }

  const route = order.routeCoordinates || [];

  if (!Array.isArray(route) || route.length < 2) {
    const error = new Error(
      "This order has no calculated road route. Create it again with a valid destination."
    );
    error.statusCode = 400;
    throw error;
  }

  if (
    !order.pickupLocation ||
    !validCoordinates(
      Number(order.pickupLocation.latitude),
      Number(order.pickupLocation.longitude)
    )
  ) {
    const error = new Error("Order pickup coordinates are invalid.");
    error.statusCode = 400;
    throw error;
  }

  // Validate the saved location before a non-reset restart.
  // Never silently replace an invalid last-known location.
  if (!reset) {
    const currentLatitude = Number(order.location?.latitude);
    const currentLongitude = Number(order.location?.longitude);

    if (!validCoordinates(currentLatitude, currentLongitude)) {
      const error = new Error(
        "Cannot restart rider tracking: the last saved location is invalid. The last-known location has been preserved."
      );
      error.statusCode = 400;
      throw error;
    }

    const progress = Number(order.routeProgress ?? 0);

    if (
      !Number.isInteger(progress) ||
      progress < 0 ||
      progress >= route.length
    ) {
      const error = new Error(
        "Cannot restart rider tracking: saved route progress is invalid."
      );
      error.statusCode = 400;
      throw error;
    }
  }

  // A second check protects against a worker appearing while
  // the order was being loaded.
  const existingAfterRead = alreadyRunningResult(orderId);

  if (existingAfterRead) {
    return existingAfterRead;
  }

  order.tracking = order.tracking || {};
  order.tracking.simulationActive = true;

  if (reset) {
    order.location = order.location || {};

    order.location.latitude = Number(order.pickupLocation.latitude);
    order.location.longitude = Number(order.pickupLocation.longitude);
    order.location.updatedAt = new Date();

    order.routeProgress = 0;

    order.tracking.lastSuccessfulLocationAt = new Date();
    order.tracking.consecutiveFailures = 0;
    order.tracking.lastError = null;
    order.tracking.lastErrorAt = null;
  }

  await order.save();

  const generation = nextGeneration++;

  const worker = {
    generation,
    startedAt: Date.now(),
    lastTickAt: null,
    lastWriteAt: null,
    lastError: null,
    tickInProgress: false,
    timer: null,
  };

  // Register the worker before the interval can execute.
  workers.set(orderId, worker);

  worker.timer = setInterval(
    () => tick(orderId, generation),
    UPDATE_INTERVAL_MS
  );

  console.log(
    `HealTrack rider simulation started for ${order.orderNumber}`
  );

  return {
    started: true,
    alreadyRunning: false,
    generation,
  };
}

async function startSimulation(orderId, options = {}) {
  orderId = String(orderId);

  const existing = alreadyRunningResult(orderId);

  if (existing) {
    return existing;
  }

  // Serialize concurrent starts for the same order.
  const pendingStart = startLocks.get(orderId);

  if (pendingStart) {
    try {
      await pendingStart;
    } catch {
      // If the earlier attempt failed, this request may retry.
    }

    const running = alreadyRunningResult(orderId);

    if (running) {
      return running;
    }

    return startSimulation(orderId, options);
  }

  const operation = startSimulationInternal(orderId, options);

  startLocks.set(orderId, operation);

  try {
    return await operation;
  } finally {
    if (startLocks.get(orderId) === operation) {
      startLocks.delete(orderId);
    }
  }
}

async function stopSimulation(orderId) {
  orderId = String(orderId);

  markStopped(orderId);
  stopWorker(orderId);

  await setSimulationActive(orderId, false);

  console.log(
    `HealTrack rider simulation stopped for ${orderId}`
  );
}

async function restartWorker(orderId) {
  orderId = String(orderId);

  await stopSimulation(orderId);

  return startSimulation(orderId, {
    reset: false,
  });
}

async function resumeActiveSimulations() {
  const orders = await Order.find({
    "tracking.simulationActive": true,
    status: { $ne: "Delivered" },
  }).select("_id");

  const resumed = [];

  for (const order of orders) {
    try {
      const result = await startSimulation(order._id, {
        reset: false,
      });

      if (result.started) {
        resumed.push(String(order._id));
      }
    } catch (error) {
      // Do not overwrite or reset a bad last-known location.
      console.error(
        `Could not resume simulation for ${order._id}:`,
        error.message
      );
    }
  }

  console.log(
    `HealTrack resumed ${resumed.length} rider simulation(s)`
  );

  return resumed;
}

function getWorker(orderId) {
  const worker = workers.get(String(orderId));

  if (!worker) return null;

  return {
    generation: worker.generation,
    startedAt: worker.startedAt,
    lastTickAt: worker.lastTickAt,
    lastWriteAt: worker.lastWriteAt,
    lastError: worker.lastError,
  };
}

function isRunning(orderId) {
  return workers.has(String(orderId));
}

function listWorkerIds() {
  return [...workers.keys()];
}

module.exports = {
  STATUSES,
  UPDATE_INTERVAL_MS,
  STALE_AFTER_MS,
  validCoordinates,
  writeConfirmedLocation,
  startSimulation,
  stopSimulation,
  restartWorker,
  resumeActiveSimulations,
  getWorker,
  isRunning,
  wasRecentlyStopped,
  listWorkerIds,
};