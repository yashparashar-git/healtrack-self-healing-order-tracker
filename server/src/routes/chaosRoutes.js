
const express = require("express");

const ChaosRun = require("../models/ChaosRun");
const Order = require("../models/Order");

const chaos = require("../services/chaosRunner");
const sim = require("../services/riderSimulation");

const authMiddleware = require("../middleware/authMiddleware");
const adminMiddleware = require("../middleware/adminMiddleware");

const {
  chaosEnabled,
  requireChaosAccess,
} = require("../middleware/chaosGuard");

const router = express.Router();

// --------------------------------------------------
// SECURITY
// Every Chaos Lab endpoint requires an active admin.
// --------------------------------------------------

router.use(authMiddleware, adminMiddleware);

// --------------------------------------------------
// LAB STATUS
// --------------------------------------------------

router.get("/status", (req, res) => {
  return res.json({
    success: true,
    ...chaosEnabled(),
    ...chaos.getStatus(),
  });
});

// --------------------------------------------------
// AVAILABLE FAILURE SCENARIOS
// --------------------------------------------------

router.get("/scenarios", (req, res) => {
  const crash = chaos.crashDemoStatus();

  const scenarios = Object.values(chaos.SCENARIOS).map((scenario) => ({
    ...scenario,
    available:
      scenario.id === "process_crash"
        ? crash.available
        : true,
    unavailableReason:
      scenario.id === "process_crash"
        ? crash.reason
        : null,
  }));

  return res.json({
    success: true,
    scenarios,
  });
});

// --------------------------------------------------
// TEST ORDER TARGETS
// --------------------------------------------------

router.get("/targets", async (req, res) => {
  try {
    const orders = await Order.find({
      status: { $ne: "Delivered" },
    })
      .sort({ createdAt: -1 })
      .limit(20)
      .select(
        "orderNumber customerName status routeProgress routeCoordinates tracking createdAt"
      )
      .lean();

    return res.json({
      success: true,

      targets: orders.map((order) => ({
        id: order._id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        status: order.status,
        routeProgress: order.routeProgress || 0,
        routePoints: order.routeCoordinates?.length || 0,
        simulationRunning: sim.isRunning(order._id),
        hasValidLocation: Number.isFinite(order.location?.latitude) &&
          Number.isFinite(order.location?.longitude) &&
          order.location.latitude >= -90 && order.location.latitude <= 90 &&
          order.location.longitude >= -180 && order.location.longitude <= 180,
        eligibleForRiderTracking: sim.isRunning(order._id) && order.status === "Out for Delivery",
        eligibleForInvalidTrackingData: order.status !== "Delivered" &&
          Number.isFinite(order.location?.latitude) && Number.isFinite(order.location?.longitude),
      })),
    });
  } catch (error) {
    console.error("Chaos targets:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load target orders",
    });
  }
});

// --------------------------------------------------
// CHAOS RUN HISTORY
// --------------------------------------------------

router.get("/runs", async (req, res) => {
  try {
    const limit = Math.min(
      Math.max(Number(req.query.limit) || 25, 1),
      100
    );

    const runs = await ChaosRun.find()
      .sort({ startedAt: -1 })
      .limit(limit)
      .lean();

    return res.json({
      success: true,
      count: runs.length,
      runs,
    });
  } catch (error) {
    console.error("Chaos runs:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load Chaos Lab runs",
    });
  }
});

// --------------------------------------------------
// SINGLE CHAOS RUN
// --------------------------------------------------

router.get("/runs/:runId", async (req, res) => {
  try {
    const run = await ChaosRun.findOne({
      runId: String(req.params.runId),
    }).lean();

    if (!run) {
      return res.status(404).json({
        success: false,
        message: "Run not found",
      });
    }

    return res.json({
      success: true,
      run,
    });
  } catch (error) {
    console.error("Chaos run:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to load run",
    });
  }
});

// --------------------------------------------------
// INJECT FAILURE
// Requires Admin JWT + Chaos Lab safety guard.
//
// Body:
// {
//   "scenario": "rider_tracking_stale",
//   "orderId": "...",
//   "params": {}
// }
// --------------------------------------------------

router.post("/runs", requireChaosAccess, async (req, res) => {
  try {
    const { scenario, orderId, params } = req.body || {};

    if (!scenario || typeof scenario !== "string") {
      return res.status(400).json({
        success: false,
        message: "A valid failure scenario is required",
      });
    }

    const run = await chaos.startRun({
      scenario: scenario.trim(),

      orderId: orderId ? String(orderId) : null,

      params:
        params && typeof params === "object" && !Array.isArray(params)
          ? params
          : {},

      triggeredBy: req.user.email,
    });

    return res.status(202).json({
      success: true,
      message: "Chaos run started",
      run,
    });
  } catch (error) {
    if (!error.statusCode) {
      console.error("Start chaos run:", error);
    }

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode
        ? error.message
        : "Unable to start Chaos Lab run",
    });
  }
});

