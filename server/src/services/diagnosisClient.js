
const DIAGNOSIS_URL = (
  process.env.DIAGNOSIS_SERVICE_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const DIAGNOSIS_API_KEY = (
  process.env.DIAGNOSIS_API_KEY || ""
).trim();

async function diagnoseIncident(incident) {
  if (!DIAGNOSIS_API_KEY) {
    throw new Error("DIAGNOSIS_API_KEY is missing in server environment");
  }

  if (!incident || !incident._id) {
    throw new Error("Valid incident is required for diagnosis");
  }

  const controller = new AbortController();

  // Python diagnosis has a 27-second default AI timeout.
  // Allow enough time to return its error/status response.
  const timeout = setTimeout(() => controller.abort(), 35000);

  const evidence = incident.evidence || {};

  const payload = {
    incident_id: String(incident._id),
    incident_type: String(incident.incidentType || "unknown"),
    service: incident.service ? String(incident.service) : null,
    severity: incident.severity ? String(incident.severity) : "medium",
    status: incident.status ? String(incident.status) : null,
    diagnosis:
      typeof incident.diagnosis === "string"
        ? incident.diagnosis
        : incident.diagnosis
          ? JSON.stringify(incident.diagnosis)
          : null,
    evidence,
    scenario:
      incident.scenario ||
      evidence.scenario ||
      evidence.chaosScenario ||
      null,
    retry_count: Math.max(0, Number(incident.retryCount) || 0),
  };

  try {
    const response = await fetch(`${DIAGNOSIS_URL}/api/diagnose`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": DIAGNOSIS_API_KEY,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const responseText = await response.text();

    let result = {};

    try {
      result = responseText ? JSON.parse(responseText) : {};
    } catch {
      throw new Error(
        `Diagnosis service returned invalid JSON (HTTP ${response.status})`
      );
    }

    if (!response.ok) {
      throw new Error(
        result.detail ||
          result.message ||
          `Diagnosis service returned HTTP ${response.status}`
      );
    }

    if (!result.root_cause || !result.incident_id) {
      throw new Error("Diagnosis service returned an incomplete diagnosis");
    }

    return result;
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("Diagnosis service request timed out");
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { diagnoseIncident };

// const DIAGNOSIS_URL =
//   process.env.DIAGNOSIS_SERVICE_URL || "http://127.0.0.1:8000";

// const DIAGNOSIS_API_KEY = process.env.DIAGNOSIS_API_KEY;

// async function diagnoseIncident(incident) {
//   if (!DIAGNOSIS_API_KEY) {
//     throw new Error("DIAGNOSIS_API_KEY is missing in server environment");
//   }

//   if (!incident || !incident._id) {
//     throw new Error("Valid incident is required for diagnosis");
//   }

//   const controller = new AbortController();
//   const timeout = setTimeout(() => controller.abort(), 30000);

//   try {
//     const response = await fetch(
//       `${DIAGNOSIS_URL}/api/diagnose`,
//       {
//         method: "POST",
//         headers: {
//           "Content-Type": "application/json",
//           "x-api-key": DIAGNOSIS_API_KEY,
//         },
//         body: JSON.stringify({
//           incident_id: String(incident._id),
//           incident_type: incident.incidentType,
//           service: incident.service,
//           severity: incident.severity,
//           status: incident.status,
//           diagnosis: incident.diagnosis,
//           evidence: incident.evidence || {},
//           scenario: incident.scenario,
//           retry_count: incident.retryCount || 0,
//         }),
//         signal: controller.signal,
//       }
//     );

//     const result = await response.json().catch(() => ({}));

//     if (!response.ok) {
//       throw new Error(
//         result.detail || `Diagnosis service returned HTTP ${response.status}`
//       );
//     }

//     return result;
//   } finally {
//     clearTimeout(timeout);
//   }
// }

// module.exports = { diagnoseIncident };
