const express = require("express");
const mongoose = require("mongoose");
const Order = require("../models/Order");
const Incident = require("../models/Incident");
const authMiddleware = require("../middleware/authMiddleware");
const adminMiddleware = require("../middleware/adminMiddleware");
const { getRoadRouteWithHealing } = require("../services/osrmService");
const sim = require("../services/riderSimulation");
const tracking = require("../services/trackingHealer");

const router = express.Router();

const statuses = [
  "Placed",
  "Confirmed",
  "Preparing",
  "Out for Delivery",
  "Delivered",
];

const PICKUP = {
  name: "Ajmer Delivery Hub",
  latitude: 26.4499,
  longitude: 74.6399,
};

const MAX_ROUTE_POINTS = 40;

const SERVICE_HUBS = [
  { name: "Ajmer", latitude: 26.4499, longitude: 74.6399, radiusKm: 15 },
  { name: "Pushkar", latitude: 26.4897, longitude: 74.5511, radiusKm: 7 },
];

// All order routes require authentication.
router.use(authMiddleware);

function validId(id) {
  return mongoose.isValidObjectId(id);
}

function validCoordinates(latitude, longitude) {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function distanceKm(a, b) {
  const radians = (value) => (value * Math.PI) / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) *
      Math.cos(lat2) *
      Math.sin(dLon / 2) ** 2;

  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function isInsideServiceArea(point) {
  return SERVICE_HUBS.some(
    (hub) => distanceKm(hub, point) <= hub.radiusKm
  );
}

function calculateDeliveryFee(distanceMeters) {
  const km = Math.max(0, distanceMeters / 1000);
  return Math.round(49 + Math.max(0, km - 5) * 8);
}

function getRouteReliability(route) {
  return {
    source: route.source || "unknown",
    degraded: Boolean(route.degraded),
    attempts: Number(route.attempts) || 0,
    recoveryTimeMs: Number(route.recoveryTimeMs) || 0,
    lastCheckedAt: new Date(),
  };
}

function getStoredReliability(order) {
  return (
    order.routeReliability || {
      source: "unknown",
      degraded: false,
      attempts: 0,
      recoveryTimeMs: 0,
      lastCheckedAt: null,
    }
  );
}

function sampleCoordinates(allCoordinates) {
  if (!Array.isArray(allCoordinates) || allCoordinates.length < 2) {
    throw new Error("Routing service returned invalid route coordinates");
  }

  const totalPoints = Math.min(MAX_ROUTE_POINTS, allCoordinates.length);
  const coordinates = [];

  for (let i = 0; i < totalPoints; i++) {
    const index = Math.round(
      (i * (allCoordinates.length - 1)) / (totalPoints - 1)
    );

    const point = allCoordinates[index];

    if (
      !Array.isArray(point) ||
      point.length < 2 ||
      !validCoordinates(Number(point[1]), Number(point[0]))
    ) {
      throw new Error("Routing service returned an invalid coordinate");
    }

    const normalizedPoint = [
      Number(point[0]),
      Number(point[1]),
    ];

    const previous = coordinates[coordinates.length - 1];

    if (
      !previous ||
      previous[0] !== normalizedPoint[0] ||
      previous[1] !== normalizedPoint[1]
    ) {
      coordinates.push(normalizedPoint);
    }
  }

  if (coordinates.length < 2) {
    throw new Error("Route must contain at least two distinct points");
  }

  return coordinates;
}

function isOwnerOrAdmin(order, req) {
  if (req.user.role === "admin") return true;

  return (
    order.userId &&
    order.userId.toString() === req.user.userId
  );
}

async function findAccessibleOrder(id, req) {
  if (!validId(id)) return null;

  const order = await Order.findById(id);

  if (!order || !isOwnerOrAdmin(order, req)) {
    return null;
  }

  return order;
}

// Location search using OpenStreetMap Nominatim.
async function searchLocations(query) {
  const cleanedQuery = String(query || "").trim();

  if (cleanedQuery.length < 3) return [];

  const url = new URL("https://nominatim.openstreetmap.org/search");

  url.searchParams.set(
    "q",
    `${cleanedQuery}, Ajmer, Rajasthan, India`
  );
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "10");
  url.searchParams.set("countrycodes", "in");
  url.searchParams.set("viewbox", "74.45,26.56,74.78,26.35");
  url.searchParams.set("bounded", "1");
  url.searchParams.set("addressdetails", "1");

  const response = await fetch(url, {
    headers: {
      "User-Agent": "HealTrackHackathon/1.0 (delivery-tracking-demo)",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error(`Location search failed with HTTP ${response.status}`);
  }

  const results = await response.json();

  return results
    .map((item) => ({
      name: item.display_name,
      latitude: Number(item.lat),
      longitude: Number(item.lon),
    }))
    .filter(
      (item) =>
        validCoordinates(item.latitude, item.longitude) &&
        isInsideServiceArea(item)
    );
}

async function geocodeAddress(address) {
  const results = await searchLocations(address);

  if (!results.length) {
    const error = new Error(
      `Location not found: "${address}". Try adding the area, city, or state.`
    );

    error.statusCode = 400;
    throw error;
  }

  return results[0];
}

async function getRoadRoute(pickup, destination) {
  const route = await getRoadRouteWithHealing(
    {
      longitude: Number(pickup.longitude),
      latitude: Number(pickup.latitude),
    },
    {
      longitude: Number(destination.longitude),
      latitude: Number(destination.latitude),
    }
  );

  const coordinates = sampleCoordinates(route.coordinates);

  if (
    !Number.isFinite(route.distanceMeters) ||
    route.distanceMeters < 0 ||
    !Number.isFinite(route.durationSeconds) ||
    route.durationSeconds < 0
  ) {
    throw new Error("Routing service returned invalid distance or duration");
  }

  return {
    coordinates,
    distanceMeters: Math.round(route.distanceMeters),
    durationSeconds: Math.round(route.durationSeconds),
    source: route.source || "unknown",
    degraded: Boolean(route.degraded),
    attempts: Number(route.attempts) || 0,
    recoveryTimeMs: Number(route.recoveryTimeMs) || 0,
    message: route.message || "",
    circuit: route.circuit || null,
  };
}

// Search locations.
router.get("/locations/search", async (req, res) => {
  try {
    const query = String(req.query.q || "").trim();

    if (query.length < 3) {
      return res.json({ success: true, locations: [] });
    }

    const locations = await searchLocations(query);

    return res.json({
      success: true,
      locations,
    });
  } catch (error) {
    console.error("Location search:", error.message);

    return res.status(502).json({
      success: false,
      message: "Location search is temporarily unavailable.",
    });
  }
});

// Create order.
router.post("/", async (req, res) => {
  try {
    const {
      customerName,
      customerPhone,
      deliveryAddress,
      deliveryType,
      destinationLatitude,
      destinationLongitude,
    } = req.body || {};

    const finalCustomerName =
      String(req.user.name || customerName || "").trim();

    if (
      !finalCustomerName ||
      typeof deliveryAddress !== "string" ||
      !deliveryAddress.trim() ||
      typeof customerPhone !== "string" ||
      !/^[6-9]\d{9}$/.test(customerPhone.trim()) ||
      typeof deliveryType !== "string" ||
      !deliveryType.trim()
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Valid customer name, 10-digit mobile number, delivery address and delivery type are required.",
      });
    }

    let destination;

    try {
      const hasLatitude = destinationLatitude !== undefined;
      const hasLongitude = destinationLongitude !== undefined;

      if (hasLatitude !== hasLongitude) {
        return res.status(400).json({
          success: false,
          message: "Both destination coordinates are required.",
        });
      }

      if (hasLatitude && hasLongitude) {
        const latitude = Number(destinationLatitude);
        const longitude = Number(destinationLongitude);

        if (
          destinationLatitude === null ||
          destinationLongitude === null ||
          destinationLatitude === "" ||
          destinationLongitude === "" ||
          !validCoordinates(latitude, longitude)
        ) {
          return res.status(400).json({
            success: false,
            message: "Selected destination coordinates are invalid.",
          });
        }

        destination = {
          name: deliveryAddress.trim(),
          latitude,
          longitude,
        };
      } else {
        destination = await geocodeAddress(deliveryAddress.trim());
      }

      if (!isInsideServiceArea(destination)) {
        const error = new Error(
          "This address is outside the HealTrack Ajmer–Pushkar service area."
        );

        error.statusCode = 400;
        throw error;
      }

      const route = await getRoadRoute(PICKUP, destination);

      const subtotal = 0;
      const deliveryFee = calculateDeliveryFee(route.distanceMeters);
      const totalAmount = subtotal + deliveryFee;

      const orderId = new mongoose.Types.ObjectId();

      const order = await Order.create({
        _id: orderId,
        userId: req.user.userId,
        orderNumber: `HT-${orderId.toString()}`,
        customerName: finalCustomerName,
        customerPhone: customerPhone.trim(),
        deliveryAddress: deliveryAddress.trim(),
        deliveryType: deliveryType.trim(),

        subtotal,
        deliveryFee,
        totalAmount,
        distanceKm: Number(
          (route.distanceMeters / 1000).toFixed(2)
        ),
        estimatedDeliveryMinutes: Math.ceil(
          route.durationSeconds / 60
        ),

        paymentMethod: null,
        paymentStatus: "Pending",
        paidAt: null,

        pickupLocation: PICKUP,
        destinationLocation: destination,

        location: {
          latitude: PICKUP.latitude,
          longitude: PICKUP.longitude,
          updatedAt: new Date(),
        },

        routeCoordinates: route.coordinates,
        routeProgress: 0,
        routeReliability: getRouteReliability(route),
        status: "Placed",
      });

      return res.status(201).json({
        success: true,
        message: "Order created successfully",
        order,
        routeSummary: {
          distanceMeters: route.distanceMeters,
          distanceKm: Number(
            (route.distanceMeters / 1000).toFixed(2)
          ),
          estimatedDrivingMinutes: Math.ceil(
            route.durationSeconds / 60
          ),
          routePoints: route.coordinates.length,
          source: route.source,
          degraded: route.degraded,
          attempts: route.attempts,
          recoveryTimeMs: route.recoveryTimeMs,
          message: route.message,
          circuit: route.circuit,
        },
      });
    } catch (error) {
      console.error("Create order routing:", error.message);

      return res.status(error.statusCode || 502).json({
        success: false,
        message: error.message || "Unable to calculate delivery route",
        hint:
          error.statusCode === 400
            ? "Check the delivery address or selected map coordinates."
            : "Routing may be unavailable. Please try again.",
        reliability: error.reliability || null,
        attempts: error.attempts || 0,
      });
    }
  } catch (error) {
    console.error("Create order:", error);

    return res.status(500).json({
      success: false,
      message: "Could not create order",
    });
  }
});