// --------------------------------------------------
// EMERGENCY GLOBAL RESET
// This is not a replacement for incident-specific
// approval, manual recovery and verification.
// --------------------------------------------------

router.post("/reset", requireChaosAccess, (req, res) => {
  try {
    const result = chaos.resetFaults();

    return res.json({
      success: true,
      message: "All injected faults cleared by admin",
      ...result,
    });
  } catch (error) {
    console.error("Chaos reset:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to reset Chaos Lab faults",
    });
  }
});

module.exports = router;

// const express = require("express");
// const ChaosRun = require("../models/ChaosRun");
// const Order = require("../models/Order");
// const chaos = require("../services/chaosRunner");
// const sim = require("../services/riderSimulation");
// const { chaosEnabled, requireChaosAccess } = require("../middleware/chaosGuard");

// const router = express.Router();

// // Lab status: enabled flag, active run, armed faults, routing circuit.
// router.get("/status", (req, res) => {
//   res.json({ success: true, ...chaosEnabled(), ...chaos.getStatus() });
// });

// router.get("/scenarios", (req, res) => {
//   const crash = chaos.crashDemoStatus();
//   const scenarios = Object.values(chaos.SCENARIOS).map((scenario) => ({
//     ...scenario,
//     available: scenario.id === "process_crash" ? crash.available : true,
//     unavailableReason: scenario.id === "process_crash" ? crash.reason : null,
//   }));
//   res.json({ success: true, scenarios });
// });

// // Orders that can be used as test targets (most recent first).
// router.get("/targets", async (req, res) => {
//   try {
//     const orders = await Order.find({ status: { $ne: "Delivered" } })
//       .sort({ createdAt: -1 })
//       .limit(20)
//       .select("orderNumber customerName status routeProgress routeCoordinates tracking createdAt")
//       .lean();

//     res.json({
//       success: true,
//       targets: orders.map((order) => ({
//         id: order._id,
//         orderNumber: order.orderNumber,
//         customerName: order.customerName,
//         status: order.status,
//         routeProgress: order.routeProgress || 0,
//         routePoints: order.routeCoordinates?.length || 0,
//         simulationRunning: sim.isRunning(order._id),
//       })),
//     });
//   } catch (error) {
//     console.error("Chaos targets:", error.message);
//     res.status(500).json({ success: false, message: "Unable to load target orders" });
//   }
// });

// router.get("/runs", async (req, res) => {
//   try {
//     const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
//     const runs = await ChaosRun.find().sort({ startedAt: -1 }).limit(limit).lean();
//     res.json({ success: true, count: runs.length, runs });
//   } catch (error) {
//     console.error("Chaos runs:", error.message);
//     res.status(500).json({ success: false, message: "Unable to load Chaos Lab runs" });
//   }
// });

// router.get("/runs/:runId", async (req, res) => {
//   try {
//     const run = await ChaosRun.findOne({ runId: String(req.params.runId) }).lean();
//     if (!run) return res.status(404).json({ success: false, message: "Run not found" });
//     return res.json({ success: true, run });
//   } catch (error) {
//     console.error("Chaos run:", error.message);
//     return res.status(500).json({ success: false, message: "Unable to load run" });
//   }
// });

// // Start a scenario. Body: { scenario, orderId?, params? }
// router.post("/runs", requireChaosAccess, async (req, res) => {
//   try {
//     const { scenario, orderId, params } = req.body || {};
//     const run = await chaos.startRun({
//       scenario: String(scenario || ""),
//       orderId: orderId ? String(orderId) : null,
//       params: params && typeof params === "object" ? params : {},
//       triggeredBy: `local operator (${req.socket.remoteAddress})`,
//     });
//     return res.status(202).json({ success: true, message: "Chaos run started", run });
//   } catch (error) {
//     if (!error.statusCode) console.error("Start chaos run:", error);
//     return res.status(error.statusCode || 500).json({
//       success: false,
//       message: error.statusCode ? error.message : "Unable to start Chaos Lab run",
//     });
//   }
// });

// // Clears every armed fault. Incidents and run history are kept.
// router.post("/reset", requireChaosAccess, (req, res) => {
//   res.json({ success: true, message: "All injected faults cleared", ...chaos.resetFaults() });
// });

// module.exports = router;
