
const crypto = require("crypto");
const mongoose = require("mongoose");

const Incident = require("../models/Incident");
const ReliabilityProbe = require("../models/ReliabilityProbe");
const { transition } = require("./incidentLifecycle");

function createError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

async function recoverDatabaseManually(incidentId, admin) {
  const incident = await Incident.findById(incidentId);

  if (!incident) {
    throw createError("Database incident not found.", 404);
  }

  if (
    incident.incidentType !== "database_operation_failure" ||
    incident.service !== "mongodb"
  ) {
    throw createError("This is not a supported MongoDB incident.", 409);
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

  // Record that the authorized admin has started recovery.
  await transition(incidentId, "recovering", {
    note: "Authorized admin started manual MongoDB recovery verification.",
    action: {
      name: "database_recovery_started",
      detail: "MongoDB connectivity and controlled probe verification",
    },
  });

  let probeId = null;

  try {
    if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
      throw new Error("MongoDB connection is not ready.");
    }

    // Verify that MongoDB responds to a ping.
    await mongoose.connection.db.admin().ping();

    // Use only the dedicated test collection.
    const runId = crypto.randomBytes(12).toString("hex");
    const token = crypto.randomBytes(24).toString("hex");

    const probe = await ReliabilityProbe.create({
      runId,
      token,
    });

    probeId = probe._id;

    // Verify the test document can be read back.
    const storedProbe = await ReliabilityProbe.findOne({
      _id: probeId,
      runId,
      token,
    }).lean();

    if (!storedProbe) {
      throw new Error("MongoDB probe read verification failed.");
    }

    // Remove the temporary test document and verify deletion.
    const deletion = await ReliabilityProbe.deleteOne({
  _id: probeId,
  runId,
  token,
});

if (deletion.deletedCount !== 1) {
  throw new Error("MongoDB probe cleanup verification failed.");
}

probeId = null;

    const verificationDetail =
      "MongoDB ping, controlled probe write, read, and cleanup all passed.";

    await transition(incidentId, "verifying", {
      note: "MongoDB connectivity and controlled database operations verified.",
      verification: {
        passed: true,
        detail: verificationDetail,
      },
      evidence: {
        mongoPingPassed: true,
        probeWritePassed: true,
        probeReadPassed: true,
        probeCleanupPassed: true,
      },
    });

    const recovered = await transition(incidentId, "recovered", {
      note: "Manual MongoDB recovery successfully verified.",
      verification: {
        passed: true,
        detail: verificationDetail,
      },
      evidence: {
        recoveryMode: "admin_manual",
        verificationPassed: true,
      },
      action: {
        name: "database_recovery_verified",
        detail: verificationDetail,
      },
    });

    return {
      status: recovered.status,
      verification: recovered.verification,
      incidentId: String(recovered._id),
      message: verificationDetail,
    };
  } catch (error) {
    // Best-effort cleanup if a probe was created before failure.
    if (probeId) {
      try {
        await ReliabilityProbe.deleteOne({ _id: probeId });
      } catch (cleanupError) {
        console.error("Database probe cleanup failed:", cleanupError.message);
      }
    }

    // Record the unsuccessful attempt when MongoDB is still writable.
    try {
      await transition(incidentId, "degraded", {
        note: "Manual MongoDB recovery verification failed.",
        verification: {
          passed: false,
          detail: error.message,
        },
        evidence: {
          recoveryMode: "admin_manual",
          verificationPassed: false,
          recoveryError: error.message,
        },
      });
    } catch (recordError) {
      console.error(
        "Could not persist database recovery failure:",
        recordError.message
      );
    }

    return {
      status: "degraded",
      verification: {
        passed: false,
        detail: error.message,
      },
      incidentId: String(incidentId),
      message: "MongoDB recovery could not be verified.",
    };
  }
}

module.exports = {
  recoverDatabaseManually,
};