// Payment / Cash on Delivery.
// Once the order becomes eligible for delivery, start the rider automatically.
router.post("/:id/payment", async (req, res) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
    }

    const { paymentMethod } = req.body || {};

    const allowedMethods = [
      "UPI",
      "Card",
      "Cash on Delivery",
    ];

    if (!allowedMethods.includes(paymentMethod)) {
      return res.status(400).json({
        success: false,
        message: "Select a valid payment method",
        allowedMethods,
      });
    }

    const order = await findAccessibleOrder(req.params.id, req);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    if (order.status === "Delivered") {
      return res.status(400).json({
        success: false,
        message: "This order has already been delivered",
      });
    }

    const alreadyPaid = order.paymentStatus === "Paid";

    // Do not allow a customer to change an already completed payment.
    if (alreadyPaid && order.paymentMethod !== paymentMethod) {
      return res.status(409).json({
        success: false,
        message: "This order has already been paid using another method",
      });
    }

    // Remember whether this order was already eligible for delivery.
    // This prevents a retry from resetting an already-moving rider.
    const wasAlreadyEligible =
      alreadyPaid ||
      order.paymentMethod === "Cash on Delivery";

    if (!alreadyPaid) {
      order.paymentMethod = paymentMethod;

      if (paymentMethod === "Cash on Delivery") {
        order.paymentStatus = "Pending";
        order.paidAt = null;
      } else {
        order.paymentStatus = "Paid";
        order.paidAt = new Date();
      }

      await order.save();
    }

    // Start the rider automatically after payment or COD selection.
    let deliveryStart = {
      simulationStarted: false,
      alreadyRunning: false,
      message: "",
    };

    try {
      const result = await sim.startSimulation(order._id, {
        reset: !wasAlreadyEligible,
      });

      deliveryStart = {
        simulationStarted: Boolean(result.started),
        alreadyRunning: Boolean(result.alreadyRunning),
        message: result.alreadyRunning
          ? "Rider simulation is already running"
          : "Rider simulation started successfully",
      };

      console.log(
        `Automatic rider start for ${order.orderNumber}:`,
        deliveryStart.message
      );
    } catch (simulationError) {
      // Payment remains saved even if the rider service fails.
      console.error(
        `Automatic rider start failed for ${order.orderNumber}:`,
        simulationError.message
      );

      deliveryStart.message = simulationError.message;
    }

    // Return the latest database state, including simulationActive.
    const updatedOrder = await Order.findById(order._id);

    return res.status(200).json({
      success: true,
      message:
        paymentMethod === "Cash on Delivery"
          ? "Cash on Delivery selected"
          : "Demo payment successful",
      order: updatedOrder || order,
      demoPayment: true,
      deliveryStart,
    });
  } catch (error) {
    console.error("Demo payment:", error);

    return res.status(500).json({
      success: false,
      message: "Could not update payment status",
    });
  }
});
router.get("/", async (req, res) => {
  try {
    const filter =
      req.user.role === "admin"
        ? {}
        : { userId: req.user.userId };

    const orders = await Order.find(filter).sort({ createdAt: -1 });

    return res.json({
      success: true,
      count: orders.length,
      orders,
    });
  } catch (error) {
    console.error("List orders:", error.message);

    return res.status(500).json({
      success: false,
      message: "Could not fetch orders",
    });
  }
});

