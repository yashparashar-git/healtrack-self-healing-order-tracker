// // Chaos Lab actions are development-only, disabled by default and limited
// // to requests from this machine. Optional CHAOS_TOKEN adds a shared secret
// // (sent as the x-chaos-token header).

// const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

// function chaosEnabled() {
//   if (process.env.NODE_ENV === "production") {
//     return { enabled: false, reason: "Chaos Lab is disabled in production." };
//   }
//   if (process.env.ENABLE_CHAOS_LAB !== "true") {
//     return { enabled: false, reason: "Chaos Lab is disabled. Set ENABLE_CHAOS_LAB=true in server/.env for local testing." };
//   }
//   return { enabled: true, reason: null };
// }

// function requireChaosAccess(req, res, next) {
//   const status = chaosEnabled();
//   if (!status.enabled) {
//     return res.status(403).json({ success: false, message: status.reason });
//   }

//   if (!LOOPBACK.has(req.socket.remoteAddress)) {
//     return res.status(403).json({ success: false, message: "Chaos Lab accepts requests from localhost only." });
//   }

//   const token = process.env.CHAOS_TOKEN;
//   if (token && req.get("x-chaos-token") !== token) {
//     return res.status(401).json({ success: false, message: "Missing or invalid x-chaos-token header." });
//   }

//   return next();
// }

// module.exports = { chaosEnabled, requireChaosAccess };
// Chaos Lab is restricted to local development and explicitly
// configured local Docker testing environments.

const LOOPBACK = new Set([
  "127.0.0.1",
  "::1",
  "::ffff:127.0.0.1",
]);

function chaosEnabled() {
  if (process.env.NODE_ENV === "production") {
    return {
      enabled: false,
      reason: "Chaos Lab is disabled in production.",
    };
  }

  if (process.env.ENABLE_CHAOS_LAB !== "true") {
    return {
      enabled: false,
      reason: "Chaos Lab is disabled. Set ENABLE_CHAOS_LAB=true for local testing.",
    };
  }

  return {
    enabled: true,
    reason: null,
  };
}

function normalizeAddress(address) {
  return String(address || "")
    .trim()
    .replace(/^::ffff:/, "");
}

function isAllowedLocalAddress(address) {
  if (LOOPBACK.has(address)) {
    return true;
  }

  // Docker access must be explicitly enabled.
  if (process.env.NODE_ENV !== "development") {
    return false;
  }

  if (process.env.ENABLE_DOCKER_CHAOS !== "true") {
    return false;
  }

  const gateway = normalizeAddress(
    process.env.CHAOS_DOCKER_GATEWAY
  );

  const remoteAddress = normalizeAddress(address);

  // Allow only the explicitly configured Docker gateway.
  return Boolean(gateway) && remoteAddress === gateway;
}

function requireChaosAccess(req, res, next) {
  const status = chaosEnabled();

  if (!status.enabled) {
    return res.status(403).json({
      success: false,
      message: status.reason,
    });
  }

  const remoteAddress = req.socket.remoteAddress;

  if (!isAllowedLocalAddress(remoteAddress)) {
    console.warn(
      "[Chaos Guard] Blocked request from:",
      remoteAddress
    );

    return res.status(403).json({
      success: false,
      message: "Chaos Lab accepts requests from localhost or an explicitly configured local Docker gateway only.",
    });
  }

  const token = process.env.CHAOS_TOKEN;

  if (token && req.get("x-chaos-token") !== token) {
    return res.status(401).json({
      success: false,
      message: "Missing or invalid x-chaos-token header.",
    });
  }

  return next();
}

module.exports = {
  chaosEnabled,
  requireChaosAccess,
};