
const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
require("dotenv").config({ quiet: true });

const orderRoutes = require("./routes/orderRoutes");
const reliabilityRoutes = require("./routes/reliabilityRoutes");
const chaosRoutes = require("./routes/chaosRoutes");
const authRoutes = require("./routes/authRoutes");

const { startMonitor } = require("./services/trackingHealer");
const { resumeActiveSimulations } = require("./services/riderSimulation");
const { finalizeAfterStartup } = require("./services/chaosRunner");
const {
  chaosEnabled,
  requireChaosAccess,
} = require("./middleware/chaosGuard");

const app = express();

// --------------------------------------------------
// CORS CONFIGURATION
// --------------------------------------------------

const allowedOrigins = process.env.CLIENT_URL
  ? process.env.CLIENT_URL.split(",").map((origin) => origin.trim())
  : ["http://localhost:5173"];

app.use(
  cors({
    // origin: (origin, callback) => {

    //   if (!origin || allowedOrigins.includes(origin)) {
    //     return callback(null, true);
    //   }

    //   return callback(new Error("Not allowed by CORS"));
    // },

origin: (origin, callback) => {
  console.log("CORS request origin:", origin);
  console.log("Allowed origins:", allowedOrigins);

  if (!origin || allowedOrigins.includes(origin)) {
    return callback(null, true);
  }

  console.error("Blocked CORS origin:", origin);
  return callback(new Error("Not allowed by CORS"));
},

    credentials: true,
  })
);

// --------------------------------------------------
// MIDDLEWARE
// --------------------------------------------------

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

// --------------------------------------------------
// BASIC ROUTES
// --------------------------------------------------

app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "HealTrack API is running",
  });
});

app.get("/api/health", (req, res) => {
  const databaseConnected = mongoose.connection.readyState === 1;

  res.status(databaseConnected ? 200 : 503).json({
    success: databaseConnected,
    status: databaseConnected ? "healthy" : "degraded",
    database: databaseConnected ? "connected" : "disconnected",
    uptime: process.uptime(),
    pid: process.pid,
  });
});

// --------------------------------------------------
// API ROUTES
// --------------------------------------------------

app.use("/api/orders", orderRoutes);
app.use("/api/reliability", reliabilityRoutes);
app.use("/api/chaos", chaosRoutes);
app.use("/api/auth", authRoutes);

// --------------------------------------------------
// LEGACY DEMO CRASH ROUTE
// --------------------------------------------------

app.post(
  "/api/demo/crash",
  requireChaosAccess,
  async (req, res, next) => {
    try {
      if (!chaosEnabled()) {
        return res.status(403).json({
          success: false,
          message: "Chaos testing is disabled",
        });
      }

      return res.status(410).json({
        success: false,
        message:
          "This legacy crash endpoint is disabled. Use the controlled Chaos Lab workflow.",
      });
    } catch (error) {
      next(error);
    }
  }
);

// --------------------------------------------------
// NOT FOUND HANDLER
// --------------------------------------------------

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
    path: req.originalUrl,
  });
});

// --------------------------------------------------
// GLOBAL ERROR HANDLER
// --------------------------------------------------

app.use((err, req, res, next) => {
  console.error("Server error:", err.message);

  if (res.headersSent) {
    return next(err);
  }

  const statusCode = err.statusCode || 500;

  res.status(statusCode).json({
    success: false,
    message:
      statusCode === 500
        ? "Internal server error"
        : err.message,
  });
});

// --------------------------------------------------
// SERVER STARTUP
// --------------------------------------------------

async function startServer() {
  try {
    const mongoUri = process.env.MONGODB_URI;

    if (!mongoUri) {
      throw new Error("MONGODB_URI is missing in the environment");
    }

    await mongoose.connect(mongoUri, {
      serverSelectionTimeoutMS: 10000,
    });

    console.log("MongoDB connected successfully");

    // Restore previously active rider simulations.
    try {
      const resumed = await resumeActiveSimulations();

      console.log(
        `Rider simulations resumed: ${resumed.length}`
      );
    } catch (error) {
      console.error(
        "Rider simulation resume failed:",
        error.message
      );
    }

    const PORT = Number(process.env.PORT) || 5000;

    const server = app.listen(PORT, "0.0.0.0", () => {
      console.log(`HealTrack server running on port ${PORT}`);

      // Detection only. Recovery still requires admin approval.
      try {
        startMonitor();
        console.log("Tracking monitor started");
      } catch (error) {
        console.error(
          "Tracking monitor startup failed:",
          error.message
        );
      }

      // Observe a supervised process restart after the API is listening.
      // This records verification evidence only; admin approval is still required.
      finalizeAfterStartup({ port: PORT }).catch((error) => {
        console.error("Post-restart verification failed:", error.message);
      });
    });

    server.on("error", (error) => {
      console.error("HTTP server error:", error.message);

      if (error.code === "EADDRINUSE") {
        console.error(
          `Port ${PORT} is already in use. Stop the other HealTrack server before restarting.`
        );
      }

      process.exit(1);
    });

    // --------------------------------------------------
    // GRACEFUL SHUTDOWN
    // --------------------------------------------------

    let shuttingDown = false;

    const shutdown = async (signal) => {
      if (shuttingDown) return;
      shuttingDown = true;

      console.log(`${signal} received. Shutting down...`);

      server.close(async () => {
        try {
          await mongoose.connection.close();
          console.log("MongoDB connection closed");
          process.exit(0);
        } catch (error) {
          console.error("Shutdown error:", error.message);
          process.exit(1);
        }
      });
    };

    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

startServer();

module.exports = app;