// Live tracking: owner or admin only.
router.get("/tracking/:id", async (req, res) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
    }

    const order = await findAccessibleOrder(req.params.id, req);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const locationTime = order.location?.updatedAt
      ? new Date(order.location.updatedAt).getTime()
      : null;

    const trackingState = await tracking.getTrackingState(order);

    // Only expose customer-safe lifecycle information for this exact order.
    // Diagnosis evidence, admin notes, and internal recovery details stay private.
    const activeIncidentStatuses = [
      "detected",
      "diagnosing",
      "awaiting_approval",
      "approved",
      "recovering",
      "verifying",
      "degraded",
      "failed",
    ];

    const customerIncidentStatuses = [
      ...activeIncidentStatuses,
      "recovered",
    ];

    // Keep verified recoveries in the customer event history for context,
    // but never treat them as active notifications.
    const customerIncidents = await Incident.find({
      $and: [
        {
          status: { $in: customerIncidentStatuses },
          $or: [
            { status: { $ne: "recovered" } },
            {
              status: "recovered",
              recoveredAt: {
                $gte: new Date(Date.now() - 24 * 60 * 60 * 1000),
              },
              "verification.passed": true,
            },
          ],
        },
        {
          $or: [
            { orderId: order._id },
            { customerVisible: true, customerScope: "global" },
          ],
        },
      ],
    })
      .sort({ detectedAt: -1 })
      .limit(15)
      .select(
        "_id incidentType service status detectedAt recoveredAt verification.passed customerScope scenario"
      )
      .lean();

    const customerMessageFor = (incident) => {
      switch (incident.incidentType) {
        case "rider_tracking_stale":
          return incident.status === "recovered"
            ? "Rider live tracking has been restored and verified."
            : "Rider live location is temporarily delayed. We are monitoring the delivery; the last confirmed location is preserved.";

        case "invalid_tracking_data":
          return "An invalid rider location update was rejected. Your last confirmed location remains safe.";

        case "external_route_service_failure":
          return incident.status === "recovered"
            ? "Route service has been restored and verified."
            : "The route service is temporarily degraded. Delivery progress is being monitored.";

        case "database_operation_failure":
          return incident.status === "recovered"
            ? "A platform database service check has passed and the issue is verified as resolved."
            : "A platform database service issue is being checked. Your order remains under monitoring.";

        case "api_process_crash":
        case "process_crash":
          return incident.status === "recovered"
            ? "The delivery platform API has restarted and passed its health checks."
            : "The delivery platform is recovering from a service interruption. Your order is being monitored.";

        default:
          return incident.status === "recovered"
            ? "A delivery service issue has been resolved and verified."
            : "A delivery service issue is being investigated.";
      }
    };

    const customerEvents = customerIncidents.map((incident) => ({
      incidentId: String(incident._id),
      type: incident.incidentType,
      status: incident.status,
      message: customerMessageFor(incident),
      detectedAt: incident.detectedAt,
      recoveredAt:
        incident.status === "recovered" ? incident.recoveredAt : null,
      verified:
        incident.status === "recovered" &&
        incident.verification?.passed === true,
      customerScope: incident.customerScope || "order",
    }));

    const activeCustomerEvent =
      customerEvents.find((event) =>
        activeIncidentStatuses.includes(event.status)
      ) || null;

    // const latestVerifiedRecovery =
    //   customerEvents.find(
    //     (event) => event.status === "recovered" && event.verified
    //   ) || null;

    const activeGlobalNotice =
      customerEvents.find(
        (event) =>
          event.customerScope === "global" &&
          activeIncidentStatuses.includes(event.status)
      ) || null;

    // A recovered incident must not be sent as the active system notice.
    const latestGlobalNotice = activeGlobalNotice;

    const routeLength = order.routeCoordinates?.length || 0;
    const progress = Math.min(
      order.routeProgress || 0,
      Math.max(0, routeLength - 1)
    );

    const remainingEtaMinutes =
      routeLength > 1
        ? Math.max(
            0,
            Math.ceil(
              (order.estimatedDeliveryMinutes || 0) *
                (routeLength - 1 - progress) /
                (routeLength - 1)
            )
          )
        : order.estimatedDeliveryMinutes;

    return res.json({
      success: true,
      order: {
        _id: order._id,
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        deliveryAddress: order.deliveryAddress,
        deliveryType: order.deliveryType,
        subtotal: order.subtotal,
        deliveryFee: order.deliveryFee,
        totalAmount: order.totalAmount,
        distanceKm: order.distanceKm,
        estimatedDeliveryMinutes: order.estimatedDeliveryMinutes,
        remainingEtaMinutes,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        paidAt: order.paidAt,
        status: order.status,
        pickupLocation: order.pickupLocation,
        destinationLocation: order.destinationLocation,
        location: order.location,
        routeCoordinates: order.routeCoordinates || [],
        routeProgress: order.routeProgress || 0,
        routeReliability: getStoredReliability(order),
        locationAgeSeconds:
          locationTime !== null && Number.isFinite(locationTime)
            ? Math.max(
                0,
                Math.floor((Date.now() - locationTime) / 1000)
              )
            : null,
        simulationRunning: sim.isRunning(req.params.id),
        tracking: trackingState,
        systemNotice: latestGlobalNotice
          ? {
              incidentId: latestGlobalNotice.incidentId,
              status: latestGlobalNotice.status,
              message: latestGlobalNotice.message,
              detectedAt: latestGlobalNotice.detectedAt,
            }
          : null,
        // customerImpact: {
        //   state:
        //     activeCustomerEvent || activeGlobalNotice
        //       ? "affected"
        //       : "normal",
        //   activeIncident: activeCustomerEvent,
        //   latestVerifiedRecovery,
        //   events: customerEvents,
        // },
        customerImpact: {
  state:
    activeCustomerEvent || activeGlobalNotice
      ? "affected"
      : "normal",
  activeIncident: activeCustomerEvent,
  events: customerEvents,
},
      },
    });
  } catch (error) {
    console.error("Get tracking:", error.message);

    return res.status(500).json({
      success: false,
      message: "Could not fetch tracking",
    });
  }
});

// Admin-only manual rider location update.
router.patch(
  "/:id/location",
  adminMiddleware,
  async (req, res) => {
    try {
      if (!validId(req.params.id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID",
        });
      }

      const order = await tracking.applyLocationUpdate(
        req.params.id,
        req.body
      );

      return res.json({
        success: true,
        message: "Location updated",
        location: order.location,
      });
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({
          success: false,
          message: error.message,
          incidentId: error.incidentId || null,
        });
      }

      console.error("Update location:", error.message);

      return res.status(500).json({
        success: false,
        message: "Could not update location",
      });
    }
  }
);
// Admin-only delivery status update.
router.patch(
  "/:id/status",
  adminMiddleware,
  async (req, res) => {
    try {
      if (!validId(req.params.id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID",
        });
      }

      const { status } = req.body || {};

      if (!statuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid status",
          allowedStatuses: statuses,
        });
      }

      const order = await Order.findById(req.params.id);

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      const currentIndex = statuses.indexOf(order.status);
      const nextIndex = statuses.indexOf(status);

      if (nextIndex !== currentIndex + 1) {
        return res.status(400).json({
          success: false,
          message: "Move only to the next status in sequence",
          currentStatus: order.status,
          nextAllowedStatus: statuses[currentIndex + 1] || null,
        });
      }

      if (
        status === "Out for Delivery" &&
        order.paymentStatus !== "Paid" &&
        order.paymentMethod !== "Cash on Delivery"
      ) {
        return res.status(400).json({
          success: false,
          message: "Payment must be completed or Cash on Delivery selected before dispatch.",
        });
      }

      order.status = status;
      await order.save();

      return res.json({
        success: true,
        message: "Order status updated",
        order,
      });
    } catch (error) {
      console.error("Update status:", error.message);

      return res.status(500).json({
        success: false,
        message: "Could not update status",
      });
    }
  }
);

// Admin-only rider simulation start.
router.post(
  "/:id/simulate/start",
  adminMiddleware,
  async (req, res) => {
    try {
      const orderId = req.params.id;

      if (!validId(orderId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID",
        });
      }

      const order = await Order.findById(orderId);

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      const codSelected =
        order.paymentMethod === "Cash on Delivery";

      if (order.paymentStatus !== "Paid" && !codSelected) {
        return res.status(400).json({
          success: false,
          message: "Complete payment or select Cash on Delivery before starting delivery.",
        });
      }

      if (order.status === "Delivered") {
        return res.status(400).json({
          success: false,
          message: "This order has already been delivered.",
        });
      }

      const result = await sim.startSimulation(orderId, {
        reset: true,
      });

      if (result.alreadyRunning) {
        return res.json({
          success: true,
          message: "Simulation is already running",
        });
      }

      return res.json({
        success: true,
        message: "Route-based rider simulation started",
        orderId,
        updateIntervalSeconds: sim.UPDATE_INTERVAL_MS / 1000,
      });
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({
          success: false,
          message: error.message,
        });
      }

      console.error("Start simulation:", error.message);

      return res.status(500).json({
        success: false,
        message: "Could not start simulation",
      });
    }
  }
);

// Admin-only simulation stop.
router.post(
  "/:id/simulate/stop",
  adminMiddleware,
  async (req, res) => {
    if (!validId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
    }

    try {
      const order = await Order.findById(req.params.id);

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      await sim.stopSimulation(req.params.id);

      return res.json({
        success: true,
        message: "Simulation stopped",
      });
    } catch (error) {
      console.error("Stop simulation:", error.message);

      return res.status(500).json({
        success: false,
        message: "Could not stop simulation",
      });
    }
  }
);

// Get one order: owner or admin.
router.get("/:id", async (req, res) => {
  try {
    if (!validId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
    }

    const order = await findAccessibleOrder(req.params.id, req);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    return res.json({
      success: true,
      order,
    });
  } catch (error) {
    console.error("Get order:", error.message);

    return res.status(500).json({
      success: false,
      message: "Could not fetch order",
    });
  }
});

module.exports = router;